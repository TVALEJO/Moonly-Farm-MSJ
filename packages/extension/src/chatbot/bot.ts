// @ts-nocheck
import { DEFAULT_MIN_VIEWERS, INITIAL_VIEWER_GATE, nextViewerGate } from "./viewerGate";
import { kickSlugVariants } from "./kickSlug";
// Moonly Stream · Chat IA — bot que escucha el live de Kick y comenta con contexto (Groq).
// Portado de Kick AI Chat. Usa su propio espacio de datos (prefijo "kac.") y de mensajes (ns: "kac").
const P = "kac.";
const wrapArea = (area) => ({
  async get(k) {
    if (k == null) {
      const o = await area.get(null);
      return Object.fromEntries(
        Object.entries(o)
          .filter(([x]) => x.startsWith(P))
          .map(([x, v]) => [x.slice(P.length), v]),
      );
    }
    const ks = typeof k === "string" ? [k] : Array.isArray(k) ? k : Object.keys(k);
    const o = await area.get(ks.map((x) => P + x));
    return Object.fromEntries(ks.filter((x) => P + x in o).map((x) => [x, o[P + x]]));
  },
  set: (o) => area.set(Object.fromEntries(Object.entries(o).map(([x, v]) => [P + x, v]))),
  remove: (k) => area.remove((Array.isArray(k) ? k : [k]).map((x) => P + x)),
});
// Ninguna petición del bot puede colgarse para siempre
const kfetch = (u, o = {}) => fetch(u, { signal: AbortSignal.timeout(45000), ...o });

export interface ChatBotHost {
  ensureDocument(): Promise<void>;
}

export function installChatBot(host: ChatBotHost): void {
  const kstore = wrapArea(chrome.storage.local);
  const ksession = wrapArea(chrome.storage.session);
  // Bitácora: transcripciones, resúmenes cada 10 min, resumen de cada stream y la "historia" de cada persona que transmite.
  // Todo vive en kstore (en tu PC).
  // Claves: sessIndex, sess:<key>, prof:<persona>, people (índice de personas), hosts:<canal> (quiénes transmiten en ese canal)
  let jQueue = Promise.resolve();
  const jq = (fn) =>
    (jQueue = jQueue.then(fn).catch((e) => {
      console.warn("bitácora", e);
      return { ok: false, error: e.message };
    }));
  const jGet = async (k, d) => (await kstore.get(k))[k] ?? d;
  const jSet = (k, v) => kstore.set({ [k]: v });
  const BLOCK_MS = 10 * 60000;
  const personSlug = (n) =>
    String(n || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "desconocido";

  async function bumpUsage() {
    const today = new Date().toDateString();
    const u = await jGet("usage", null);
    const n = u?.date === today ? u : { date: today, count: 0 };
    n.count++;
    await jSet("usage", n);
  }

  async function llmText(system, user) {
    const cfg = await getSettings();
    const models = [
      "openai/gpt-oss-120b",
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "openai/gpt-oss-20b",
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
    ];
    // varias keys separadas por coma: si una se queda sin cuota, prueba la siguiente
    const keys = String(cfg.groqKey || "")
      .split(/[\s,;]+/)
      .filter((k) => /^gsk_/.test(k));
    let last = "";
    outer: for (const m of models) {
      for (const key of keys) {
        bumpUsage();
        const body = {
          model: m,
          temperature: 0.3,
          max_completion_tokens: 3500,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        };
        if (m.includes("gpt-oss")) body.reasoning_effort = "low";
        const r = await kfetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (r.ok) {
          const t = ((await r.json()).choices?.[0]?.message?.content || "").trim();
          if (t) return t;
          continue outer;
        }
        last = `${r.status} ${(await r.text()).slice(0, 120)}`;
        if (r.status === 429 || r.status === 401) continue; // otra key puede tener cuota
        if (![400, 404, 413, 500, 503].includes(r.status)) break outer;
        continue outer;
      }
    }
    throw new Error("Groq: " + last);
  }

  const RULES =
    "Usa SOLO información que aparezca en el material. No inventes ni supongas. Si algo no está claro, no lo pongas. Escribe en español, en Markdown.";
  const fmtTime = (t) =>
    new Date(t).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  const fmtDate = (t) =>
    new Date(t).toLocaleDateString("es", { day: "2-digit", month: "short", year: "numeric" });

  // quién transmitía en un momento dado
  const hostAt = (s, t) => {
    let h = s.hosts?.[0]?.name || s.name;
    for (const x of s.hosts || []) if (x.t <= t) h = x.name;
    return h;
  };
  const sessionHosts = (s) => [
    ...new Set([...(s.hosts || []).map((x) => x.name), ...(s.hosts?.length ? [] : [s.name])]),
  ];

  async function touchPerson(name, channel, t = Date.now()) {
    const people = await jGet("people", {});
    const k = personSlug(name);
    const p = people[k] || { name, channels: [], first: t, last: t };
    p.name = name;
    if (!p.channels.includes(channel)) p.channels.push(channel);
    p.last = Math.max(p.last || 0, t);
    people[k] = p;
    await jSet("people", people);
    const hk = "hosts:" + channel;
    const hosts = await jGet(hk, []);
    if (!hosts.some((h) => h.toLowerCase() === name.toLowerCase())) {
      hosts.push(name);
      await jSet(hk, hosts.slice(-20));
    }
  }

  function journalStart(live) {
    return jq(async () => {
      const key = `${live.slug}-${Date.now()}`;
      const sess = {
        key,
        slug: live.slug,
        name: live.name,
        title: live.title,
        category: live.category,
        start: Date.now(),
        end: null,
        transcripts: [],
        blocks: [],
        summary: "",
        lastBlockAt: Date.now(),
        retryAt: 0,
        hosts: live.host ? [{ t: Date.now(), name: live.host }] : [],
      };
      await jSet("sess:" + key, sess);
      const idx = await jGet("sessIndex", []);
      idx.unshift({
        key,
        slug: live.slug,
        name: live.name,
        title: live.title,
        start: sess.start,
        end: null,
        hosts: live.host ? [live.host] : [],
      });
      await jSet("sessIndex", idx);
      return key;
    });
  }

  // cambia quien transmite en esta sesión
  function journalHost(key, name, channel) {
    return jq(async () => {
      await touchPerson(name, channel);
      if (!key) return;
      const s = await jGet("sess:" + key, null);
      if (!s) return;
      s.hosts = s.hosts || [];
      if (!s.hosts.length) {
        // primera detección: quien transmite es el mismo desde que empezó el live
        s.hosts.push({ t: s.start, name });
        s.transcripts.forEach((x) => {
          x.h = name;
        });
        s.blocks.forEach((x) => {
          x.host = name;
        });
      } else if (s.hosts.at(-1)?.name !== name) s.hosts.push({ t: Date.now(), name });
      await jSet("sess:" + key, s);
      const idx = await jGet("sessIndex", []);
      const it = idx.find((x) => x.key === key);
      if (it) {
        it.hosts = sessionHosts(s);
        await jSet("sessIndex", idx);
      }
    });
  }

  function journalTranscript(key, t, text) {
    return jq(async () => {
      const s = await jGet("sess:" + key, null);
      if (!s) return;
      s.transcripts.push({ t, text, h: hostAt(s, t) });
      await jSet("sess:" + key, s);
    });
  }

  async function summarizeBlock(s, force) {
    const pending = s.transcripts.filter((x) => x.t > s.lastBlockAt);
    if (!pending.length) return false;
    if (!force && (pending.length < 3 || Date.now() - s.lastBlockAt < BLOCK_MS)) return false;
    if (!force && Date.now() < s.retryAt) return false;
    const hostsHere = [...new Set(pending.map((x) => x.h || s.name))];
    const text = pending
      .map(
        (x) => `[${fmtTime(x.t)}${hostsHere.length > 1 ? " · " + (x.h || s.name) : ""}] ${x.text}`,
      )
      .join("\n")
      .slice(-20000);
    try {
      const out = await llmText(
        `Resumes fragmentos de un stream en vivo de Kick. Transmite: ${hostsHere.join(", ")} (canal ${s.name}, ${s.category || "sin categoría"}). ${RULES} Sé conciso.`,
        `Transcripción (${fmtTime(pending[0].t)}–${fmtTime(pending.at(-1).t)}):\n${text}\n\nDevuelve:\n- 3 a 6 viñetas con lo más importante (temas, anuncios, momentos, opiniones).\n- "Sobre ${hostsHere.join(" / ")}:" cosas que contó de sí mismo/a (edad, de dónde es, estudios, trabajo, familia, gustos, planes…), solo si las dijo.\n- "Personas:" nombre — qué hizo o dijo (solo si aparecen o se mencionan).`,
      );
      const count = {};
      pending.forEach((x) => {
        const h = x.h || s.name;
        count[h] = (count[h] || 0) + 1;
      });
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
      const s = await jGet("sess:" + key, null);
      if (!s) return;
      if (await summarizeBlock(s, false)) await jSet("sess:" + key, s);
      else if (s.retryAt) await jSet("sess:" + key, s);
    });
  }

  // material de una sesión sobre una persona concreta
  function materialFor(s, person) {
    const mine = (h) => personSlug(h || s.name) === personSlug(person);
    const blocks = s.blocks.filter((b) => mine(b.host));
    if (blocks.length)
      return blocks.map((b) => `### ${fmtTime(b.from)}–${fmtTime(b.to)}\n${b.text}`).join("\n\n");
    return s.transcripts
      .filter((x) => mine(x.h))
      .map((x) => `[${fmtTime(x.t)}] ${x.text}`)
      .join("\n")
      .slice(-15000);
  }

  // Resumen del stream (y al terminar: historia de cada persona que transmitió)
  function journalFinalize(key, ended) {
    return jq(async () => {
      const s = await jGet("sess:" + key, null);
      if (!s) return { ok: false, error: "sesión no encontrada" };
      await summarizeBlock(s, true);
      const hosts = sessionHosts(s);
      const material = s.blocks.length
        ? s.blocks
            .map(
              (b) =>
                `### ${fmtTime(b.from)}–${fmtTime(b.to)}${hosts.length > 1 ? " (transmite " + (b.host || s.name) + ")" : ""}\n${b.text}`,
            )
            .join("\n\n")
        : s.transcripts.map((x) => `[${fmtTime(x.t)}] ${x.text}`).join("\n");
      if (!material.trim()) return { ok: false, error: "todavía no hay transcripciones" };
      const turns = (s.hosts || []).map((h) => `${fmtTime(h.t)} ${h.name}`).join(" → ");
      s.summary = await llmText(
        `Escribes el resumen de un stream en vivo de Kick del canal "${s.name}". ${RULES}`,
        `Stream del ${fmtDate(s.start)} — título: "${s.title}" — categoría: ${s.category || "-"}\nQuién transmitió: ${hosts.join(", ")}${turns ? ` (turnos: ${turns})` : ""}\n\nMaterial:\n${material.slice(-30000)}\n\nDevuelve con estas secciones:\n## Resumen (3-5 líneas)\n## Momentos clave (viñetas con hora)\n## Personas (quién apareció o se mencionó y qué hizo/dijo)\n## Lo que contaron de sí mismos\n## Temas (lista corta)`,
      );
      if (ended) s.end = Date.now();
      await jSet("sess:" + key, s);
      const idx = await jGet("sessIndex", []);
      const it = idx.find((x) => x.key === key);
      if (it) {
        it.end = s.end;
        it.hasSummary = true;
        it.hosts = hosts;
        await jSet("sessIndex", idx);
      }
      if (ended)
        for (const h of hosts) {
          await touchPerson(h, s.slug, s.start);
          const m = materialFor(s, h);
          if (m.trim())
            await updateProfile(h, s.slug, [{ date: s.start, title: s.title, text: m }]);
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
    const prof = await jGet("prof:" + k, {
      slug: k,
      name,
      text: "",
      updated: 0,
      sessions: 0,
      channels: [],
    });
    const add = items
      .map((x) => `### Stream del ${fmtDate(x.date)} — ${x.title || ""}\n${x.text}`)
      .join("\n\n");
    if (!add.trim()) return;
    prof.text = await llmText(
      `Mantienes la "historia" de una persona que transmite en Kick: un perfil acumulado a partir de sus streams. ${RULES}`,
      `Persona: ${name} (transmite en el canal kick.com/${channel})\n\nPerfil actual:\n${prof.text || "(vacío)"}\n\nNuevo material:\n${add.slice(-30000)}\n\n${PROFILE_FORMAT}`,
    );
    prof.name = name;
    prof.updated = Date.now();
    prof.sessions = (prof.sessions || 0) + items.length;
    prof.channels = [...new Set([...(prof.channels || []), channel].filter(Boolean))];
    await jSet("prof:" + k, prof);
  }

  // Rehacer la historia de una persona desde todos los streams guardados
  function journalRebuildProfile(slug) {
    return jq(async () => {
      const people = await jGet("people", {});
      const person = people[slug]?.name || slug;
      const idx = (await jGet("sessIndex", [])).filter((x) =>
        (x.hosts?.length ? x.hosts : [x.name]).some((h) => personSlug(h) === slug),
      );
      const items = [];
      for (const it of [...idx].reverse()) {
        const s = await jGet("sess:" + it.key, null);
        if (!s) continue;
        const m = materialFor(s, person);
        if (m.trim()) items.push({ date: s.start, title: s.title, text: m.slice(-8000) });
      }
      if (!items.length) return { ok: false, error: "todavía no hay material de esta persona" };
      const old = await jGet("prof:" + slug, null);
      await jSet("prof:" + slug, {
        slug,
        name: person,
        text: "",
        updated: 0,
        sessions: 0,
        channels: old?.channels || [],
      });
      // por partes para no pasar el límite de la IA
      for (let i = 0; i < items.length; i += 4)
        await updateProfile(person, idx[0]?.slug || "", items.slice(i, i + 4));
      return { ok: true };
    });
  }

  // Preguntar a la bitácora sobre una persona ("¿qué sabes de X?")
  function journalAsk(slug, question) {
    return jq(async () => {
      const people = await jGet("people", {});
      const prof = await jGet("prof:" + slug, null);
      const name = people[slug]?.name || prof?.name || slug;
      const idx = (await jGet("sessIndex", []))
        .filter((x) => (x.hosts?.length ? x.hosts : [x.name]).some((h) => personSlug(h) === slug))
        .slice(0, 6);
      let extra = "";
      for (const it of idx) {
        const s = await jGet("sess:" + it.key, null);
        if (s)
          extra += `\n### Stream del ${fmtDate(s.start)} — ${s.title}\n${(s.summary || materialFor(s, name)).slice(0, 4000)}\n`;
      }
      if (!prof?.text && !extra.trim())
        return { ok: false, error: "todavía no hay datos de esta persona" };
      const answer = await llmText(
        `Respondes preguntas sobre ${name}, una persona que transmite en Kick, usando SOLO lo que se sabe de sus streams. Habla natural, como un amigo que lo conoce bien. Si la respuesta no está en el material, dilo con honestidad. Español, conciso.`,
        `Perfil:\n${prof?.text || "(aún no hay perfil)"}\n\nStreams recientes:\n${extra.slice(-20000)}\n\nPregunta: ${question}`,
      );
      return { ok: true, answer };
    });
  }

  // Lo esencial de una persona para que el bot comente con contexto
  async function personBrief(name) {
    const prof = await jGet("prof:" + personSlug(name), null);
    const m = String(prof?.text || "").match(/##\s*Quién es\s*\n+([\s\S]*?)(\n##|$)/i);
    return (m ? m[1] : "").replace(/\s+/g, " ").trim().slice(0, 450);
  }

  function journalDelete(key) {
    return jq(async () => {
      await kstore.remove("sess:" + key);
      await jSet(
        "sessIndex",
        (await jGet("sessIndex", [])).filter((x) => x.key !== key),
      );
      return { ok: true };
    });
  }

  // Migración: streams viejos (sin turnos registrados) = el dueño del canal
  function journalMigrate() {
    return jq(async () => {
      if (await jGet("peopleMigrated", false)) return;
      const idx = await jGet("sessIndex", []);
      for (const it of idx) await touchPerson(it.name, it.slug, it.start);
      for (const it of idx) {
        const old = await jGet("prof:" + it.slug, null);
        const k = personSlug(it.name);
        if (old && k !== it.slug && !(await jGet("prof:" + k, null)))
          await jSet("prof:" + k, { ...old, slug: k });
      }
      await jSet("peopleMigrated", true);
    });
  }

  // Ninguna petición puede colgarse para siempre (eso dejaba el bot congelado)

  // Orquestador: detecta el live, abre la pestaña, arranca el offscreen y envía mensajes.
  const DEFAULTS = {
    channels: [],
    enabled: true,
    mode: "auto", // 'auto' | 'approve'
    groqKey: "",
    groqModel: "openai/gpt-oss-120b",
    minInterval: 180, // segundos entre comentarios (1 cada 3 min)
    maxInterval: 180,
    audioSeconds: 30,
    maxLatency: 20, // si la IA tarda más, se descarta (el razonamiento alto tarda más)
    persona: "Eres un fan habitual del canal, gracioso y con buena onda.",
    language:
      "español latinoamericano neutro y general, entendible en cualquier país (jaja, bro, qué crack, uff, qué locura, se pasó, brutal); NADA de modismos mexicanos (wey, chido, no manches, órale, neta) ni de España (vosotros, tío, mola, vale)",
    banned: "",
    record: true, // guardar transcripciones y resúmenes (bitácora)
    pauseLowViewers: true, // dejar de escribir si el directo baja de minViewers
    minViewers: DEFAULT_MIN_VIEWERS,
  };

  const getSettings = async () => {
    const c = { ...DEFAULTS, ...(await kstore.get([...Object.keys(DEFAULTS), "channels"])) };
    if (c.mode !== "approve") c.mode = "auto";
    // 12 s era el tope de antes; con razonamiento alto la IA tarda más y se descartaría casi todo.
    if (+c.maxLatency === 12) c.maxLatency = DEFAULTS.maxLatency;
    if (
      c.language
      === "español latinoamericano neutro (modismos latinos como jaja, wey, qué onda, no manches, chido, bro; NUNCA vosotros, tío, mola, vale)"
    )
      c.language = DEFAULTS.language; // estilo viejo (mexicano) → neutro
    return c;
  };
  const getState = async () =>
    (await ksession.get("state")).state || {
      live: null,
      status: "Inactivo",
      pending: null,
      log: [],
    };
  // En cola: dos escrituras a la vez se pisaban (p. ej. se perdía nextAt y la cuenta quedaba en "ya")
  let stateQueue = Promise.resolve();
  const setState = (patch) =>
    (stateQueue = stateQueue
      .catch(() => {})
      .then(async () => {
        const s = { ...(await getState()), ...patch };
        await ksession.set({ state: s });
        return s;
      }));
  // ---------- Monitor local (solo desarrollo; DEV=false en la versión pública) ----------
  const DEV = import.meta.env?.VITE_KAC_DEV === "1"; // solo en builds de desarrollo (monitor local)
  const MON = "http://127.0.0.1:8765";
  const report = (ev) =>
    DEV && kfetch(MON + "/event", { method: "POST", body: JSON.stringify(ev) }).catch(() => {});
  async function applyRemoteControl() {
    if (!DEV) return;
    let c;
    try {
      const r = await kfetch(MON + "/control", { cache: "no-store" });
      if (!r.ok) return;
      c = await r.json();
    } catch (_) {
      return;
    }
    const { lastCtl = {} } = await kstore.get("lastCtl");
    if (c.enabledCmd && c.enabledCmd.id !== lastCtl.enabledId) {
      lastCtl.enabledId = c.enabledCmd.id;
      await kstore.set({ lastCtl, enabled: !!c.enabledCmd.value });
      await addLog(c.enabledCmd.value ? "▶️ Reactivado por el monitor" : "⏸️ Pausado por el monitor");
    }
    if (c.settingsCmd && c.settingsCmd.id !== lastCtl.settingsId) {
      lastCtl.settingsId = c.settingsCmd.id;
      await kstore.set({ lastCtl, ...c.settingsCmd.patch });
      await addLog(`⚙️ Ajustes cambiados por el monitor: ${JSON.stringify(c.settingsCmd.patch)}`);
    }
    if (c.reloadId && c.reloadId !== lastCtl.reloadId) {
      lastCtl.reloadId = c.reloadId;
      await kstore.set({ lastCtl });
      report({ type: "reloading" });
      setTimeout(() => chrome.runtime.reload(), 300);
    }
  }

  const addLog = async (text) => {
    report({ type: "log", text });
    const s = await getState();
    const log = [{ t: Date.now(), text }, ...(s.log || [])].slice(0, 30);
    await setState({ log });
  };
  let lastStatus = "";
  const status = (text) => {
    if (text !== lastStatus) {
      lastStatus = text;
      report({ type: "status", text });
    }
    return setState({ status: text });
  };

  journalMigrate();
  chrome.runtime.onInstalled.addListener(() =>
    chrome.alarms.create("kac-check", { periodInMinutes: 0.5 }),
  );
  chrome.runtime.onStartup.addListener(() =>
    chrome.alarms.create("kac-check", { periodInMinutes: 0.5 }),
  );
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === "kac-check") check();
  });
  // El documento offscreen abre este puerto mientras hay un live: sus mensajes mantienen vivo el service worker
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "kac-keepalive") return;
    port.onMessage.addListener(() => {});
  });
  chrome.alarms.get("kac-check").then((a) => {
    if (!a) chrome.alarms.create("kac-check", { periodInMinutes: 0.5 });
  });

  // ---------- Kick API ----------
  async function kickJson(url) {
    try {
      const r = await kfetch(url, {
        headers: { Accept: "application/json" },
        credentials: "include",
      });
      if (r.ok) return await r.json();
    } catch (_) {}
    // Fallback (Cloudflare): pedir el fetch a una pestaña de kick.com
    const [tab] = await chrome.tabs.query({ url: "https://kick.com/*" });
    if (!tab) throw new Error("Kick bloqueó la petición; abre kick.com en una pestaña");
    const res = await chrome.tabs.sendMessage(tab.id, { type: "fetchJson", url });
    if (!res || res.error) throw new Error(res?.error || "fetch fallido");
    return res.data;
  }

  async function loadEmotes(slug) {
    try {
      const groups = await kickJson(`https://kick.com/emotes/${slug}`);
      const out = [];
      for (const g of groups || [])
        for (const e of g.emotes || []) {
          if (!e.subscribers_only) out.push({ id: e.id, name: e.name });
        }
      return out.slice(0, 120);
    } catch (_) {
      return [];
    }
  }

  // Canal de Kick por el nombre que escribió el usuario. Prueba las variantes del
  // slug (LAS_VALIJAS → las-valijas) y, si la buena es otra, la guarda en la lista.
  // Un nombre que no existe con ninguna variante no se vuelve a buscar en 10 min.
  const notFoundUntil = new Map();
  async function kickChannel(name) {
    if ((notFoundUntil.get(name) || 0) > Date.now()) return null;
    let allNotFound = true;
    for (const slug of kickSlugVariants(name)) {
      const url = `https://kick.com/api/v2/channels/${slug}`;
      let c = null;
      try {
        const r = await kfetch(url, {
          headers: { Accept: "application/json" },
          credentials: "include",
        });
        if (r.status === 404) continue; // esta variante no existe
        allNotFound = false;
        c = r.ok ? await r.json() : await kickJson(url); // bloqueo de Cloudflare: por la pestaña
      } catch (_) {
        allNotFound = false;
        try {
          c = await kickJson(url);
        } catch (_) {
          c = null;
        }
      }
      if (!c || typeof c !== "object" || !c.slug) continue;
      if (c.slug !== name) await renameChannel(name, c.slug);
      return c;
    }
    // Solo si Kick dijo "no existe" a todas las variantes (no por un bloqueo puntual).
    if (allNotFound) {
      notFoundUntil.set(name, Date.now() + 10 * 60000);
      await addLog(
        `⚠️ No encuentro el canal "${name}" en Kick. Revisa el nombre (como aparece en kick.com/…)`,
      );
    }
    return null;
  }

  async function renameChannel(from, to) {
    const { channels = [] } = await kstore.get(["channels"]);
    const next = [...new Set(channels.map((c) => (c === from ? to : c)))];
    await kstore.set({ channels: next });
    await addLog(`🔤 Canal "${from}" corregido a "${to}" (así lo llama Kick)`);
  }

  // ---------- Ciclo principal ----------
  let checking = false,
    checkingSince = 0;
  async function check() {
    if (checking && Date.now() - checkingSince < 120000) return;
    checking = true;
    checkingSince = Date.now();
    try {
      await applyRemoteControl();
      const cfg = await getSettings();
      const st = await getState();
      if (!cfg.enabled) {
        if (st.live) await stop("Pausado");
        else await status("Pausado");
        return;
      }
      if (!cfg.groqKey) {
        await status("Falta tu API key de Groq (gratis)");
        return;
      }
      if (!cfg.channels.length) {
        await status("Agrega un streamer");
        return;
      }

      let found = null;
      const missing = [];
      for (const name of cfg.channels) {
        const c = await kickChannel(name);
        if (!c) {
          if ((notFoundUntil.get(name) || 0) > Date.now()) missing.push(name);
          continue;
        }
        if (c.livestream) {
          found = { slug: c.slug, c };
          break;
        }
      }

      if (!found) {
        if (st.live) await stop("El live terminó");
        else
          await status(
            missing.length
              ? `Esperando live… (no encuentro en Kick: ${missing.join(", ")})`
              : "Esperando a que alguien prenda live…",
          );
        return;
      }

      // Pausar si bajan los espectadores: varias lecturas seguidas y un margen para volver.
      const sameLive = st.live?.slug === found.slug;
      const minViewers = Math.max(0, Number(cfg.minViewers) || DEFAULT_MIN_VIEWERS);
      const viewers = Number(found.c.livestream?.viewer_count);
      const prevGate = sameLive && st.viewerGate ? st.viewerGate : INITIAL_VIEWER_GATE;
      const gate = nextViewerGate(prevGate, Number.isFinite(viewers) ? viewers : undefined, {
        enabled: cfg.pauseLowViewers !== false,
        minViewers,
        now: Date.now(),
      });
      if (gate.paused !== prevGate.paused) {
        await addLog(
          gate.paused
            ? `⏸️ En pausa: ${viewers} espectadores (mínimo ${minViewers})`
            : `▶️ Vuelve a escribir: ${viewers} espectadores`,
        );
        if (!gate.paused) sendOffscreen({ type: "cooldown", ms: 0 }).catch(() => {});
      }
      await setState({ viewerGate: gate });

      if (sameLive) {
        // vigilante: si el ciclo de comentarios no se reprogramó a tiempo, reiniciar el offscreen
        if (st.nextAt && Date.now() > st.nextAt + 150000) {
          await addLog("♻️ El bot se trabó, reiniciándolo");
          await setState({ nextAt: Date.now() + 60000 });
          await sendOffscreen({ type: "stop" }).catch(() => {});
        }
        await ensureRunning(st.live, cfg);
        if (st.live.sessionKey) journalTick(st.live.sessionKey);
      } else {
        if (st.live) await stop("Cambiando de canal");
        await start(found.slug, found.c, cfg);
      }
      if (gate.paused) {
        // El offscreen no genera comentarios mientras dure la pausa (ahorra Groq).
        sendOffscreen({ type: "cooldown", ms: 60000 }).catch(() => {});
        await status(`En pausa: ${gate.viewers} espectadores (mínimo ${minViewers})`);
      }
    } finally {
      checking = false;
    }
  }

  async function start(slug, c, cfg) {
    const ls = c.livestream;
    const live = {
      slug,
      name: c.user?.username || slug,
      chatroomId: c.chatroom?.id,
      channelId: c.id,
      title: ls.session_title || "",
      category: (ls.categories || []).map((x) => x.name).join(", "),
      language: ls.language || "",
      playbackUrl: c.playback_url,
      emotes: await loadEmotes(slug),
      tabId: null,
      host: null, // quién transmite (si varias personas comparten el canal)
      knownHosts: await jGet("hosts:" + slug, []),
      hostInfo: await personBrief(c.user?.username || slug).catch(() => ""),
    };
    live.tabId = await ensureTab(slug);
    if (cfg.record !== false) live.sessionKey = await journalStart(live);
    await setState({ live, pending: null });
    await addLog(`🟢 ${live.name} está en vivo: ${live.title}`);
    await ensureOffscreen(true);
    await sendOffscreen({
      type: "start",
      cfg,
      live,
      lastSentAt: (await kstore.get("lastSentAt")).lastSentAt || 0,
      keyPool: (await ksession.get("keyPool")).keyPool,
    });
    await status(`Conectado a ${live.name}`);
  }

  async function stop(reason) {
    const key = (await getState()).live?.sessionKey;
    await sendOffscreen({ type: "stop" }).catch(() => {});
    await setState({ live: null, pending: null });
    await status(reason);
    await addLog(`⚪ ${reason}`);
    if (key) {
      await addLog("📚 Generando resumen del stream y bibliografía…");
      const r = await journalFinalize(key, true);
      await addLog(
        r?.ok ? "📚 Resumen guardado en la Bitácora" : `📚 Sin resumen: ${r?.error || "error"}`,
      );
    }
  }

  async function ensureRunning(live, cfg) {
    const alive = await sendOffscreen({ type: "ping" }).catch(() => null);
    if (!alive?.running) {
      await ensureOffscreen(true);
      await sendOffscreen({
        type: "start",
        cfg,
        live,
        lastSentAt: (await kstore.get("lastSentAt")).lastSentAt || 0,
        keyPool: (await ksession.get("keyPool")).keyPool,
      });
    }
    // la pestaña puede haberse cerrado
    try {
      await chrome.tabs.get(live.tabId);
    } catch (_) {
      live.tabId = await ensureTab(live.slug);
      await setState({ live });
    }
  }

  async function ensureTab(slug) {
    const tabs = await chrome.tabs.query({ url: `https://kick.com/${slug}*` });
    let tab =
      tabs.find((t) => new URL(t.url).pathname.toLowerCase() === `/${slug.toLowerCase()}`)
      || tabs[0];
    if (!tab) tab = await chrome.tabs.create({ url: `https://kick.com/${slug}`, active: false });
    await chrome.tabs.update(tab.id, { muted: true }).catch(() => {});
    return tab.id;
  }

  // ---------- Offscreen ----------
  // El audio vive en el documento offscreen compartido con Moonly Stream (socketHost)
  const ensureOffscreen = () => host.ensureDocument();
  const sendOffscreen = (msg) =>
    chrome.runtime.sendMessage({ ...msg, target: "kac-offscreen", ns: "kac" });

  // ---------- Envío al chat ----------
  async function sendToChat(text) {
    const st = await getState();
    if (!st.live) return { ok: false, error: "sin live" };
    let tabId = st.live.tabId;
    try {
      await chrome.tabs.get(tabId);
    } catch (_) {
      tabId = await ensureTab(st.live.slug);
    }
    const msg = { type: "send", text, chatroomId: st.live.chatroomId };
    try {
      return (
        (await chrome.tabs.sendMessage(tabId, msg)) || {
          ok: false,
          error: "sin respuesta de la pestaña",
        }
      );
    } catch (_) {
      // La pestaña no tiene el content script (se abrió antes de instalar/recargar): inyectarlo y reintentar
      try {
        await waitTabLoaded(tabId);
        await chrome.scripting.executeScript({
          target: { tabId },
          files: ["content-scripts/kickchat.js"],
        });
        return (
          (await chrome.tabs.sendMessage(tabId, msg)) || {
            ok: false,
            error: "sin respuesta de la pestaña",
          }
        );
      } catch (e) {
        return { ok: false, error: "No pude usar la pestaña de Kick: " + e.message };
      }
    }
  }

  async function waitTabLoaded(tabId, ms = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const t = await chrome.tabs.get(tabId);
      if (t.status === "complete") return;
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  async function deliver(text, meta) {
    const res = await sendToChat(text);
    if (res.ok) {
      const { recentSent = [], sentHistory = [] } = await kstore.get(["recentSent", "sentHistory"]);
      const st0 = await getState();
      const entry = {
        t: Date.now(),
        text,
        heard: meta?.transcripcion || "",
        original: meta?.original && meta.original !== text ? meta.original : "",
        channel:
          st0.live?.host && st0.live.host.toLowerCase() !== String(st0.live.name).toLowerCase()
            ? `${st0.live.host} · canal ${st0.live.name}`
            : st0.live?.name || "",
      };
      await kstore.set({
        lastSentAt: Date.now(),
        recentSent: [text, ...recentSent].slice(0, 15),
        sentHistory: [entry, ...sentHistory].slice(0, 300),
      });
      report({ type: "sent", text, heard: meta?.transcripcion || "" });
      await addLog(`💬 ${text}  (${meta?.latency ?? "?"} ms)`);
      sendOffscreen({ type: "sent", text }).catch(() => {});
    } else {
      await addLog(`❌ No se pudo enviar: ${res.error}`);
    }
    return res;
  }

  // ---------- Anti-repetición ----------
  const norm = (t) =>
    t
      .toLowerCase()
      .replace(/\[emote:\d+:[^\]]+\]/g, "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9ñ ]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2);
  const STOP = new Set(
    "que qué los las del con por para una uno unos unas esa ese eso esto esta este muy mas más como pero porque cuando donde quien ahora ahi ahí aqui aquí bien mal todo toda todos jaja jajaja jajajaja bro wey sus tus mis les nos son esta está estan están hay fue ser era".split(
      " ",
    ),
  );
  function tooSimilar(text, recent) {
    const a = new Set(norm(text).filter((w) => !STOP.has(w)));
    if (!a.size) return false;
    return recent.some((r) => {
      const b = new Set(norm(r).filter((w) => !STOP.has(w)));
      const inter = [...a].filter((w) => b.has(w)).length;
      return inter >= 2 && inter / Math.min(a.size, b.size || 1) >= 0.5; // al menos 2 palabras importantes en común
    });
  }

  // ---------- Mensajes ----------
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.ns !== "kac" || msg.target === "kac-offscreen") return;
    (async () => {
      const cfg = await getSettings();
      switch (msg.type) {
        case "comment": {
          if ((await getState()).viewerGate?.paused) {
            await addLog("⏸️ Descartado: el bot está en pausa por pocos espectadores");
            reply({ ok: false });
            break;
          }
          const { lastSentAt = 0 } = await kstore.get("lastSentAt");
          if (Date.now() - lastSentAt < 180000) {
            await addLog(`⏳ Descartado: aún no pasan 3 min desde el último mensaje`);
            reply({ ok: false });
            break;
          }
          if (tooSimilar(msg.text, (await kstore.get("recentSent")).recentSent || [])) {
            await addLog(`🔁 Descartado por parecido a uno reciente: "${msg.text}"`);
            reply({ ok: false });
            break;
          }
          if (cfg.mode === "auto") reply(await deliver(msg.text, msg));
          else {
            await setState({ pending: { text: msg.text, t: Date.now() } });
            reply({ ok: true });
          }
          break;
        }
        case "status":
          await status(msg.text);
          reply({ ok: true });
          break;
        case "nextAt":
          await setState({ nextAt: msg.t });
          reply({ ok: true });
          break;
        case "log":
          await addLog(msg.text);
          reply({ ok: true });
          break;
        case "approve": {
          await setState({ pending: null });
          reply(await deliver(msg.text));
          break;
        }
        case "discard":
          await setState({ pending: null });
          reply({ ok: true });
          break;
        case "settingsChanged": {
          const st = await getState();
          if (st.live) await sendOffscreen({ type: "config", cfg });
          check();
          reply({ ok: true });
          break;
        }
        case "chatHistory":
          try {
            reply({
              data: await kickJson(`https://kick.com/api/v2/channels/${msg.channelId}/messages`),
            });
          } catch (e) {
            reply({ error: e.message });
          }
          break;
        case "modDeleted":
          await addLog(`🛑 Un moderador borró: "${msg.text}" → pausa de 3 min`);
          await status("Pausa de 3 min (mensaje borrado por un moderador)");
          sendOffscreen({ type: "cooldown", ms: 180000 }).catch(() => {});
          reply({ ok: true });
          break;
        case "keyPool":
          await ksession.set({ keyPool: msg.pool });
          reply({ ok: true });
          break;
        case "apiCall":
          await bumpUsage();
          reply({ ok: true });
          break;
        case "transcript": {
          const st = await getState();
          if (st.live?.sessionKey) await journalTranscript(st.live.sessionKey, msg.t, msg.text);
          reply({ ok: true });
          break;
        }
        case "journalSummary":
          reply(
            await journalFinalize(msg.key, false).catch((e) => ({ ok: false, error: e.message })),
          );
          break;
        case "journalProfile":
          reply(
            await journalRebuildProfile(msg.slug).catch((e) => ({ ok: false, error: e.message })),
          );
          break;
        case "journalDelete":
          reply(await journalDelete(msg.key));
          break;
        case "journalAsk":
          reply(await journalAsk(msg.slug, msg.q).catch((e) => ({ ok: false, error: e.message })));
          break;
        case "host": {
          const st = await getState();
          if (!st.live) {
            reply({ ok: false });
            break;
          }
          const live = { ...st.live, host: msg.name };
          if (!live.knownHosts.some((h) => h.toLowerCase() === msg.name.toLowerCase()))
            live.knownHosts = [...live.knownHosts, msg.name];
          live.hostInfo = await personBrief(msg.name).catch(() => "");
          await setState({ live });
          await addLog(`🎙️ Ahora transmite: ${msg.name}${msg.pista ? ` (${msg.pista})` : ""}`);
          journalHost(cfg.record !== false ? live.sessionKey : null, msg.name, live.slug);
          sendOffscreen({ type: "hostInfo", host: msg.name, info: live.hostInfo }).catch(() => {});
          reply({ ok: true });
          break;
        }
        case "freshPlayback":
          try {
            const c = await kickJson(`https://kick.com/api/v2/channels/${msg.slug}`);
            reply({ url: c.playback_url });
          } catch (e) {
            reply({ error: e.message });
          }
          break;
        case "checkNow":
          check();
          reply({ ok: true });
          break;
        case "testComment":
          sendOffscreen({ type: "tickNow" }).catch(() => {});
          reply({ ok: true });
          break;
        default:
          reply({ ok: false });
      }
    })();
    return true;
  });

  check();
}
