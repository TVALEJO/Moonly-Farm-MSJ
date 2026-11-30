const $ = (id) => document.getElementById(id);
const get = async (k, d) => (await chrome.storage.local.get(k))[k] ?? d;
const fmtDT = (t) => new Date(t).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtT = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
let current = null;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function md(text) {
  const out = [];
  let inList = false;
  for (const raw of String(text || '').split('\n')) {
    const line = esc(raw).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const li = line.match(/^\s*[-*•]\s+(.*)/);
    if (li) { if (!inList) { out.push('<ul>'); inList = true; } out.push(`<li>${li[1]}</li>`); continue; }
    if (inList) { out.push('</ul>'); inList = false; }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) out.push(`<h${Math.min(4, h[1].length + 1)}>${h[2]}</h${Math.min(4, h[1].length + 1)}>`);
    else if (line.trim()) out.push(`<p>${line}</p>`);
  }
  if (inList) out.push('</ul>');
  return `<div class="md">${out.join('')}</div>`;
}

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

async function call(msg, label) {
  $('msg').textContent = label + '…';
  const r = await chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: e.message }));
  $('msg').textContent = r?.ok ? '✓ Listo' : `✗ ${r?.error || 'error'}`;
  setTimeout(() => { $('msg').textContent = ''; }, 4000);
  return r;
}

const personSlug = (n) => String(n || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'desconocido';
const hostsOf = (it) => (it.hosts?.length ? it.hosts : [it.name]);

async function loadPeople() {
  const people = await get('people', {});
  const idx = await get('sessIndex', []);
  for (const it of idx) for (const h of hostsOf(it)) {          // por si hay streams sin registrar en el índice
    const k = personSlug(h);
    if (!people[k]) people[k] = { name: h, channels: [it.slug], first: it.start, last: it.start };
  }
  for (const k of Object.keys(people)) people[k].n = idx.filter((it) => hostsOf(it).some((h) => personSlug(h) === k)).length;
  return people;
}

async function renderNav() {
  const people = await loadPeople();
  const list = Object.entries(people).sort((a, b) => (b[1].last || 0) - (a[1].last || 0));
  $('nav').innerHTML = '<div class="lbl">Personas</div>';
  for (const [slug, p] of list) {
    const b = document.createElement('button');
    b.className = slug === current ? 'on' : '';
    b.innerHTML = `<span class="av">${esc(p.name.slice(0, 1).toUpperCase())}</span><span>${esc(p.name)}<small>${p.n} stream(s) · ${esc((p.channels || []).map((c) => 'kick/' + c).join(', '))}</small></span>`;
    b.onclick = () => { current = slug; renderNav(); renderPerson(slug); };
    $('nav').appendChild(b);
  }
  if (!current && list.length) { current = list[0][0]; renderNav(); renderPerson(current); }
}

function splitStory(text) {
  const m = String(text || '').match(/##\s*Quién es\s*\n+([\s\S]*?)(?=\n##|$)/i);
  return m ? { story: m[1].trim(), rest: text.replace(m[0], '').trim() } : { story: '', rest: text || '' };
}

async function renderPerson(slug) {
  const people = await loadPeople();
  const p = people[slug] || { name: slug, channels: [] };
  const prof = await get('prof:' + slug, null);
  const idx = (await get('sessIndex', [])).filter((it) => hostsOf(it).some((h) => personSlug(h) === slug));
  const { story, rest } = splitStory(prof?.text);
  $('main').innerHTML = `
    <div class="who"><div class="av big">${esc(p.name.slice(0, 1).toUpperCase())}</div>
      <div><h2>${esc(p.name)}</h2><div class="mut">${idx.length} stream(s) · ${esc((p.channels || []).map((c) => 'kick.com/' + c).join(', '))}${prof?.updated ? ' · historia actualizada ' + fmtDT(prof.updated) : ''}</div></div></div>
    <div class="card story"><h3>Quién es</h3>${story ? md(story) : '<p class="mut">La historia se escribe sola al terminar cada live en el que aparece. También puedes pulsar «Actualizar historia».</p>'}</div>
    <div class="card"><h3>Pregúntale a la bitácora</h3>
      <div class="ask"><input id="q" placeholder="Ej: ¿qué sabes de ${esc(p.name)}?"><button class="b" id="askBtn">Preguntar</button></div>
      <div class="chips">
        <button>Dime todo lo que sabes de ${esc(p.name)}</button>
        <button>¿Qué pasó en su último stream?</button>
        <button>¿Quiénes son sus amigos o su familia?</button>
        <button>¿Qué le gusta?</button>
      </div>
      <div class="answer" id="answer"></div></div>
    ${rest ? `<div class="card">${md(rest)}</div>` : ''}
    <div class="btns"><button class="b g" id="rebuild">Actualizar historia</button><button class="b g" id="exportAll">Exportar (.md)</button></div>
    <h3 style="margin-top:22px">Streams</h3>
    <div id="list"></div>`;
  for (const it of idx) {
    const d = document.createElement('div');
    d.className = 'sess';
    const others = hostsOf(it).filter((h) => personSlug(h) !== slug);
    d.innerHTML = `<b>${fmtDT(it.start)}</b>${it.end ? '' : '<span class="tag">en curso</span>'}${others.length ? `<span class="tag" style="background:var(--s2);color:var(--mut)">con ${esc(others.join(', '))}</span>` : ''}<br><span class="mut">${esc(it.title || '')}</span>`;
    d.onclick = () => renderSession(it.key);
    $('list').appendChild(d);
  }
  const ask = async (q) => {
    if (!q.trim()) return;
    $('q').value = q;
    $('answer').innerHTML = '<p class="mut">Pensando…</p>';
    const r = await chrome.runtime.sendMessage({ type: 'journalAsk', slug, q }).catch((e) => ({ ok: false, error: e.message }));
    $('answer').innerHTML = r?.ok ? md(r.answer) : `<p class="mut">✗ ${esc(r?.error || 'error')}</p>`;
  };
  $('askBtn').onclick = () => ask($('q').value);
  $('q').onkeydown = (e) => { if (e.key === 'Enter') ask($('q').value); };
  document.querySelectorAll('.chips button').forEach((b) => (b.onclick = () => ask(b.textContent)));
  $('rebuild').onclick = async () => { await call({ type: 'journalProfile', slug }, 'Escribiendo la historia'); renderPerson(slug); };
  $('exportAll').onclick = async () => {
    let txt = `# ${p.name}\n\n${prof?.text || ''}\n\n---\n`;
    for (const it of idx) {
      const s = await get('sess:' + it.key, null);
      if (s) txt += `\n# Stream ${fmtDT(s.start)} — ${s.title}\n\n${s.summary || '(sin resumen)'}\n`;
    }
    download(`${slug}-bitacora.md`, txt);
  };
}

async function renderSession(key) {
  const s = await get('sess:' + key, null);
  if (!s) return;
  $('main').innerHTML = `
    <button class="b g" id="back">← Volver</button>
    <h2 style="margin-top:12px">${esc(s.title || 'Stream')}</h2>
    <div class="mut">kick.com/${esc(s.slug)} · ${fmtDT(s.start)}${s.end ? ' – ' + fmtT(s.end) : ' (en curso o sin cerrar)'} · ${esc(s.category || '')} · ${s.transcripts.length} min transcritos${s.hosts?.length ? ' · transmitieron: ' + esc([...new Set(s.hosts.map((h) => h.name))].join(', ')) : ''}</div>
    <div class="btns">
      <button class="b" id="sum">Generar resumen ahora</button>
      <button class="b g" id="exp">Exportar (.md)</button>
      <button class="b g" id="del">Borrar</button>
    </div>
    <div class="card"><h3>Resumen</h3>${s.summary ? md(s.summary) : '<p class="mut">Se genera al terminar el live, o pulsa “Generar resumen ahora”.</p>'}</div>
    <div class="card"><h3>Cada 10 minutos</h3>${s.blocks.length ? s.blocks.map((b) => `<h4>${fmtT(b.from)}–${fmtT(b.to)}${b.host && s.hosts?.length > 1 ? ' · ' + esc(b.host) : ''}</h4>${md(b.text)}`).join('') : '<p class="mut">Aún no hay bloques.</p>'}</div>
    <div class="card"><details><summary>Transcripción completa</summary><div class="tx">${s.transcripts.map((x) => `[${fmtT(x.t)}] ${esc(x.text)}`).join('\n')}</div></details></div>`;
  $('back').onclick = () => (current ? renderPerson(current) : renderNav());
  $('sum').onclick = async () => { await call({ type: 'journalSummary', key }, 'Generando resumen'); renderSession(key); };
  $('exp').onclick = () => download(`${s.slug}-${new Date(s.start).toISOString().slice(0, 10)}.md`,
    `# ${s.name} — ${s.title}\n${fmtDT(s.start)}\n\n${s.summary || ''}\n\n## Cada 10 minutos\n${s.blocks.map((b) => `### ${fmtT(b.from)}–${fmtT(b.to)}\n${b.text}`).join('\n\n')}\n\n## Transcripción\n${s.transcripts.map((x) => `[${fmtT(x.t)}] ${x.text}`).join('\n')}\n`);
  $('del').onclick = async () => {
    if (!confirm('¿Borrar este stream de la bitácora? No se puede deshacer.')) return;
    await call({ type: 'journalDelete', key }, 'Borrando');
    renderNav(); if (current) renderPerson(current);
  };
}

renderNav();
