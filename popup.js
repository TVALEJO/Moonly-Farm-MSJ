const DEFAULTS = {
  channels: [], enabled: true, mode: 'auto', groqKey: '', groqModel: 'openai/gpt-oss-120b',
  minInterval: 180, maxInterval: 180, audioSeconds: 30, maxLatency: 12,
  persona: 'Eres un fan habitual del canal, gracioso y con buena onda.',
  record: true, language: 'español latinoamericano neutro (modismos latinos como jaja, wey, qué onda, no manches, chido, bro; NUNCA vosotros, tío, mola, vale)', banned: ''
};
const FIELDS = ['groqKey', 'groqModel', 'mode', 'minInterval', 'maxInterval', 'persona', 'language', 'audioSeconds', 'maxLatency', 'banned'];
const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});
let cfg = {}, state = {}, history = [], filter = 'sent';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pretty = (t) => esc(t).replace(/\[emote:\d+:([^\]]+)\]/g, '<span class="emote">:$1:</span>');
const hhmm = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const isToday = (t) => new Date(t).toDateString() === new Date().toDateString();
const dayLabel = (t) => {
  const d = new Date(t), y = new Date(Date.now() - 864e5);
  if (isToday(t)) return 'Hoy';
  if (d.toDateString() === y.toDateString()) return 'Ayer';
  return d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'short' });
};

async function save(patch) {
  cfg = { ...cfg, ...patch };
  await chrome.storage.local.set(patch);
  send({ type: 'settingsChanged' });
}

// ---------- Pestañas ----------
function showTab(v) {
  const btns = [...document.querySelectorAll('#tabs button')];
  const i = Math.max(0, btns.findIndex((b) => b.dataset.v === v));
  btns.forEach((b, k) => b.classList.toggle('on', k === i));
  $('pill').style.transform = `translateX(${i * 100}%)`;
  document.querySelectorAll('.view').forEach((s) => s.classList.toggle('on', s.id === 'v-' + btns[i].dataset.v));
  try { localStorage.setItem('tab', btns[i].dataset.v); } catch (_) {}
  if (btns[i].dataset.v === 'msgs') renderList();
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => showTab(b.dataset.v)));

// ---------- Inicio ----------
function renderHome() {
  const live = state.live;
  const on = cfg.enabled !== false;
  $('liveName').textContent = live ? live.name : (cfg.channels[0] || 'Sin streamer');
  $('avatar').textContent = (live?.name || cfg.channels[0] || '?').slice(0, 1).toUpperCase();
  const chip = $('liveChip');
  chip.className = 'chip' + (live && on ? ' live' : '');
  chip.textContent = !on ? 'Pausado' : live ? 'En vivo' : 'Esperando live';
  $('status').textContent = state.status || '—';
  const other = live?.host && live.host.toLowerCase() !== String(live.name).toLowerCase();
  $('host').hidden = !other;
  if (other) $('host').textContent = `🎙️ Transmite ${live.host}`;

  const todayN = history.filter((h) => isToday(h.t)).length;
  $('stToday').textContent = todayN;
  $('todayBadge').hidden = !todayN;
  $('todayBadge').textContent = todayN;

  const p = $('pending');
  if (state.pending) { if (!p.classList.contains('on')) $('pendingText').value = state.pending.text; p.classList.add('on'); }
  else p.classList.remove('on');

  const box = $('channels');
  box.innerHTML = '';
  cfg.channels.forEach((c) => {
    const el = document.createElement('span');
    el.className = 'ch' + (live?.slug === c ? ' live' : '');
    el.textContent = c;
    const x = document.createElement('button');
    x.textContent = '×';
    x.title = 'Quitar';
    x.onclick = () => { save({ channels: cfg.channels.filter((k) => k !== c) }); renderHome(); };
    el.appendChild(x);
    box.appendChild(el);
  });
  if (!cfg.channels.length) box.innerHTML = '<span style="color:var(--dim);font-size:12px">Agrega un canal: el bot se conecta solo cuando prende live.</span>';
}

function tickCountdown() {
  const el = $('stNext');
  if (cfg.enabled === false || !state.live || !state.nextAt) { el.textContent = '—'; return; }
  const s = Math.max(0, Math.round((state.nextAt - Date.now()) / 1000));
  el.textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'pensando…';
  $('test').disabled = s > 0;
  $('test').title = s > 0 ? 'Mínimo 3 min entre mensajes' : '';
}

function renderUsage(u) {
  const n = u?.date === new Date().toDateString() ? u.count : 0;
  $('stApi').textContent = n;
  $('usage').textContent = `Llamadas a la API hoy: ${n}`;
}

// ---------- Mensajes ----------
function badItems() {
  return (state.log || [])
    .filter((l) => /^(🚫|🔁|⏱️|⏳|⌛)/.test(l.text))
    .map((l) => {
      const m = l.text.match(/"([^"]+)"/);
      const why = l.text.match(/\(([^)]+)\)\s*$/);
      const kind = l.text.startsWith('🔁') ? 'Muy parecido a uno reciente' : l.text.startsWith('⏱️') ? 'Tardó demasiado' : l.text.startsWith('⏳') ? 'Aún no pasaban 3 min' : 'Rechazado por el revisor';
      return { t: l.t, text: m ? m[1] : l.text.replace(/^\S+\s/, ''), why: why ? `${kind} · ${why[1]}` : kind };
    });
}

function renderList() {
  const list = $('list');
  const items = filter === 'sent' ? history : badItems();
  if (!items.length) {
    list.innerHTML = `<div class="empty"><div>${filter === 'sent' ? '💬' : '🧹'}</div>${filter === 'sent' ? 'Aún no se ha enviado ningún mensaje.' : 'Nada descartado en esta sesión.'}</div>`;
    return;
  }
  let html = '', lastDay = '';
  items.slice(0, 150).forEach((h, i) => {
    const d = dayLabel(h.t);
    if (d !== lastDay) { html += `<div class="day">${esc(d)}</div>`; lastDay = d; }
    const delay = `animation-delay:${Math.min(i, 10) * 20}ms`;
    if (filter === 'sent') {
      const more = [
        h.channel ? `<b>Canal</b>${esc(h.channel)}` : '',
        h.heard ? `<b>Lo que escuchó</b>“${esc(h.heard.slice(0, 260))}”` : '',
        h.original ? `<b>Propuesta original</b>${pretty(h.original)}` : ''
      ].join('');
      html += `<div class="msg" style="${delay}"><div class="top"><div class="txt">${pretty(h.text)}</div><time>${hhmm(h.t)}</time></div>${more ? `<div class="more">${more}</div>` : ''}</div>`;
    } else {
      html += `<div class="msg bad" style="${delay}"><div class="top"><div class="txt">${pretty(h.text)}</div><time>${hhmm(h.t)}</time></div><div class="why">${esc(h.why)}</div></div>`;
    }
  });
  list.innerHTML = html;
  list.querySelectorAll('.msg:not(.bad)').forEach((m) => (m.onclick = () => m.classList.toggle('open')));
}
document.querySelectorAll('.seg button').forEach((b) => (b.onclick = () => {
  filter = b.dataset.f;
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
  renderList();
}));

// ---------- Ajustes ----------
// ---------- Bienvenida (key de Groq) ----------
async function testKey(key) {
  try {
    const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${key}` } });
    if (r.ok) return '';
    return r.status === 401 ? 'Esa key no es válida. Revisa que la copiaste completa.' : `Groq respondió ${r.status}. Intenta de nuevo.`;
  } catch (_) { return 'Sin conexión con Groq. Revisa tu internet.'; }
}
function onboarding(on) {
  document.body.classList.toggle('onboarding', on);
  $('v-welcome').classList.toggle('on', on);
  if (!on) $('v-welcome').classList.remove('on');
}

// ---------- Inicio de la app ----------
(async () => {
  const all = await chrome.storage.local.get(null);
  cfg = { ...DEFAULTS, ...all };
  history = all.sentHistory || [];
  state = (await chrome.storage.session.get('state')).state || {};

  $('enabled').checked = cfg.enabled !== false;
  $('record').checked = cfg.record !== false;
  FIELDS.forEach((f) => { $(f).value = cfg[f]; });
  renderHome();
  renderUsage(all.usage);
  let tab = 'home';
  try { tab = localStorage.getItem('tab') || 'home'; } catch (_) {}
  showTab(tab);
  onboarding(!cfg.groqKey);
  tickCountdown();
  setInterval(tickCountdown, 1000);

  $('welcomeSave').onclick = async () => {
    const key = $('welcomeKey').value.trim();
    const m = $('welcomeMsg');
    if (!/^gsk_\w{20,}/.test(key)) { m.className = 'msgline err'; m.textContent = 'La key debe empezar con gsk_'; return; }
    m.className = 'msgline'; m.textContent = 'Probando…';
    const err = await testKey(key);
    if (err) { m.className = 'msgline err'; m.textContent = err; return; }
    await save({ groqKey: key });
    $('groqKey').value = key;
    m.className = 'msgline ok'; m.textContent = '¡Listo! Ahora agrega tu streamer.';
    setTimeout(() => { onboarding(false); showTab('home'); $('newChannel').focus(); }, 700);
  };
  $('enabled').onchange = (e) => { save({ enabled: e.target.checked }); renderHome(); };
  $('record').onchange = (e) => save({ record: e.target.checked });
  FIELDS.forEach((f) => {
    $(f).addEventListener('change', (e) => {
      let v = e.target.type === 'number' ? Number(e.target.value) : e.target.value.trim();
      if ((f === 'minInterval' || f === 'maxInterval') && v < 180) { v = 180; e.target.value = 180; }
      save({ [f]: v });
    });
  });

  const add = () => {
    const slug = $('newChannel').value.trim().toLowerCase().replace(/^.*kick\.com\//, '').replace(/[^a-z0-9_-]/g, '');
    if (!slug || cfg.channels.includes(slug)) return;
    save({ channels: [...cfg.channels, slug] });
    $('newChannel').value = '';
    renderHome();
  };
  $('add').onclick = add;
  $('newChannel').onkeydown = (e) => { if (e.key === 'Enter') add(); };
  $('test').onclick = () => send({ type: 'testComment' });
  $('notes').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('notes.html') });
  $('approve').onclick = () => { send({ type: 'approve', text: $('pendingText').value.trim() }); $('pending').classList.remove('on'); };
  $('discard').onclick = () => { send({ type: 'discard' }); $('pending').classList.remove('on'); };

  chrome.storage.session.onChanged.addListener((ch) => {
    if (!ch.state) return;
    state = ch.state.newValue || {};
    renderHome(); tickCountdown();
    if ($('v-msgs').classList.contains('on') && filter === 'bad') renderList();
  });
  chrome.storage.local.onChanged.addListener((ch) => {
    if (ch.usage) renderUsage(ch.usage.newValue);
    if (ch.sentHistory) { history = ch.sentHistory.newValue || []; renderHome(); if ($('v-msgs').classList.contains('on') && filter === 'sent') renderList(); }
    if (ch.mode) $('mode').value = ch.mode.newValue;
    if (ch.enabled) { cfg.enabled = ch.enabled.newValue; $('enabled').checked = cfg.enabled !== false; renderHome(); }
  });
})();
