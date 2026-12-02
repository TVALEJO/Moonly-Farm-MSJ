// Escucha el live (HLS), lee el chat y genera comentarios con Groq.
// Ninguna petición puede colgarse para siempre (eso dejaba el bot congelado)
const __fetch = self.fetch.bind(self);
self.fetch = (u, o = {}) => __fetch(u, { signal: AbortSignal.timeout(45000), ...o });
const SR = 16000;              // 16 kHz mono: suficiente para voz y liviano
const RING_SECONDS = 75;

let cfg = null, live = null;
let hls = null, audioCtx = null;
let ring = new Float32Array(SR * RING_SECONDS), ringPos = 0, ringFilled = 0;
let wsTimer = null;
let chat = [];                 // últimos mensajes del chat
let chatUsers = [];            // usuarios activos (para corregir nombres mal transcritos)
let mine = [];                 // mis últimos mensajes
let memory = [];               // resúmenes de lo que ha pasado en el stream
let tracked = [];              // mensajes enviados, para detectar si un moderador los borra
let busySince = 0;
let loopTimer = null, busy = false, backoffUntil = 0, cooldownUntil = 0, lastSentAt = 0;
const MIN_GAP = 180000;           // nunca más de 1 comentario cada 3 min

const bg = (msg) => kmsg(msg).catch(() => {});
const setStatus = (text) => bg({ type: 'status', text });
const log = (text) => bg({ type: 'log', text });

chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (msg.target !== 'kac-offscreen') return;
  if (msg.type === 'ping') { reply({ running: !!live }); return; }
  if (msg.type === 'start') { lastSentAt = msg.lastSentAt || 0; restorePool(msg.keyPool); start(msg.cfg, msg.live); }
  else if (msg.type === 'stop') { stopAll(); live = null; }
  else if (msg.type === 'config') { cfg = msg.cfg; schedule(); }
  else if (msg.type === 'hostInfo') { if (live) { live.host = msg.host || live.host; live.hostInfo = msg.info || ''; } }
  else if (msg.type === 'sent') { lastSentAt = Date.now(); mine = [msg.text, ...mine].slice(0, 6); tracked.push({ text: msg.text, sentAt: Date.now(), id: null, at: 0 }); }
  else if (msg.type === 'tickNow') tick(true);
  else if (msg.type === 'cooldown') { cooldownUntil = Date.now() + msg.ms; schedule(msg.ms / 1000 + 5); }
  reply({ ok: true });
});

// ---------- Inicio / parada ----------
let audioWatch = null, lastTime = -1, stuckSince = 0, restarting = false, recordTimer = null;

async function start(c, l) {
  stopAll();
  cfg = c; live = l;
  keepAlive(true);
  chat = []; mine = []; tracked = []; memory = [];
  startChat();
  schedule(Math.max(10, (MIN_GAP - (Date.now() - lastSentAt)) / 1000 + 1));
  restartAudio(false);
  // registro continuo: transcribe cada 60 s para la bitácora
  recordTimer = setInterval(recordChunk, 60000);
  heard = []; hostCandidate = null;
  hostTimer = setInterval(detectHost, 10 * 60000);   // cada 10 min: ahorra cuota
  setTimeout(detectHost, 2.5 * 60000);
  // vigilante: si el video no avanza en 20 s, reconecta el audio con un enlace nuevo
  audioWatch = setInterval(() => {
    const v = document.querySelector('video');
    if (!v || restarting) return;
    if (v.paused) v.play().catch(() => {});      // Chrome pausa videos silenciados ocultos: reanudar sin reiniciar
    if (v.currentTime !== lastTime) { lastTime = v.currentTime; stuckSince = 0; return; }
    if (!stuckSince) stuckSince = Date.now();
    if (Date.now() - stuckSince > 20000) { stuckSince = 0; restartAudio(true); }
  }, 2000);
}

async function restartAudio(fresh) {
  if (restarting) return;
  restarting = true;
  try {
    stopAudio();
    let url = live.playbackUrl;
    if (fresh) {
      setStatus('Reconectando audio del live…');
      const res = await kmsg({ type: 'freshPlayback', slug: live.slug }).catch(() => null);
      if (res?.url) url = live.playbackUrl = res.url;
    }
    await withTimeout(startAudio(url), 20000, 'el stream no cargó');
    setStatus(`Escuchando a ${live.name}`);
  } catch (e) {
    setStatus('Error de audio: ' + e.message + ' (reintento en 20 s)');
    setTimeout(() => { if (live) restartAudio(true); }, 20000);
  } finally {
    restarting = false;
  }
}

const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

function stopAudio() {
  if (hls) { hls.destroy(); hls = null; }
  if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  document.querySelectorAll('video').forEach((v) => v.remove());
  ringPos = 0; ringFilled = 0; lastTime = -1;
}

// Mantener despierto el service worker mientras el bot está en un live.
// Sin esto Chrome lo duerme a los ~30 s cuando el popup está cerrado y los comentarios se pierden.
let kaPort = null, kaTimer = null;
function keepAlive(on) {
  clearInterval(kaTimer); kaTimer = null;
  try { kaPort?.disconnect(); } catch (_) {}
  kaPort = null;
  if (!on) return;
  const connect = () => {
    try {
      kaPort = chrome.runtime.connect({ name: 'kac-keepalive' });
      kaPort.onDisconnect.addListener(() => { kaPort = null; });
    } catch (_) { kaPort = null; }
  };
  connect();
  kaTimer = setInterval(() => {
    if (!kaPort) connect();
    try { kaPort?.postMessage({ t: Date.now() }); } catch (_) { kaPort = null; }
  }, 20000);
}

function stopAll() {
  keepAlive(false);
  clearTimeout(loopTimer); loopTimer = null;
  clearInterval(audioWatch); audioWatch = null;
  clearInterval(recordTimer); recordTimer = null;
  clearInterval(hostTimer); hostTimer = null;
  clearTimeout(wsTimer);
  stopAudio();
}

// ---------- Audio ----------
async function startAudio(url) {
  // un <video> nuevo cada vez: un mismo elemento solo se puede conectar a un AudioContext
  const video = document.createElement('video');
  video.playsInline = true;
  document.body.appendChild(video);

  hls = new Hls({ enableWorker: false, lowLatencyMode: true, liveSyncDurationCount: 2, maxBufferLength: 10 });
  hls.on(Hls.Events.MANIFEST_PARSED, () => {
    // la calidad más baja: solo nos importa el audio
    const order = hls.levels.map((lv, i) => [lv.bitrate, i]).sort((a, b) => a[0] - b[0]);
    hls.currentLevel = (order[1] || order[0])[1];   // 360p aprox: mejor audio que 160p, poco consumo
  });
  hls.on(Hls.Events.ERROR, (_e, d) => {
    if (!d.fatal) return;
    if (d.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
    else restartAudio(true);          // red caída o enlace vencido: pedir uno nuevo
  });
  hls.loadSource(url);
  hls.attachMedia(video);

  // El video va SILENCIADO (siempre puede reproducirse solo) y el audio se toma con captureStream(),
  // que entrega el sonido real aunque el elemento esté en mute.
  video.muted = true;
  video.addEventListener('pause', () => { if (hls) video.play().catch(() => {}); });
  await video.play();

  audioCtx = new AudioContext({ sampleRate: SR });
  await audioCtx.audioWorklet.addModule(chrome.runtime.getURL('chatbot/pcm-worklet.js'));
  const stream = video.captureStream();
  if (!stream.getAudioTracks().length) {
    await withTimeout(new Promise((r) => stream.addEventListener('addtrack', r, { once: true })), 10000, 'sin pista de audio');
  }
  const src = audioCtx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(audioCtx, 'pcm-collector', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  node.port.onmessage = (e) => pushRing(e.data);
  // salida casi inaudible: mantiene vivo el documento offscreen
  const g = audioCtx.createGain();
  g.gain.value = 0.001;
  src.connect(node);
  node.connect(g).connect(audioCtx.destination);
  await withTimeout(audioCtx.resume(), 5000, 'el audio no arrancó');
}

function pushRing(chunk) {
  for (let i = 0; i < chunk.length; i++) {
    ring[ringPos] = chunk[i];
    ringPos = (ringPos + 1) % ring.length;
  }
  ringFilled = Math.min(ring.length, ringFilled + chunk.length);
}

function lastSamples(seconds) {
  const n = Math.min(ringFilled, Math.floor(seconds * SR));
  const out = new Float32Array(n);
  let p = (ringPos - n + ring.length) % ring.length;
  for (let i = 0; i < n; i++) { out[i] = ring[p]; p = (p + 1) % ring.length; }
  return out;
}

function rms(s) {
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += s[i] * s[i];
  return Math.sqrt(sum / (s.length || 1));
}

function wavBase64(samples) {
  const bytes = wavBytes(samples);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function wavBytes(samples) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, SR, true); v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

// ---------- Chat (historial reciente de Kick, cada 5 s) ----------
function startChat() {
  const poll = async () => {
    if (!live) return;
    try {
      const res = await kmsg({ type: 'chatHistory', channelId: live.channelId || live.chatroomId });
      const msgs = res?.data?.data?.messages || [];
      checkDeleted(msgs);
      chatUsers = [...new Set(msgs.map((d) => d.sender?.username).filter(Boolean))].slice(0, 60);
      chat = msgs
        .filter((d) => d.type === 'message' && !isNoise(d))
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
        .slice(-25)
        .map((d) => ({ user: d.sender?.username || '?', t: +new Date(d.created_at) || Date.now(), text: String(d.content || '').replace(/\[emote:\d+:([^\]]+)\]/g, '$1').slice(0, 200) }));
    } catch (_) {}
    wsTimer = setTimeout(poll, 5000);
  };
  poll();
}

const RISKY = /\b(trag|chup|mam[ao]|verga|pito|pene|culo|cul[eo]|coger|cog[ií]|follar|puta|puto|put[ao]s|sexo|sexual|porno|teta|nalg|v[ae]gina|polla|co[ñn]o|marica|maric[oó]n|negr[ao]s?|retrasad|mog[oó]lic|suicid|matar|violar|viola|droga|nazi|hitler)\w*/i;
const CONFUSED = /\b(no entiendo|no entend[ií]|no se entiende|qu[eé] significa|qu[eé] quiere decir|qu[eé] dijo|qu[eé] dijiste|qu[eé] es eso|c[oó]mo que|de qu[eé] habla|esa frase|eso de)\b/i;
// Modismos regionales: el bot escribe en español latino neutro, nunca mexicano ni de España
const REGIONAL = /(^|[^\p{L}])(w[eu]y|g[uü]e?y|chid[oa]s?|neta|[oó]rale|[aá]ndale|h[ií]jole|no manches|no mames|qu[eé] onda|qu[eé] pedo|a huevo|ch[ao]mba|cuates?|carnal|morr[oa]s?|ching[oó]n|chingad[oa]|pinche|padr[ií]sim[oa]|qu[eé] padre|chafa|nel|sale y vale|vosotros|mola|molan|guay|flipante|t[ií]o|hostia|joder|chaval|mogoll[oó]n)(?=$|[^\p{L}])/iu;
// ¿Alguien del chat (otro espectador u otro bot) ya dijo algo parecido en los últimos minutos?
const STOPW = new Set('que los las del con por para una uno unos unas esa ese eso esto esta este muy mas como pero porque cuando donde quien ahora ahi aqui bien mal todo toda todos jaja jajaja jajajaja bro sus tus mis les nos son estan hay fue ser era'.split(' '));
const words = (t) => String(t).toLowerCase().replace(/\[emote:\d+:[^\]]+\]/g, '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9ñ ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOPW.has(w));
function similarToChat(text, minutes = 4) {
  const a = new Set(words(text));
  if (!a.size) return null;
  const since = Date.now() - minutes * 60000;
  return chat.find((c) => {
    if ((c.t || 0) < since) return false;
    const b = new Set(words(c.text));
    if (!b.size) return false;
    const inter = [...a].filter((w) => b.has(w)).length;
    return inter >= Math.min(2, a.size) && inter / Math.min(a.size, b.size) >= 0.5;
  }) || null;
}
const KNOWN_BOTS = /bot|nightbot|streamelements|fossabot|moobot|kickbot|botrix/i;
function isNoise(d) {
  const badges = (d.sender?.identity?.badges || []).map((b) => b.type);
  if (badges.includes('moderator') || badges.includes('staff')) return true;
  if (KNOWN_BOTS.test(d.sender?.username || '')) return true;
  const c = String(d.content || '').trim();
  return c.startsWith('!') || /https?:\/\//i.test(c);
}

function checkDeleted(msgs) {
  if (!msgs.length) return;
  const ids = new Set(msgs.map((m) => m.id));
  const oldest = Math.min(...msgs.map((m) => +new Date(m.created_at)));
  const now = Date.now();
  for (const t of tracked) {
    if (!t.id && now - t.sentAt < 60000) {
      const found = msgs.find((m) => m.content === t.text && +new Date(m.created_at) >= t.sentAt - 15000);
      if (found) { t.id = found.id; t.at = +new Date(found.created_at); }
    } else if (t.id && !ids.has(t.id) && oldest < t.at) {
      t.deleted = true;
      bg({ type: 'modDeleted', text: t.text });
    }
  }
  tracked = tracked.filter((t) => !t.deleted && now - t.sentAt < 10 * 60000);
}

// ---------- Generación ----------
function schedule(firstDelaySec) {
  clearTimeout(loopTimer);
  if (!cfg) return;
  const min = Math.max(180, +cfg.minInterval || 180), max = Math.max(min, +cfg.maxInterval || min);
  const sec = firstDelaySec ?? (min + Math.random() * (max - min));
  loopTimer = setTimeout(() => tick(false), sec * 1000);
  bg({ type: 'nextAt', t: Date.now() + sec * 1000 });
}

function pickStyle() {
  const r = Math.random();
  const len = r < 0.45 ? [1, 4] : r < 0.85 ? [4, 8] : [8, 12];
  const emoji = Math.random() < 0.2;     // solo ~1 de cada 5 mensajes lleva emoji/emote
  return { len, emoji };
}
let style = pickStyle();

const who = () => live.host || live.name;   // quien transmite ahora (canal compartido) o el dueño del canal
const whoLine = () => live.host && live.host.toLowerCase() !== String(live.name).toLowerCase()
  ? `Ahora transmite ${live.host} en el canal de ${live.name} (varias personas se turnan este canal; háblale a ${live.host}).`
  : '';

function systemPrompt(mode = 'audio') {
  const emotes = live.emotes.map((e) => e.name).join(', ');
  return `Eres un espectador real viendo EN VIVO el stream de "${who()}" en Kick.
${whoLine()}
Título del stream: ${live.title || '-'}${live.hostInfo ? `\nLo que sabes de ${who()} (úsalo solo si viene al caso, nunca inventes): ${live.hostInfo}` : ''}
Categoría/juego: ${live.category || '-'}
Tu personalidad: ${cfg.persona}
Idioma de tus mensajes: ${cfg.language}

${mode === 'audio'
  ? 'Recibes un AUDIO con los últimos segundos del stream. Haz esto, en orden:\n1) "transcripcion": transcribe lo que dice el streamer en el audio (literal, breve). Si no se entiende o solo hay música/ruido, déjalo vacío.'
  : 'Recibes la TRANSCRIPCIÓN automática de los últimos segundos del stream (puede tener errores; ignora frases que no tengan sentido). Responde SOLO con un JSON con las claves "resumen", "comentario" y "seguro". Haz esto, en orden:'}
2) "resumen": en una frase, qué está pasando AHORA en el stream según el audio.
3) "comentario": UN mensaje de chat que reaccione a algo CONCRETO de la transcripción: responde a lo que dijo, opina o haz una pregunta sobre eso.
4) "seguro": true solo si el comentario se apoya claramente en algo que se escuchó en el audio.

Reglas del comentario:
- Debe tener sentido para cualquiera que esté viendo el stream en este momento. Nada inventado: si no lo escuchaste, no lo digas.
- El chat reciente es solo para que entiendas el ambiente. NO copies ni repitas lo que dice el chat, y no respondas a comandos (!tts, etc.) ni a bots. Si alguien del chat ya comentó lo mismo que ibas a decir, di otra cosa o pon "seguro": false.
- Dialecto OBLIGATORIO: español latinoamericano neutro, entendible en cualquier país (jaja, bro, qué crack, uff, brutal, se pasó). PROHIBIDO cualquier modismo mexicano (wey, güey, neta, chido, órale, no manches, qué onda, padre, chamba, carnal) o de España (tío, mola, guay, vosotros, joder), aunque el streamer los use.
- LARGO OBLIGATORIO para este mensaje: entre ${style.len[0]} y ${style.len[1]} palabras. Escribe como la gente real en el chat: casi todo en minúsculas, sin punto final, sin signos ¿ ¡, ortografía relajada.
- ${style.emoji ? `Puedes usar como máximo UN emoji o UN emote (emotes entre llaves, ej. {${live.emotes[0]?.name || 'KEKW'}}). Disponibles: ${emotes || 'ninguno'}` : 'NO uses emojis ni emotes en este mensaje, solo texto.'}
- Sin hashtags, sin comillas, sin @, no digas que eres IA. NO repitas ni parafrasees tus mensajes anteriores: cada mensaje debe hablar de algo distinto.
- NO cites ni repitas frases literales del streamer y NO preguntes qué significa algo que dijo: la transcripción puede estar mal y queda raro.
- Nada con doble sentido, sexual, vulgar, insultos, política, religión ni temas delicados. Si lo que se escuchó va por ahí, pon "seguro": false.
- El mensaje debe ser una frase COMPLETA que se entienda sola.
- Reacciona a la IDEA general, no repitas palabras sueltas de la transcripción. Si una palabra no existe en español o suena mal transcrita (ej. "zapique"), NO la uses; si el sentido depende de ella, pon "seguro": false.
- No comentes sobre no entender algo ni sobre frases o palabras raras: si algo de la transcripción no tiene sentido, ignóralo.
- Nombres: la transcripción escribe mal los nombres de usuario. Si algo suena a un usuario de la lista de "Usuarios del chat", es ese usuario (escríbelo tal cual). No menciones nombres que no estén en esa lista, en el título o claramente dichos por el streamer.
- Antes de responder, relee el comentario: si no tiene sentido lógico por sí solo, mezcla ideas o suena a frase armada por una máquina, pon "seguro": false.
- Si no hay nada claro que comentar, pon "seguro": false.`;
}

function postProcess(raw) {
  let t = String(raw || '').replace(/^["'«“]+|["'»”]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!t || /^SKIP\b/i.test(t)) return null;
  const byName = new Map(live.emotes.map((e) => [e.name.toLowerCase(), e]));
  t = t.replace(/\{([A-Za-z0-9_]+)\}/g, (m, n) => {
    const e = byName.get(n.toLowerCase());
    return e ? `[emote:${e.id}:${e.name}]` : '';
  }).replace(/\s+/g, ' ').trim();
  // emojis/emotes: como máximo uno, y solo si el estilo lo permite
  const EMO = /(\[emote:\d+:[^\]]+\]|\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*)/gu;
  let seen = 0;
  t = t.replace(EMO, (m) => (style.emoji && seen++ === 0 ? m : '')).replace(/\s+/g, ' ').trim();
  t = t.replace(/[.。]+$/, '').replace(/^[¿¡]/, '');
  const words = t.split(' ');
  if (words.length > style.len[1] + 4) return null;            // demasiado largo: descartar, nunca cortar
  const DANGLING = /\b(el|la|los|las|un|una|de|del|que|y|o|a|al|en|con|por|para|mi|tu|su|lo|le|se|me|te|nos|eso de|como|pero|si)$/i;
  if (DANGLING.test(t.replace(/[^\p{L}\s]/gu, '').trim())) return null;   // frase incompleta
  if (!t) return null;
  if (RISKY.test(t) || CONFUSED.test(t) || REGIONAL.test(t)) return null;
  const banned = (cfg.banned || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (banned.some((b) => t.toLowerCase().includes(b))) return null;
  if (mine.some((m) => m.toLowerCase() === t.toLowerCase())) return null;
  // no copiar ni decir lo mismo que otro del chat (otros espectadores u otros bots)
  if (similarToChat(t)) return null;
  return t.slice(0, 120) || null;
}

// ---------- Groq (Whisper + Llama) ----------
const GROQ = 'https://api.groq.com/openai/v1';
const GROQ_CHAT_FALLBACK = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'];
const exhausted = {};            // modelo -> hasta cuándo no usarlo (límite alcanzado)
const WHISPER_MODELS = ['whisper-large-v3', 'whisper-large-v3-turbo'];   // v3 completo: más preciso
const LANGS = { spanish: 'es', english: 'en', portuguese: 'pt', french: 'fr', italian: 'it' };
const HALLUCINATION = /amara\.org|subt[ií]tulos (realizados|por)|gracias por ver|suscr[ií]bete|thanks for watching|♪/i;

// ---------- Pool de keys de Groq ----------
// Las peticiones se reparten entre las keys (una tras otra). Si una se queda sin cuota en un
// modelo, se salta solo para ese modelo hasta que vuelva. El estado de cada key se guarda en el
// service worker para mostrarlo en el popup y no perderlo si se reinicia el bot.
const kid = (k) => k.slice(-6);
let keyDead = {};                // "id|modelo" -> hasta cuándo no usarla
let keyStats = {};               // id -> { day, calls, invalid, remaining, limit, lastUsed, warned }
let keyCursor = 0, reportTimer = null;
const groqKeys = () => String(cfg?.groqKey || '').split(/[\s,;]+/).filter((k) => /^gsk_/.test(k));
function restorePool(pool) {
  keyDead = { ...(pool?.dead || {}) };
  keyStats = { ...(pool?.stats || {}) };
}
function reportPool() {
  clearTimeout(reportTimer);
  reportTimer = setTimeout(() => bg({ type: 'keyPool', pool: { dead: keyDead, stats: keyStats, t: Date.now() } }), 500);
}
function statFor(key) {
  const id = kid(key), day = new Date().toDateString();
  const s = keyStats[id];
  if (!s || s.day !== day) keyStats[id] = { day, calls: 0, invalid: s?.invalid || false, remaining: null, limit: null, lastUsed: 0, warned: false };
  return keyStats[id];
}
async function groqFetch(path, body, isForm) {
  const model = isForm ? body.get('model') : body.model;
  const keys = groqKeys();
  let last = null;
  const first = keyCursor % Math.max(1, keys.length);
  for (let n = 0; n < keys.length; n++) {
    const i = (first + n) % keys.length, key = keys[i], id = kid(key) + '|' + model;
    if (keyDead[id] > Date.now()) continue;
    const st = statFor(key);
    if (st.invalid && n < keys.length - 1) continue;
    bg({ type: 'apiCall' });
    const r = await fetch(GROQ + path, {
      method: 'POST',
      headers: isForm ? { Authorization: `Bearer ${key}` } : { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: isForm ? body : JSON.stringify(body)
    });
    st.calls++; st.lastUsed = Date.now();
    const rem = r.headers.get('x-ratelimit-remaining-requests'), lim = r.headers.get('x-ratelimit-limit-requests');
    if (rem != null && lim != null) {
      st.remaining = +rem; st.limit = +lim;
      if (+lim > 0 && +rem / +lim < 0.1 && !st.warned) { st.warned = true; log(`⚠️ La key ${i + 1} está por quedarse sin cuota diaria (${rem} de ${lim} peticiones)`); }
    }
    if (r.status === 401) {
      st.invalid = true; keyDead[id] = Date.now() + 12 * 3600000;
      log(`Groq: la key ${i + 1} no es válida${n < keys.length - 1 ? ', uso la siguiente' : ''}`);
      reportPool(); last = r;
      if (n < keys.length - 1) continue;
      return r;
    }
    if (r.status !== 429) {
      st.invalid = false;
      keyCursor = i + 1;                                   // la próxima petición empieza por la siguiente key
      reportPool();
      return r;
    }
    const daily = /per.?day|\bRPD\b|\bTPD\b|\bASD\b/i.test(await r.clone().text());
    const ra = +r.headers.get('retry-after') || 0;
    keyDead[id] = Date.now() + (daily ? 60 * 60000 : Math.max(60, ra) * 1000);
    if (daily && keys.length > 1) log(`Groq: key ${i + 1} sin cuota en ${model}, paso a la siguiente`);
    reportPool(); last = r;
  }
  return last || new Response('{"error":{"message":"all keys limited per day"}}', { status: 429 });
}

async function groqLimit(r, what) {
  const txt = await r.text();
  const daily = /per.?day|\bRPD\b|\bTPD\b|\bASD\b/i.test(txt);
  const ra = +r.headers.get('retry-after');
  const wait = daily ? 30 * 60000 : Math.max(30000, (ra || 60) * 1000);
  backoffUntil = Date.now() + wait;
  throw new Error(`${what}: límite de Groq alcanzado, pausa ${Math.round(wait / 60000) || 1} min`);
}

function normalize(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak < 0.02 || peak > 0.8) return samples;
  const g = 0.9 / peak, out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * g;
  return out;
}

function whisperPrompt() {
  // contexto para que Whisper reconozca nombres y términos (máx ~200 tokens)
  const names = [...new Set([who(), live.name, ...(live.knownHosts || []), ...chatUsers.slice(0, 15)])].join(', ');
  return `${who()} jugando ${live.category || 'videojuegos'}. Usuarios: ${names}. wey, bro, pana, huevón, parce, gg.`.slice(0, 400);
}

async function groqTranscribe(samples) {
  const bytes = wavBytes(normalize(samples));
  const lang = LANGS[String(live.language || '').toLowerCase()];
  let r = null, limited = null;
  for (const m of WHISPER_MODELS) {
    if (exhausted[m] > Date.now()) continue;
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav');
    fd.append('model', m);
    fd.append('response_format', 'json');
    fd.append('temperature', '0');
    if (lang) fd.append('language', lang);
    fd.append('prompt', whisperPrompt());
    r = await groqFetch('/audio/transcriptions', fd, true);
    if (r.status === 429) {                                   // cada modelo de audio tiene su propia cuota
      const daily = /per.?day|\bRPD\b|\bASD\b|\bASH\b/i.test(await r.clone().text());
      exhausted[m] = Date.now() + (daily ? 60 : 1) * 60000;
      limited = r; continue;
    }
    if (r.status !== 404 && r.status !== 400) break;
  }
  if (!r) {
    backoffUntil = Math.max(backoffUntil, Math.min(...WHISPER_MODELS.map((m) => exhausted[m] || 0)));
    throw new Error('Groq sin cuota de audio: pausa');
  }
  if (r.status === 429 || (!r.ok && limited)) await groqLimit(limited || r, 'Whisper');
  if (r.status === 401) throw new Error('API key de Groq inválida');
  if (!r.ok) throw new Error(`Groq Whisper ${r.status}: ${(await r.text()).slice(0, 120)}`);
  const text = String((await r.json()).text || '').trim();
  // Whisper a veces "repite" el prompt o el título en vez de transcribir: descartar
  const titleBits = String(live.title || '').toUpperCase().split(/[^A-ZÁÉÍÓÚÑ0-9]+/).filter((w) => w.length > 4);
  const upper = text.toUpperCase();
  const echoed = titleBits.filter((w) => upper.includes(w)).length >= 2 || /✅|Usuarios:|jugando .*wey, bro/i.test(text);
  if (!text || echoed || HALLUCINATION.test(text) || text.split(/\s+/).length < 6) return '';
  // Música de fondo / letra en inglés: no es el streamer hablando
  const ws = text.toLowerCase().split(/[^a-z'áéíóúñ]+/).filter(Boolean);
  const en = ws.filter((w) => /^(i|i'm|you|the|and|my|your|what|whatever|will|may|come|gone|again|love|baby|yeah|oh|it's|i'll|we|they|this|that|to|of|in|is|be|don't|can't|never|ever|myself|become|face|cross|pain|night|heart|feel|know|go|like)$/.test(w)).length;
  if (ws.length && en / ws.length > 0.3) { log('🎵 Parece música, no comento: "' + text.slice(0, 80) + '"'); return ''; }
  return text;
}

async function callGroq(samples) {
  const fresh = lastRecord && Date.now() - lastRecord.t < 40000;
  let transcripcion = fresh ? lastRecord.text.slice(-500) : await groqTranscribe(samples);
  if (!transcripcion && lastRecord && Date.now() - lastRecord.t < 50000) transcripcion = lastRecord.text.slice(-500);
  if (!transcripcion) {
    const longer = lastSamples(55);                       // a veces 30 s no alcanzan para una frase clara
    if (longer.length > samples.length + SR * 10) transcripcion = await groqTranscribe(longer);
  }
  if (transcripcion && transcripcion.split(/\s+/).length < 10) transcripcion = '';   // fragmento suelto: no alcanza para comentar
  if (!transcripcion) return { transcripcion: '', resumen: '', comentario: '', seguro: false };
  if (transcripcion !== lastRecord?.text?.slice(-500)) addHeard(transcripcion);

  const chatTxt = chat.slice(-12).map((m) => `${m.user}: ${m.text}`).join('\n') || '(vacío)';
  const memTxt = memory.map((m) => `- hace ${Math.round((Date.now() - m.t) / 60000)} min: ${m.text}`).join('\n') || '(nada aún)';
  const user = `TRANSCRIPCIÓN de los últimos segundos:\n"${transcripcion}"\n\nUsuarios del chat: ${chatUsers.join(', ') || '-'}\n\nLo que ha pasado antes en el stream:\n${memTxt}\n\nChat reciente (solo ambiente, no copiar):\n${chatTxt}\n\nTus últimos mensajes (no repetir): ${mine.join(' | ') || '-'}`;

  const models = [cfg.groqModel, ...GROQ_CHAT_FALLBACK.filter((m) => m !== cfg.groqModel)].filter((m) => m && !(exhausted[m] > Date.now()));
  if (!models.length) {
    const until = Math.min(...GROQ_CHAT_FALLBACK.map((m) => exhausted[m] || 0).filter((t) => t > Date.now()), Date.now() + 30 * 60000);
    backoffUntil = Math.max(backoffUntil, until);
    throw new Error(`Groq sin cuota en todos los modelos: pausa ${Math.ceil((until - Date.now()) / 60000)} min`);
  }
  let r, limited = null;
  for (const m of models) {
    const body = {
      model: m,
      messages: [{ role: 'system', content: systemPrompt('text') }, { role: 'user', content: user }],
      temperature: 0.7,
      // El razonamiento alto gasta más tokens antes de responder: margen para que no se corte.
      max_completion_tokens: m.includes('gpt-oss') ? 4096 : 300,
      response_format: { type: 'json_object' }
    };
    // Razonamiento alto: piensa más antes de escribir el mensaje del chat (mismo modelo gratis de Groq).
    if (m.includes('gpt-oss')) body.reasoning_effort = 'high';
    r = await groqFetch('/chat/completions', body);
    if (r.status === 429) {                                   // cada modelo tiene su propio límite
      const daily = /per.?day|\bRPD\b|\bTPD\b/i.test(await r.clone().text());
      exhausted[m] = Date.now() + (daily ? 60 : 2) * 60000;
      if (daily) log(`Groq: ${m} agotó su cuota diaria, uso otro modelo`);
      limited = r; continue;
    }
    if (r.status === 404 || (r.status === 400 && /model/i.test(await r.clone().text()))) continue;
    if (m !== cfg.groqModel) log(`Modelo Groq usado: ${m}`);
    break;
  }
  if (!r.ok) {
    if (r.status === 429 || limited) await groqLimit(limited || r, 'Chat');
    if (r.status === 401) throw new Error('API key de Groq inválida');
    throw new Error(`Groq ${r.status}: ${(await r.text()).slice(0, 120)}`);
  }
  const j = await r.json();
  let out = {};
  try { out = JSON.parse(j.choices?.[0]?.message?.content || '{}'); } catch (_) {}
  return { transcripcion, resumen: String(out.resumen || ''), comentario: String(out.comentario || ''), seguro: out.seguro === true || out.seguro === 'true' };
}

// ---------- Registro para la bitácora ----------
let heard = [];                              // últimas transcripciones (para saber quién transmite)
const addHeard = (text) => { heard.push({ t: Date.now(), text }); heard = heard.slice(-8); };
let recording = false, lastRecord = null;   // última transcripción del registro continuo
async function recordChunk() {
  if (recording || !live || !groqKeys().length) return;
  if (Date.now() < backoffUntil) return;
  const samples = lastSamples(60);
  if (samples.length < SR * 20 || rms(samples) < 0.004) return;
  recording = true;
  try {
    const text = await groqTranscribe(samples);
    if (text) { lastRecord = { t: Date.now(), text }; addHeard(text); if (cfg.record !== false) bg({ type: 'transcript', t: Date.now(), text }); }
  } catch (_) {
  } finally { recording = false; }
}

// ---------- ¿Quién está transmitiendo? (canales que comparten varias personas) ----------
let hostTimer = null, hostCandidate = null, detecting = false;
async function detectHost() {
  if (detecting || !live || !groqKeys().length || Date.now() < backoffUntil) return;
  const recent = heard.filter((h) => Date.now() - h.t < 8 * 60000);
  if (recent.map((h) => h.text).join(' ').split(/\s+/).length < 40) return;   // poco material todavía
  detecting = true;
  try {
    const known = live.knownHosts || [];
    const prompt = `Identificas quién está transmitiendo AHORA en un canal de Kick. A veces varias personas se turnan el mismo canal.
Canal: ${live.name}
Título del stream: ${live.title || '-'}
Personas que ya han transmitido en este canal: ${known.join(', ') || '(ninguna registrada)'}
Quien creíamos que transmitía: ${live.host || '(nadie aún)'}

Transcripción reciente (la voz principal es quien transmite):
${recent.map((h) => '- ' + h.text.slice(0, 400)).join('\n')}

Chat reciente:
${chat.slice(-20).map((m) => `${m.user}: ${m.text}`).join('\n') || '(vacío)'}

Pistas válidas: se presenta por su nombre; el título dice quién transmite; el chat lo saluda o le habla por su nombre ("hola X", "X eres un crack"); alguien en llamada le dice su nombre. NO confundas con personas mencionadas, invitados en llamada, rivales del juego ni usuarios del chat.
Si es alguien de la lista, usa EXACTAMENTE ese nombre. Si no hay pistas claras de que sea otra persona, devuelve a quien creíamos (o al dueño del canal "${live.name}") con "seguro": false.
Responde SOLO JSON: {"nombre":"...","seguro":true|false,"pista":"máx 12 palabras"}`;
    let out = null;
    for (const m of ['openai/gpt-oss-20b', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant']) {
      if (exhausted[m] > Date.now()) continue;
      const body = { model: m, temperature: 0, max_completion_tokens: 400, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] };
      if (m.includes('gpt-oss')) body.reasoning_effort = 'low';
      const r = await groqFetch('/chat/completions', body);
      if (r.ok) { try { out = JSON.parse((await r.json()).choices?.[0]?.message?.content || '{}'); } catch (_) {} break; }
      if (r.status === 429) exhausted[m] = Date.now() + 10 * 60000;   // probar otro modelo sin pausar los comentarios
    }
    const name = String(out?.nombre || '').trim().replace(/^@/, '').slice(0, 40);
    if (!name || !(out.seguro === true || out.seguro === 'true')) { hostCandidate = null; return; }
    if (live.host && name.toLowerCase() === live.host.toLowerCase()) { hostCandidate = null; return; }
    // para no saltar de nombre por un error: el primero se acepta, los cambios necesitan 2 detecciones seguidas
    if (live.host && hostCandidate !== name.toLowerCase()) { hostCandidate = name.toLowerCase(); return; }
    hostCandidate = null;
    live.host = name;
    bg({ type: 'host', name, pista: String(out.pista || '').slice(0, 80) });
  } catch (_) {
  } finally { detecting = false; }
}

// Revisor final (Groq): aprueba, corrige o descarta. Devuelve { decision, text, motivo }.
async function reviewComment(text, transcripcion) {
  const prompt = `Eres el moderador de calidad de los mensajes que un espectador real manda al chat de Kick del streamer "${who()}" (${live.category || '-'}).

Lo que se acaba de escuchar en el stream:
"${transcripcion.slice(0, 700)}"

Lo que pasó antes: ${memory.slice(-3).map((m) => m.text).join(' / ') || '-'}
Últimos mensajes que YA mandó este espectador: ${mine.slice(0, 6).join(' | ') || '-'}

Mensaje propuesto: "${text}"

Decide:
- "ok" si el mensaje es una frase completa, natural, reacciona a algo concreto que se escuchó, se entiende sola para cualquiera que vea el stream y no se parece a sus mensajes anteriores.
- "editar" si la idea sirve pero el mensaje es vago, supone cosas que no se dijeron, usa palabras o nombres mal transcritos o suena raro. Escribe en "texto" un mensaje mejor: español latino neutro e informal de chat (sin modismos mexicanos), minúsculas, sin punto final, 2 a 10 palabras, sin emojis salvo que el original tenga uno, basado SOLO en lo escuchado.
- "no" si no hay nada claro que comentar, o si el tema es sexual, vulgar, ofensivo, político o delicado, o si sería repetir algo ya dicho.
Al aprobar o editar, verifica que TODO lo que afirma el mensaje aparezca en lo escuchado: si menciona una acción, objeto o hecho (un golpe, una kill, un error…) que no se dijo, NO es "ok". Al editar, reacciona al detalle más concreto o gracioso que SÍ se dijo (ej. si el streamer regaña a alguien por responder whatsapp en plena pelea → "jajaja respondiendo whatsapp en plena pelea"), sin inventar nada.
Comprueba que el mensaje entienda bien la INTENCIÓN del streamer: si lo contradice, malinterpreta lo que pidió o podría leerse como troleo, NO es "ok" (ej. el streamer pide no entrar al sorteo si no van a reclamar → "cómo me salgo sin perder el premio?" está mal; mejor "tiene razón, si no van a reclamar mejor ni entren"). Prefiere afirmaciones o reacciones; aprueba preguntas solo si son naturales y claramente sobre lo que se dijo.
Mensajes de 1 o 2 palabras solo se aprueban si son una reacción universal (jajaja, nooo, gg, uff, qué locura); si no, usa "editar" para que se entienda solo (ej. "ya diez" → "uff diez de corrido").
Si lo escuchado parece LETRA DE UNA CANCIÓN (música de fondo, versos, otro idioma) y no el streamer hablando, responde "no".
Si el streamer le habla o le pide algo a una persona concreta (alguien en llamada, su equipo, un amigo), NO respondas como si fueras esa persona ni repitas su petición al chat; reacciona como espectador o responde "no".
Si el mensaje usa modismos mexicanos (wey, güey, chido, no manches, órale, neta, qué onda) o de España, usa "editar" y pásalo a español latino neutro (jaja, bro, qué crack, uff, brutal).
Nunca apruebes: citas literales raras, preguntas sobre qué significa algo, comentarios sobre no entender, palabras que no existen.
Si el mensaje no tiene sentido lógico por sí solo, mezcla dos ideas, tiene errores de concordancia o suena a frase armada por una máquina, y no se puede arreglar con lo escuchado, responde "no". Ante la duda, "no": es mejor no comentar que decir algo sin sentido.

Responde SOLO JSON: {"decision":"ok|editar|no","texto":"...","motivo":"máx 10 palabras"}`;
  for (const m of ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant']) {
    if (exhausted[m] > Date.now()) continue;
    try {
      const body = { model: m, temperature: 0, max_completion_tokens: m.includes('gpt-oss') ? 4096 : 200, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] };
      // El revisor también razona en alto: es quien decide si el mensaje tiene sentido.
      if (m.includes('gpt-oss')) body.reasoning_effort = 'high';
      const r = await groqFetch('/chat/completions', body);
      if (r.status === 429) { exhausted[m] = Date.now() + 2 * 60000; continue; }
      if (!r.ok) continue;
      const j = JSON.parse((await r.json()).choices?.[0]?.message?.content || '{}');
      const decision = String(j.decision || '').toLowerCase();
      if (decision === 'ok') return { decision: 'ok', text, motivo: j.motivo || '' };
      if (decision === 'editar') {
        const fixed = postProcess(String(j.texto || ''));
        return fixed ? { decision: 'editar', text: fixed, motivo: j.motivo || '' } : { decision: 'no', text, motivo: 'corrección no pasó filtros' };
      }
      return { decision: 'no', text, motivo: j.motivo || '' };
    } catch (_) { /* siguiente modelo */ }
  }
  return { decision: 'no', text, motivo: 'revisor no disponible' };   // sin revisor no se envía
}

async function tick(manual) {
  if (busy && Date.now() - busySince > 120000) busy = false;   // trabado: liberar
  if (busy) { if (!manual) schedule(20); return; }
  if (!manual && Date.now() < backoffUntil) {
    const left = backoffUntil - Date.now();
    setStatus(`Groq sin cuota por ahora: pausa, vuelvo en ${Math.ceil(left / 60000)} min`);
    return schedule(left / 1000 + 1);
  }
  if (!manual && Date.now() < cooldownUntil) return schedule((cooldownUntil - Date.now()) / 1000 + 1);
  if (manual && Date.now() - lastSentAt < MIN_GAP) { setStatus(`Espera ${Math.ceil((MIN_GAP - (Date.now() - lastSentAt)) / 1000)} s: mínimo 3 min entre mensajes`); return; }
  if (!manual && Date.now() - lastSentAt < MIN_GAP) return schedule((MIN_GAP - (Date.now() - lastSentAt)) / 1000 + 1);
  busy = true; busySince = Date.now();
  let retrySoon = false, nextIn = null;
  try {
    const samples = lastSamples(+cfg.audioSeconds || 30);
    if (samples.length < SR * 20) { setStatus('Juntando audio del live…'); nextIn = 20; return; }
    if (rms(samples) < 0.004) { setStatus('Silencio en el live, esperando…'); retrySoon = true; return; }
    const t0 = performance.now();
    style = pickStyle();
    const out = await callGroq(samples);
    const latency = Math.round(performance.now() - t0);
    if (out.resumen) { memory.push({ t: Date.now(), text: out.resumen.slice(0, 200) }); memory = memory.slice(-8); }
    log(`👂 ${out.transcripcion ? '"' + out.transcripcion.slice(0, 140) + '"' : '(no se entendió el audio)'}`);
    if (!out.transcripcion) { setStatus(`No se entendió el audio, reintento en 1 min`); retrySoon = true; return; }
    if (!out.seguro) { setStatus(`Nada claro que comentar (${latency} ms)`); return; }
    if (!manual && latency > (+cfg.maxLatency || 20) * 1000) { log(`⏱️ Descartado por lento (${latency} ms)`); return; }
    const text = postProcess(out.comentario);
    if (!text) { log(`🚫 Descartado por filtros: "${String(out.comentario).slice(0, 80)}"`); return; }
    const rev = await reviewComment(text, out.transcripcion);
    if (rev.decision === 'no') { log(`🚫 Revisor: no — "${text}" (${rev.motivo})`); return; }
    if (rev.decision === 'editar') log(`✏️ Revisor corrigió: "${text}" → "${rev.text}" (${rev.motivo})`);
    const finalText = rev.text;
    if (!manual) {
      // varios bots en el mismo canal reaccionan al mismo audio: esperar un poco al azar y no repetir lo que otro ya dijo
      await new Promise((r) => setTimeout(r, 4000 + Math.random() * 14000));
      const dup = similarToChat(finalText, 2);
      if (dup) { log(`👥 Descartado: ${dup.user} ya dijo algo parecido ("${dup.text.slice(0, 60)}")`); return; }
    }
    setStatus(`Conectado a ${live.name}`);
    bg({ type: 'comment', text: finalText, original: text, review: rev.decision, motivo: rev.motivo, latency, transcripcion: out.transcripcion, manual });
  } catch (e) {
    setStatus(e.message);
  } finally {
    busy = false;
    // reintento corto solo si no se llamó a la API (audio cargando o silencio)
    if (!manual) schedule(nextIn ?? (retrySoon ? 60 : undefined));
  }
}
