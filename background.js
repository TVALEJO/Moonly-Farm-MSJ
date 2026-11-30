importScripts('journal.js');
// Ninguna petición puede colgarse para siempre (eso dejaba el bot congelado)
const __fetch = self.fetch.bind(self);
self.fetch = (u, o = {}) => __fetch(u, { signal: AbortSignal.timeout(45000), ...o });
// Orquestador: detecta el live, abre la pestaña, arranca el offscreen y envía mensajes.
const DEFAULTS = {
  channels: [],
  enabled: true,
  mode: 'auto',              // 'auto' | 'approve'
  groqKey: '',
  groqModel: 'openai/gpt-oss-120b',
  minInterval: 180,          // segundos entre comentarios (1 cada 3 min)
  maxInterval: 180,
  audioSeconds: 30,
  maxLatency: 12,             // si la IA tarda más, se descarta
  persona: 'Eres un fan habitual del canal, gracioso y con buena onda.',
  language: 'español latinoamericano neutro (modismos latinos como jaja, wey, qué onda, no manches, chido, bro; NUNCA vosotros, tío, mola, vale)',
  banned: '',
  record: true               // guardar transcripciones y resúmenes (bitácora)
};

const getSettings = async () => {
  const c = { ...DEFAULTS, ...(await chrome.storage.local.get(null)) };
  if (c.mode !== 'approve') c.mode = 'auto';
  return c;
};
const getState = async () => (await chrome.storage.session.get('state')).state || { live: null, status: 'Inactivo', pending: null, log: [] };
// En cola: dos escrituras a la vez se pisaban (p. ej. se perdía nextAt y la cuenta quedaba en "ya")
let stateQueue = Promise.resolve();
const setState = (patch) => (stateQueue = stateQueue.catch(() => {}).then(async () => {
  const s = { ...(await getState()), ...patch };
  await chrome.storage.session.set({ state: s });
  return s;
}));
// ---------- Monitor local (solo desarrollo; DEV=false en la versión pública) ----------
const DEV = false;   // true solo en la copia de desarrollo (monitor local)
const MON = 'http://127.0.0.1:8765';
const report = (ev) => DEV && fetch(MON + '/event', { method: 'POST', body: JSON.stringify(ev) }).catch(() => {});
async function applyRemoteControl() {
  if (!DEV) return;
  let c;
  try { const r = await fetch(MON + '/control', { cache: 'no-store' }); if (!r.ok) return; c = await r.json(); } catch (_) { return; }
  const { lastCtl = {} } = await chrome.storage.local.get('lastCtl');
  if (c.enabledCmd && c.enabledCmd.id !== lastCtl.enabledId) {
    lastCtl.enabledId = c.enabledCmd.id;
    await chrome.storage.local.set({ lastCtl, enabled: !!c.enabledCmd.value });
    await addLog(c.enabledCmd.value ? '▶️ Reactivado por el monitor' : '⏸️ Pausado por el monitor');
  }
  if (c.settingsCmd && c.settingsCmd.id !== lastCtl.settingsId) {
    lastCtl.settingsId = c.settingsCmd.id;
    await chrome.storage.local.set({ lastCtl, ...c.settingsCmd.patch });
    await addLog(`⚙️ Ajustes cambiados por el monitor: ${JSON.stringify(c.settingsCmd.patch)}`);
  }
  if (c.reloadId && c.reloadId !== lastCtl.reloadId) {
    lastCtl.reloadId = c.reloadId;
    await chrome.storage.local.set({ lastCtl });
    report({ type: 'reloading' });
    setTimeout(() => chrome.runtime.reload(), 300);
  }
}

const addLog = async (text) => {
  report({ type: 'log', text });
  const s = await getState();
  const log = [{ t: Date.now(), text }, ...(s.log || [])].slice(0, 30);
  await setState({ log });
};
let lastStatus = '';
const status = (text) => { if (text !== lastStatus) { lastStatus = text; report({ type: 'status', text }); } return setState({ status: text }); };

journalMigrate();
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create('check', { periodInMinutes: 0.5 }));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create('check', { periodInMinutes: 0.5 }));
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'check') check(); });
chrome.alarms.get('check').then((a) => { if (!a) chrome.alarms.create('check', { periodInMinutes: 0.5 }); });

// ---------- Kick API ----------
async function kickJson(url) {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'include' });
    if (r.ok) return await r.json();
  } catch (_) {}
  // Fallback (Cloudflare): pedir el fetch a una pestaña de kick.com
  const [tab] = await chrome.tabs.query({ url: 'https://kick.com/*' });
  if (!tab) throw new Error('Kick bloqueó la petición; abre kick.com en una pestaña');
  const res = await chrome.tabs.sendMessage(tab.id, { type: 'fetchJson', url });
  if (!res || res.error) throw new Error(res?.error || 'fetch fallido');
  return res.data;
}

async function loadEmotes(slug) {
  try {
    const groups = await kickJson(`https://kick.com/emotes/${slug}`);
    const out = [];
    for (const g of groups || []) for (const e of g.emotes || []) {
      if (!e.subscribers_only) out.push({ id: e.id, name: e.name });
    }
    return out.slice(0, 120);
  } catch (_) { return []; }
}

// ---------- Ciclo principal ----------
let checking = false, checkingSince = 0;
async function check() {
  if (checking && Date.now() - checkingSince < 120000) return;
  checking = true; checkingSince = Date.now();
  try {
    await applyRemoteControl();
    const cfg = await getSettings();
    const st = await getState();
    if (!cfg.enabled) { if (st.live) await stop('Pausado'); else await status('Pausado'); return; }
    if (!cfg.groqKey) { await status('Falta tu API key de Groq (gratis)'); return; }
    if (!cfg.channels.length) { await status('Agrega un streamer'); return; }

    let found = null;
    for (const slug of cfg.channels) {
      try {
        const c = await kickJson(`https://kick.com/api/v2/channels/${slug}`);
        if (c.livestream) { found = { slug: c.slug, c }; break; }
      } catch (e) { await status(`Error consultando ${slug}: ${e.message}`); }
    }

    if (!found) {
      if (st.live) await stop('El live terminó');
      else await status('Esperando a que alguien prenda live…');
      return;
    }

    if (st.live?.slug === found.slug) {
      // vigilante: si el ciclo de comentarios no se reprogramó a tiempo, reiniciar el offscreen
      if (st.nextAt && Date.now() > st.nextAt + 150000 && (await chrome.offscreen.hasDocument())) {
        await addLog('♻️ El bot se trabó, reiniciándolo');
        await setState({ nextAt: Date.now() + 60000 });
        await chrome.offscreen.closeDocument().catch(() => {});
      }
      await ensureRunning(st.live, cfg);
      if (st.live.sessionKey) journalTick(st.live.sessionKey);
    } else {
      if (st.live) await stop('Cambiando de canal');
      await start(found.slug, found.c, cfg);
    }
  } finally { checking = false; }
}

async function start(slug, c, cfg) {
  const ls = c.livestream;
  const live = {
    slug,
    name: c.user?.username || slug,
    chatroomId: c.chatroom?.id,
    channelId: c.id,
    title: ls.session_title || '',
    category: (ls.categories || []).map((x) => x.name).join(', '),
    language: ls.language || '',
    playbackUrl: c.playback_url,
    emotes: await loadEmotes(slug),
    tabId: null,
    host: null,                                            // quién transmite (si varias personas comparten el canal)
    knownHosts: await jGet('hosts:' + slug, []),
    hostInfo: await personBrief(c.user?.username || slug).catch(() => '')
  };
  live.tabId = await ensureTab(slug);
  if (cfg.record !== false) live.sessionKey = await journalStart(live);
  await setState({ live, pending: null });
  await addLog(`🟢 ${live.name} está en vivo: ${live.title}`);
  await ensureOffscreen(true);
  await sendOffscreen({ type: 'start', cfg, live, lastSentAt: (await chrome.storage.local.get('lastSentAt')).lastSentAt || 0 });
  await status(`Conectado a ${live.name}`);
}

async function stop(reason) {
  const key = (await getState()).live?.sessionKey;
  await sendOffscreen({ type: 'stop' }).catch(() => {});
  await chrome.offscreen.closeDocument().catch(() => {});
  await setState({ live: null, pending: null });
  await status(reason);
  await addLog(`⚪ ${reason}`);
  if (key) {
    await addLog('📚 Generando resumen del stream y bibliografía…');
    const r = await journalFinalize(key, true);
    await addLog(r?.ok ? '📚 Resumen guardado en la Bitácora' : `📚 Sin resumen: ${r?.error || 'error'}`);
  }
}

async function ensureRunning(live, cfg) {
  const had = await chrome.offscreen.hasDocument();
  if (!had) {
    await ensureOffscreen(true);
    await sendOffscreen({ type: 'start', cfg, live, lastSentAt: (await chrome.storage.local.get('lastSentAt')).lastSentAt || 0 });
  }
  // la pestaña puede haberse cerrado
  try { await chrome.tabs.get(live.tabId); } catch (_) {
    live.tabId = await ensureTab(live.slug);
    await setState({ live });
  }
}

async function ensureTab(slug) {
  const tabs = await chrome.tabs.query({ url: `https://kick.com/${slug}*` });
  let tab = tabs.find((t) => new URL(t.url).pathname.toLowerCase() === `/${slug.toLowerCase()}`) || tabs[0];
  if (!tab) tab = await chrome.tabs.create({ url: `https://kick.com/${slug}`, active: false });
  await chrome.tabs.update(tab.id, { muted: true }).catch(() => {});
  return tab.id;
}

// ---------- Offscreen ----------
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA'],      // sin límite de vida (AUDIO_PLAYBACK se cierra tras 30 s sin sonido audible)
    justification: 'Capturar el audio del live (MediaStream) para generar comentarios con contexto.'
  });
}
const sendOffscreen = (msg) => chrome.runtime.sendMessage({ ...msg, target: 'offscreen' });

// ---------- Envío al chat ----------
async function sendToChat(text) {
  const st = await getState();
  if (!st.live) return { ok: false, error: 'sin live' };
  let tabId = st.live.tabId;
  try { await chrome.tabs.get(tabId); } catch (_) { tabId = await ensureTab(st.live.slug); }
  const msg = { type: 'send', text, chatroomId: st.live.chatroomId };
  try {
    return (await chrome.tabs.sendMessage(tabId, msg)) || { ok: false, error: 'sin respuesta de la pestaña' };
  } catch (_) {
    // La pestaña no tiene el content script (se abrió antes de instalar/recargar): inyectarlo y reintentar
    try {
      await waitTabLoaded(tabId);
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      return (await chrome.tabs.sendMessage(tabId, msg)) || { ok: false, error: 'sin respuesta de la pestaña' };
    } catch (e) {
      return { ok: false, error: 'No pude usar la pestaña de Kick: ' + e.message };
    }
  }
}

async function waitTabLoaded(tabId, ms = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === 'complete') return;
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function deliver(text, meta) {
  const res = await sendToChat(text);
  if (res.ok) {
    const { recentSent = [], sentHistory = [] } = await chrome.storage.local.get(['recentSent', 'sentHistory']);
    const st0 = await getState();
    const entry = { t: Date.now(), text, heard: meta?.transcripcion || '', original: meta?.original && meta.original !== text ? meta.original : '', channel: st0.live?.host && st0.live.host.toLowerCase() !== String(st0.live.name).toLowerCase() ? `${st0.live.host} · canal ${st0.live.name}` : st0.live?.name || '' };
    await chrome.storage.local.set({ lastSentAt: Date.now(), recentSent: [text, ...recentSent].slice(0, 15), sentHistory: [entry, ...sentHistory].slice(0, 300) });
    report({ type: 'sent', text, heard: meta?.transcripcion || '' });
    await addLog(`💬 ${text}  (${meta?.latency ?? '?'} ms)`);
    sendOffscreen({ type: 'sent', text }).catch(() => {});
  } else {
    await addLog(`❌ No se pudo enviar: ${res.error}`);
  }
  return res;
}

// ---------- Anti-repetición ----------
const norm = (t) => t.toLowerCase().replace(/\[emote:\d+:[^\]]+\]/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
const STOP = new Set('que qué los las del con por para una uno unos unas esa ese eso esto esta este muy mas más como pero porque cuando donde quien ahora ahi ahí aqui aquí bien mal todo toda todos jaja jajaja jajajaja bro wey sus tus mis les nos son esta está estan están hay fue ser era'.split(' '));
function tooSimilar(text, recent) {
  const a = new Set(norm(text).filter((w) => !STOP.has(w)));
  if (!a.size) return false;
  return recent.some((r) => {
    const b = new Set(norm(r).filter((w) => !STOP.has(w)));
    const inter = [...a].filter((w) => b.has(w)).length;
    return inter >= 2 && inter / Math.min(a.size, b.size || 1) >= 0.5;   // al menos 2 palabras importantes en común
  });
}

// ---------- Mensajes ----------
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.target === 'offscreen') return;
  (async () => {
    const cfg = await getSettings();
    switch (msg.type) {
      case 'comment': {
        const { lastSentAt = 0 } = await chrome.storage.local.get('lastSentAt');
        if (Date.now() - lastSentAt < 180000) {
          await addLog(`⏳ Descartado: aún no pasan 3 min desde el último mensaje`);
          reply({ ok: false });
          break;
        }
        if (tooSimilar(msg.text, (await chrome.storage.local.get('recentSent')).recentSent || [])) {
          await addLog(`🔁 Descartado por parecido a uno reciente: "${msg.text}"`);
          reply({ ok: false });
          break;
        }
        if (cfg.mode === 'auto') reply(await deliver(msg.text, msg));
        else {
          await setState({ pending: { text: msg.text, t: Date.now() } });
          chrome.action.setBadgeText({ text: '1' });
          chrome.action.setBadgeBackgroundColor({ color: '#53fc18' });
          reply({ ok: true });
        }
        break;
      }
      case 'status': await status(msg.text); reply({ ok: true }); break;
      case 'nextAt': await setState({ nextAt: msg.t }); reply({ ok: true }); break;
      case 'log': await addLog(msg.text); reply({ ok: true }); break;
      case 'approve': {
        chrome.action.setBadgeText({ text: '' });
        await setState({ pending: null });
        reply(await deliver(msg.text));
        break;
      }
      case 'discard':
        chrome.action.setBadgeText({ text: '' });
        await setState({ pending: null });
        reply({ ok: true });
        break;
      case 'settingsChanged': {
        const st = await getState();
        if (st.live && (await chrome.offscreen.hasDocument())) await sendOffscreen({ type: 'config', cfg });
        check();
        reply({ ok: true });
        break;
      }
      case 'chatHistory':
        try { reply({ data: await kickJson(`https://kick.com/api/v2/channels/${msg.channelId}/messages`) }); }
        catch (e) { reply({ error: e.message }); }
        break;
      case 'modDeleted':
        await addLog(`🛑 Un moderador borró: "${msg.text}" → pausa de 3 min`);
        await status('Pausa de 3 min (mensaje borrado por un moderador)');
        sendOffscreen({ type: 'cooldown', ms: 180000 }).catch(() => {});
        reply({ ok: true });
        break;
      case 'apiCall':
        await bumpUsage();
        reply({ ok: true });
        break;
      case 'transcript': {
        const st = await getState();
        if (st.live?.sessionKey) await journalTranscript(st.live.sessionKey, msg.t, msg.text);
        reply({ ok: true });
        break;
      }
      case 'journalSummary': reply(await journalFinalize(msg.key, false).catch((e) => ({ ok: false, error: e.message }))); break;
      case 'journalProfile': reply(await journalRebuildProfile(msg.slug).catch((e) => ({ ok: false, error: e.message }))); break;
      case 'journalDelete': reply(await journalDelete(msg.key)); break;
      case 'journalAsk': reply(await journalAsk(msg.slug, msg.q).catch((e) => ({ ok: false, error: e.message }))); break;
      case 'host': {
        const st = await getState();
        if (!st.live) { reply({ ok: false }); break; }
        const live = { ...st.live, host: msg.name };
        if (!live.knownHosts.some((h) => h.toLowerCase() === msg.name.toLowerCase())) live.knownHosts = [...live.knownHosts, msg.name];
        live.hostInfo = await personBrief(msg.name).catch(() => '');
        await setState({ live });
        await addLog(`🎙️ Ahora transmite: ${msg.name}${msg.pista ? ` (${msg.pista})` : ''}`);
        journalHost(cfg.record !== false ? live.sessionKey : null, msg.name, live.slug);
        sendOffscreen({ type: 'hostInfo', host: msg.name, info: live.hostInfo }).catch(() => {});
        reply({ ok: true });
        break;
      }
      case 'freshPlayback':
        try { const c = await kickJson(`https://kick.com/api/v2/channels/${msg.slug}`); reply({ url: c.playback_url }); }
        catch (e) { reply({ error: e.message }); }
        break;
      case 'checkNow': check(); reply({ ok: true }); break;
      case 'testComment': sendOffscreen({ type: 'tickNow' }).catch(() => {}); reply({ ok: true }); break;
      default: reply({ ok: false });
    }
  })();
  return true;
});

check();
