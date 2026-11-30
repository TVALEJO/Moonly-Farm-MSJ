// Bitácora: transcripciones, resúmenes cada 10 min, resumen de cada stream y la "historia" de cada persona que transmite.
// Todo vive en chrome.storage.local (en tu PC).
// Claves: sessIndex, sess:<key>, prof:<persona>, people (índice de personas), hosts:<canal> (quiénes transmiten en ese canal)
let jQueue = Promise.resolve();
const jq = (fn) => (jQueue = jQueue.then(fn).catch((e) => { console.warn('bitácora', e); return { ok: false, error: e.message }; }));
const jGet = async (k, d) => (await chrome.storage.local.get(k))[k] ?? d;
const jSet = (k, v) => chrome.storage.local.set({ [k]: v });
const BLOCK_MS = 10 * 60000;
const personSlug = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'desconocido';

async function bumpUsage() {
  const today = new Date().toDateString();
  const u = await jGet('usage', null);
  const n = u?.date === today ? u : { date: today, count: 0 };
  n.count++;
  await jSet('usage', n);
}

async function llmText(system, user) {
  const cfg = await getSettings();
  const models = ['openai/gpt-oss-120b', 'meta-llama/llama-4-scout-17b-16e-instruct', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];
  let last = '';
  for (const m of models) {
    bumpUsage();
    const body = { model: m, temperature: 0.3, max_completion_tokens: 3500, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
    if (m.includes('gpt-oss')) body.reasoning_effort = 'low';
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.groqKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (r.ok) {
      const t = ((await r.json()).choices?.[0]?.message?.content || '').trim();
      if (t) return t;
      continue;
    }
    last = `${r.status} ${(await r.text()).slice(0, 120)}`;
    if (![400, 404, 413, 429, 500, 503].includes(r.status)) break;
  }
  throw new Error('Groq: ' + last);
}

const RULES = 'Usa SOLO información que aparezca en el material. No inventes ni supongas. Si algo no está claro, no lo pongas. Escribe en español, en Markdown.';
const fmtTime = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const fmtDate = (t) => new Date(t).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric' });

// quién transmitía en un momento dado
const hostAt = (s, t) => {
  let h = s.hosts?.[0]?.name || s.name;
  for (const x of s.hosts || []) if (x.t <= t) h = x.name;
  return h;
};
const sessionHosts = (s) => [...new Set([...(s.hosts || []).map((x) => x.name), ...(s.hosts?.length ? [] : [s.name])])];

async function touchPerson(name, channel, t = Date.now()) {
  const people = await jGet('people', {});
  const k = personSlug(name);
  const p = people[k] || { name, channels: [], first: t, last: t };
  p.name = name;
  if (!p.channels.includes(channel)) p.channels.push(channel);
  p.last = Math.max(p.last || 0, t);
  people[k] = p;
  await jSet('people', people);
  const hk = 'hosts:' + channel;
  const hosts = await jGet(hk, []);
  if (!hosts.some((h) => h.toLowerCase() === name.toLowerCase())) { hosts.push(name); await jSet(hk, hosts.slice(-20)); }
}

function journalStart(live) {
  return jq(async () => {
    const key = `${live.slug}-${Date.now()}`;
    const sess = {
      key, slug: live.slug, name: live.name, title: live.title, category: live.category,
      start: Date.now(), end: null, transcripts: [], blocks: [], summary: '', lastBlockAt: Date.now(), retryAt: 0,
      hosts: live.host ? [{ t: Date.now(), name: live.host }] : []
    };
    await jSet('sess:' + key, sess);
    const idx = await jGet('sessIndex', []);
    idx.unshift({ key, slug: live.slug, name: live.name, title: live.title, start: sess.start, end: null, hosts: live.host ? [live.host] : [] });
    await jSet('sessIndex', idx);
    return key;
  });
}

// cambia quien transmite en esta sesión
function journalHost(key, name, channel) {
  return jq(async () => {
    await touchPerson(name, channel);
    if (!key) return;
    const s = await jGet('sess:' + key, null);
    if (!s) return;
    s.hosts = s.hosts || [];
    if (!s.hosts.length) {
      // primera detección: quien transmite es el mismo desde que empezó el live
      s.hosts.push({ t: s.start, name });
      s.transcripts.forEach((x) => { x.h = name; });
      s.blocks.forEach((x) => { x.host = name; });
    } else if (s.hosts.at(-1)?.name !== name) s.hosts.push({ t: Date.now(), name });
    await jSet('sess:' + key, s);
    const idx = await jGet('sessIndex', []);
    const it = idx.find((x) => x.key === key);
    if (it) { it.hosts = sessionHosts(s); await jSet('sessIndex', idx); }
  });
}

function journalTranscript(key, t, text) {
  return jq(async () => {
    const s = await jGet('sess:' + key, null);
    if (!s) return;
    s.transcripts.push({ t, text, h: hostAt(s, t) });
    await jSet('sess:' + key, s);
  });
}

async function summarizeBlock(s, force) {
  const pending = s.transcripts.filter((x) => x.t > s.lastBlockAt);
  if (!pending.length) return false;
  if (!force && (pending.length < 3 || Date.now() - s.lastBlockAt < BLOCK_MS)) return false;
  if (!force && Date.now() < s.retryAt) return false;
  const hostsHere = [...new Set(pending.map((x) => x.h || s.name))];
  const text = pending.map((x) => `[${fmtTime(x.t)}${hostsHere.length > 1 ? ' · ' + (x.h || s.name) : ''}] ${x.text}`).join('\n').slice(-20000);
  try {
    const out = await llmText(
      `Resumes fragmentos de un stream en vivo de Kick. Transmite: ${hostsHere.join(', ')} (canal ${s.name}, ${s.category || 'sin categoría'}). ${RULES} Sé conciso.`,
      `Transcripción (${fmtTime(pending[0].t)}–${fmtTime(pending.at(-1).t)}):\n${text}\n\nDevuelve:\n- 3 a 6 viñetas con lo más importante (temas, anuncios, momentos, opiniones).\n- "Sobre ${hostsHere.join(' / ')}:" cosas que contó de sí mismo/a (edad, de dónde es, estudios, trabajo, familia, gustos, planes…), solo si las dijo.\n- "Personas:" nombre — qué hizo o dijo (solo si aparecen o se mencionan).`
    );
    const count = {};
    pending.forEach((x) => { const h = x.h || s.name; count[h] = (count[h] || 0) + 1; });
    const host = Object.entries(count).sort((a, b) => b[1] - a[1])[0][0];
    s.blocks.push({ from: pending[0].t, to: pending.at(-1).t, text: out, host });
    s.lastBlockAt = pending.at(-1).t;
    return true;
  } catch (e) {
    s.retryAt = Date.now() + 2 * 60000;
    return false;
  }
}

function journalTick(key) {
  return jq(async () => {
    const s = await jGet('sess:' + key, null);
    if (!s) return;
    if (await summarizeBlock(s, false)) await jSet('sess:' + key, s);
    else if (s.retryAt) await jSet('sess:' + key, s);
  });
}

// material de una sesión sobre una persona concreta
function materialFor(s, person) {
  const mine = (h) => personSlug(h || s.name) === personSlug(person);
  const blocks = s.blocks.filter((b) => mine(b.host));
  if (blocks.length) return blocks.map((b) => `### ${fmtTime(b.from)}–${fmtTime(b.to)}\n${b.text}`).join('\n\n');
  return s.transcripts.filter((x) => mine(x.h)).map((x) => `[${fmtTime(x.t)}] ${x.text}`).join('\n').slice(-15000);
}

// Resumen del stream (y al terminar: historia de cada persona que transmitió)
function journalFinalize(key, ended) {
  return jq(async () => {
    const s = await jGet('sess:' + key, null);
    if (!s) return { ok: false, error: 'sesión no encontrada' };
    await summarizeBlock(s, true);
    const hosts = sessionHosts(s);
    const material = s.blocks.length
      ? s.blocks.map((b) => `### ${fmtTime(b.from)}–${fmtTime(b.to)}${hosts.length > 1 ? ' (transmite ' + (b.host || s.name) + ')' : ''}\n${b.text}`).join('\n\n')
      : s.transcripts.map((x) => `[${fmtTime(x.t)}] ${x.text}`).join('\n');
    if (!material.trim()) return { ok: false, error: 'todavía no hay transcripciones' };
    const turns = (s.hosts || []).map((h) => `${fmtTime(h.t)} ${h.name}`).join(' → ');
    s.summary = await llmText(
      `Escribes el resumen de un stream en vivo de Kick del canal "${s.name}". ${RULES}`,
      `Stream del ${fmtDate(s.start)} — título: "${s.title}" — categoría: ${s.category || '-'}\nQuién transmitió: ${hosts.join(', ')}${turns ? ` (turnos: ${turns})` : ''}\n\nMaterial:\n${material.slice(-30000)}\n\nDevuelve con estas secciones:\n## Resumen (3-5 líneas)\n## Momentos clave (viñetas con hora)\n## Personas (quién apareció o se mencionó y qué hizo/dijo)\n## Lo que contaron de sí mismos\n## Temas (lista corta)`
    );
    if (ended) s.end = Date.now();
    await jSet('sess:' + key, s);
    const idx = await jGet('sessIndex', []);
    const it = idx.find((x) => x.key === key);
    if (it) { it.end = s.end; it.hasSummary = true; it.hosts = hosts; await jSet('sessIndex', idx); }
    if (ended) for (const h of hosts) {
      await touchPerson(h, s.slug, s.start);
      const m = materialFor(s, h);
      if (m.trim()) await updateProfile(h, s.slug, [{ date: s.start, title: s.title, text: m }]);
    }
    return { ok: true };
  });
}

const PROFILE_FORMAT = `Devuelve el perfil actualizado (fusiona, no dupliques, máximo ~1200 palabras) con EXACTAMENTE estas secciones:
## Quién es
Un párrafo narrativo de 4 a 8 líneas, como si un amigo que ha visto todos sus streams te contara quién es. Ejemplo de estilo: "Andrés es un chico de unos 23 años de Medellín que estudia ingeniería de sistemas. Le encanta el GTA y el fútbol, es hincha de Nacional y vive con su mamá y su perro Toby. En sus streams es relajado y bromista, y siempre saluda a su comunidad por nombre…". Solo con datos del material: si no se sabe la edad, de dónde es, etc., simplemente no lo digas.
## Lo que ha contado de sí mismo/a
Viñetas con fecha (datos personales, historias, planes, problemas, logros).
## Gustos, opiniones y manías
## Personas en su vida
Nombre — relación — lo importante.
## Cómo son sus streams
Juegos, horarios, dinámicas, sorteos, frases típicas, con quién juega.
## Historial
Fecha — una línea con lo más importante de cada stream.`;

async function updateProfile(name, channel, items) {
  const k = personSlug(name);
  const prof = await jGet('prof:' + k, { slug: k, name, text: '', updated: 0, sessions: 0, channels: [] });
  const add = items.map((x) => `### Stream del ${fmtDate(x.date)} — ${x.title || ''}\n${x.text}`).join('\n\n');
  if (!add.trim()) return;
  prof.text = await llmText(
    `Mantienes la "historia" de una persona que transmite en Kick: un perfil acumulado a partir de sus streams. ${RULES}`,
    `Persona: ${name} (transmite en el canal kick.com/${channel})\n\nPerfil actual:\n${prof.text || '(vacío)'}\n\nNuevo material:\n${add.slice(-30000)}\n\n${PROFILE_FORMAT}`
  );
  prof.name = name;
  prof.updated = Date.now();
  prof.sessions = (prof.sessions || 0) + items.length;
  prof.channels = [...new Set([...(prof.channels || []), channel].filter(Boolean))];
  await jSet('prof:' + k, prof);
}

// Rehacer la historia de una persona desde todos los streams guardados
function journalRebuildProfile(slug) {
  return jq(async () => {
    const people = await jGet('people', {});
    const person = people[slug]?.name || slug;
    const idx = (await jGet('sessIndex', [])).filter((x) => (x.hosts?.length ? x.hosts : [x.name]).some((h) => personSlug(h) === slug));
    const items = [];
    for (const it of [...idx].reverse()) {
      const s = await jGet('sess:' + it.key, null);
      if (!s) continue;
      const m = materialFor(s, person);
      if (m.trim()) items.push({ date: s.start, title: s.title, text: m.slice(-8000) });
    }
    if (!items.length) return { ok: false, error: 'todavía no hay material de esta persona' };
    const old = await jGet('prof:' + slug, null);
    await jSet('prof:' + slug, { slug, name: person, text: '', updated: 0, sessions: 0, channels: old?.channels || [] });
    // por partes para no pasar el límite de la IA
    for (let i = 0; i < items.length; i += 4) await updateProfile(person, idx[0]?.slug || '', items.slice(i, i + 4));
    return { ok: true };
  });
}

// Preguntar a la bitácora sobre una persona ("¿qué sabes de X?")
function journalAsk(slug, question) {
  return jq(async () => {
    const people = await jGet('people', {});
    const prof = await jGet('prof:' + slug, null);
    const name = people[slug]?.name || prof?.name || slug;
    const idx = (await jGet('sessIndex', [])).filter((x) => (x.hosts?.length ? x.hosts : [x.name]).some((h) => personSlug(h) === slug)).slice(0, 6);
    let extra = '';
    for (const it of idx) {
      const s = await jGet('sess:' + it.key, null);
      if (s) extra += `\n### Stream del ${fmtDate(s.start)} — ${s.title}\n${(s.summary || materialFor(s, name)).slice(0, 4000)}\n`;
    }
    if (!prof?.text && !extra.trim()) return { ok: false, error: 'todavía no hay datos de esta persona' };
    const answer = await llmText(
      `Respondes preguntas sobre ${name}, una persona que transmite en Kick, usando SOLO lo que se sabe de sus streams. Habla natural, como un amigo que lo conoce bien. Si la respuesta no está en el material, dilo con honestidad. Español, conciso.`,
      `Perfil:\n${prof?.text || '(aún no hay perfil)'}\n\nStreams recientes:\n${extra.slice(-20000)}\n\nPregunta: ${question}`
    );
    return { ok: true, answer };
  });
}

// Lo esencial de una persona para que el bot comente con contexto
async function personBrief(name) {
  const prof = await jGet('prof:' + personSlug(name), null);
  const m = String(prof?.text || '').match(/##\s*Quién es\s*\n+([\s\S]*?)(\n##|$)/i);
  return (m ? m[1] : '').replace(/\s+/g, ' ').trim().slice(0, 450);
}

function journalDelete(key) {
  return jq(async () => {
    await chrome.storage.local.remove('sess:' + key);
    await jSet('sessIndex', (await jGet('sessIndex', [])).filter((x) => x.key !== key));
    return { ok: true };
  });
}

// Migración: streams viejos (sin turnos registrados) = el dueño del canal
function journalMigrate() {
  return jq(async () => {
    if (await jGet('peopleMigrated', false)) return;
    const idx = await jGet('sessIndex', []);
    for (const it of idx) await touchPerson(it.name, it.slug, it.start);
    for (const it of idx) {
      const old = await jGet('prof:' + it.slug, null);
      const k = personSlug(it.name);
      if (old && k !== it.slug && !(await jGet('prof:' + k, null))) await jSet('prof:' + k, { ...old, slug: k });
    }
    await jSet('peopleMigrated', true);
  });
}
