// Moonly Stream · Chat IA — vistas del bot de chat dentro del popup de Moonly Stream.
// El bot vive en el service worker (packages/extension/src/chatbot/bot.ts) y guarda
// sus datos con el prefijo "kac." en chrome.storage; sus mensajes llevan ns: "kac".
import { GlassTabs } from "./settings";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  KeyRound,
  Plus,
  Radio,
  Send,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { cn, EmptyPanel, Pill, Toggle } from "./primitives";
import { SelectControl, SettingRow, SettingsSection } from "./settingsControls";

type Chrome = {
  storage: {
    local: ChromeArea;
    session: ChromeArea;
  };
  runtime: { sendMessage(msg: unknown): Promise<unknown>; getURL(path: string): string };
  tabs: { create(opts: { url: string }): void };
};
type ChromeArea = {
  get(keys: string[] | string | null): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
  onChanged: {
    addListener(fn: (changes: Record<string, { newValue?: unknown }>) => void): void;
    removeListener(fn: unknown): void;
  };
};
const chromeApi = (): Chrome | undefined => (globalThis as { chrome?: Chrome }).chrome;

const P = "kac.";
const MIN_GAP_S = 180;

export interface ChatConfig {
  channels: string[];
  enabled: boolean;
  mode: "auto" | "approve";
  groqKey: string;
  groqModel: string;
  minInterval: number;
  maxInterval: number;
  audioSeconds: number;
  maxLatency: number;
  persona: string;
  language: string;
  banned: string;
  record: boolean;
  pauseLowViewers: boolean;
  minViewers: number;
}
const DEFAULTS: ChatConfig = {
  channels: [],
  enabled: true,
  mode: "auto",
  groqKey: "",
  groqModel: "openai/gpt-oss-120b",
  minInterval: 180,
  maxInterval: 180,
  audioSeconds: 30,
  maxLatency: 12,
  persona: "Eres un fan habitual del canal, gracioso y con buena onda.",
  language:
    "español latinoamericano neutro y general, entendible en cualquier país (jaja, bro, qué crack, uff, qué locura, se pasó, brutal); NADA de modismos mexicanos (wey, chido, no manches, órale, neta) ni de España (vosotros, tío, mola, vale)",
  banned: "",
  record: true,
  pauseLowViewers: true,
  minViewers: 100,
};
// "Pausar si bajan los espectadores": valor recomendado.
const DEFAULT_MIN_VIEWERS = 100;
const CONFIG_KEYS = Object.keys(DEFAULTS) as Array<keyof ChatConfig>;

interface SentEntry {
  t: number;
  text: string;
  heard?: string;
  original?: string;
  channel?: string;
}
interface LogEntry {
  t: number;
  text: string;
}
interface LiveInfo {
  slug: string;
  name: string;
  host?: string | null;
}
interface KeyStat {
  day?: string;
  calls?: number;
  invalid?: boolean;
  remaining?: number | null;
  limit?: number | null;
  lastUsed?: number;
}
interface KeyPool {
  dead?: Record<string, number>;
  stats?: Record<string, KeyStat>;
  t?: number;
}
interface ChatState {
  live?: LiveInfo | null;
  status?: string;
  nextAt?: number;
  pending?: { text: string } | null;
  log?: LogEntry[];
  viewerGate?: { paused: boolean; viewers?: number };
}

/** Estado del bot leído de chrome.storage, en vivo. */
export function useChatBot() {
  const api = chromeApi();
  const [cfg, setCfg] = useState<ChatConfig>(DEFAULTS);
  const [state, setState] = useState<ChatState>({});
  const [keyPool, setKeyPool] = useState<KeyPool>({});
  const [history, setHistory] = useState<SentEntry[]>([]);
  const [usage, setUsage] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!api?.storage) {
      setReady(true);
      return;
    }
    const keys = [...CONFIG_KEYS, "sentHistory", "usage"].map((k) => P + k);
    const today = new Date().toDateString();
    const readUsage = (u: unknown) => {
      const v = u as { date?: string; count?: number } | undefined;
      setUsage(v?.date === today ? (v.count ?? 0) : 0);
    };
    void api.storage.local.get(keys).then((o) => {
      const c = { ...DEFAULTS } as Record<string, unknown>;
      for (const k of CONFIG_KEYS) if (P + k in o) c[k] = o[P + k];
      setCfg(c as unknown as ChatConfig);
      setHistory((o[P + "sentHistory"] as SentEntry[]) ?? []);
      readUsage(o[P + "usage"]);
      setReady(true);
    });
    void api.storage.session.get([P + "state", P + "keyPool"]).then((o) => {
      setState((o[P + "state"] as ChatState) ?? {});
      setKeyPool((o[P + "keyPool"] as KeyPool) ?? {});
    });
    const onLocal = (ch: Record<string, { newValue?: unknown }>) => {
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(ch)) {
        if (!k.startsWith(P)) continue;
        const key = k.slice(P.length);
        if (key === "sentHistory") setHistory((v.newValue as SentEntry[]) ?? []);
        else if (key === "usage") readUsage(v.newValue);
        else if ((CONFIG_KEYS as string[]).includes(key)) patch[key] = v.newValue;
      }
      if (Object.keys(patch).length) setCfg((c) => ({ ...c, ...patch }));
    };
    const onSession = (ch: Record<string, { newValue?: unknown }>) => {
      if (ch[P + "state"]) setState((ch[P + "state"].newValue as ChatState) ?? {});
      if (ch[P + "keyPool"]) setKeyPool((ch[P + "keyPool"].newValue as KeyPool) ?? {});
    };
    api.storage.local.onChanged.addListener(onLocal);
    api.storage.session.onChanged.addListener(onSession);
    return () => {
      api.storage.local.onChanged.removeListener(onLocal);
      api.storage.session.onChanged.removeListener(onSession);
    };
  }, [api]);

  const save = useCallback(
    async (patch: Partial<ChatConfig>) => {
      setCfg((c) => ({ ...c, ...patch }));
      if (!api?.storage) return;
      await api.storage.local.set(
        Object.fromEntries(Object.entries(patch).map(([k, v]) => [P + k, v])),
      );
      void send({ type: "settingsChanged" });
    },
    [api],
  );
  const send = useCallback(
    (msg: Record<string, unknown>) =>
      api?.runtime.sendMessage({ ...msg, ns: "kac" }).catch(() => undefined),
    [api],
  );
  const todayCount = useMemo(() => history.filter((h) => isToday(h.t)).length, [history]);
  return {
    available: Boolean(api?.storage),
    ready,
    cfg,
    state,
    keyPool,
    history,
    usage,
    todayCount,
    save,
    send,
  };
}
type ChatBot = ReturnType<typeof useChatBot>;

// ---------- utilidades ----------
const isToday = (t: number) => new Date(t).toDateString() === new Date().toDateString();
const hhmm = (t: number) =>
  new Date(t).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
function dayLabel(t: number): string {
  if (isToday(t)) return "Hoy";
  if (new Date(t).toDateString() === new Date(Date.now() - 864e5).toDateString()) return "Ayer";
  return new Date(t).toLocaleDateString("es", { weekday: "long", day: "numeric", month: "short" });
}
function Pretty({ text }: { text: string }) {
  const parts = text.split(/(\[emote:\d+:[^\]]+\])/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^\[emote:\d+:([^\]]+)\]$/);
        return m ? (
          <span
            key={i}
            className="font-mono text-[11px] font-semibold text-[var(--platform-kick-text)]"
          >
            :{m[1]}:
          </span>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        );
      })}
    </>
  );
}
function openUrl(url: string) {
  const api = chromeApi();
  if (api?.tabs) api.tabs.create({ url });
  else window.open(url, "_blank", "noopener");
}
export function openJournal() {
  const api = chromeApi();
  if (api) openUrl(api.runtime.getURL("chatbot/notes.html"));
}

const card = "rounded-xl border border-[var(--surface-edge)] bg-[var(--surface)]";
const label = "text-[10.5px] font-medium tracking-[0.01em] text-zinc-500 dark:text-zinc-400";
const input =
  "w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[12px] text-zinc-800 outline-none transition-colors placeholder:text-zinc-400 focus:border-[var(--accent-ring)] focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";
function Button({
  children,
  onClick,
  primary,
  disabled,
  title,
  className,
}: {
  children: React.ReactNode;
  onClick(): void;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold outline-none transition-[background-color,border-color,transform] duration-150 focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100",
        primary
          ? "bg-[var(--ink)] text-[var(--ink-contrast)] hover:opacity-90"
          : "border border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-600",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Unavailable() {
  return <EmptyPanel>El Chat IA funciona en la extensión de Chrome.</EmptyPanel>;
}

// ---------- Bienvenida: key de Groq ----------
function KeyOnboarding({ bot }: { bot: ChatBot }) {
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    const k = splitKeys(key).join(", ");
    if (!k) {
      setMsg({ ok: false, text: "La key debe empezar con gsk_" });
      return;
    }
    setBusy(true);
    setMsg(null);
    const err = await testGroqKey(k);
    setBusy(false);
    if (err) {
      setMsg({ ok: false, text: err });
      return;
    }
    await bot.save({ groqKey: k });
    setMsg({ ok: true, text: "Listo. Ahora agrega tu streamer." });
  }
  return (
    <div className={cn(card, "p-4")}>
      <div className="flex items-center gap-2">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--ink-soft)] text-zinc-700 dark:text-zinc-200">
          <KeyRound size={15} />
        </span>
        <div>
          <div className="font-display text-[14px] font-bold tracking-[-0.01em] text-zinc-900 dark:text-zinc-50">
            Activa el Chat IA
          </div>
          <div className="text-[11.5px] text-zinc-500 dark:text-zinc-400">
            Escucha el live y comenta solo. Usa Groq, una IA gratuita.
          </div>
        </div>
      </div>
      <ol className="mt-3 space-y-1.5 text-[12px] text-zinc-600 dark:text-zinc-300">
        {[
          "Crea tu cuenta gratis en Groq (con Google sirve).",
          "Pulsa «Create API Key» y cópiala (empieza con gsk_).",
          "Pégala aquí abajo.",
        ].map((s, i) => (
          <li key={s} className="flex gap-2">
            <span className="tabular mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-[var(--ink-soft)] font-mono text-[10px] font-semibold">
              {i + 1}
            </span>
            {s}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex gap-2">
        <input
          className={input}
          type="password"
          placeholder="gsk_…"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void submit()}
        />
        <Button primary onClick={() => void submit()} disabled={busy}>
          {busy ? "Probando…" : "Guardar"}
        </Button>
      </div>
      <div className="mt-2 flex items-center justify-between">
        <span
          className={cn(
            "text-[11.5px]",
            msg
              ? msg.ok
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-red-600 dark:text-red-400"
              : "text-transparent",
          )}
        >
          {msg?.text ?? "·"}
        </span>
        <button
          type="button"
          onClick={() => openUrl("https://console.groq.com/keys")}
          className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white"
        >
          Abrir Groq <ArrowUpRight size={12} />
        </button>
      </div>
    </div>
  );
}
// Acepta una o varias keys separadas por coma; si una se queda sin cuota, el bot usa la siguiente
function splitKeys(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\s,;]+/)
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  ];
}

async function testGroqKey(raw: string): Promise<string> {
  const keys = splitKeys(raw);
  for (const [i, key] of keys.entries()) {
    const which = keys.length > 1 ? `La key ${i + 1}` : "Esa key";
    if (!/^gsk_\w{20,}/.test(key)) return `${which} debe empezar con gsk_`;
    try {
      const r = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (r.ok) continue;
      return r.status === 401
        ? `${which} no es válida. Revisa que la copiaste completa.`
        : `Groq respondió ${r.status}. Intenta de nuevo.`;
    } catch {
      return "Sin conexión con Groq. Revisa tu internet.";
    }
  }
  return "";
}

// ---------- Inicio ----------
function useCountdown(nextAt: number | undefined, active: boolean): number | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!active || !nextAt) return null;
  return Math.max(0, Math.round((nextAt - now) / 1000));
}

export function ChatHomeView({ onOpenSettings }: { onOpenSettings(): void }) {
  const bot = useChatBot();
  const { cfg, state } = bot;
  const live = state.live;
  const on = cfg.enabled !== false;
  const secs = useCountdown(state.nextAt, on && Boolean(live));
  const [pendingText, setPendingText] = useState("");
  useEffect(() => {
    if (state.pending) setPendingText(state.pending.text);
  }, [state.pending?.text]);

  if (!bot.available) return <Unavailable />;
  if (!bot.ready) return null;

  const otherHost = live?.host && live.host.toLowerCase() !== live.name.toLowerCase();
  const name = live?.name ?? cfg.channels[0] ?? "Sin streamer";
  const countdown =
    secs === null
      ? "—"
      : secs > 0
        ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`
        : "pensando…";

  return (
    <div className="space-y-2.5">
      {!cfg.groqKey ? <KeyOnboarding bot={bot} /> : null}

      {/* Canal en visualización y estado */}
      <div className={cn(card, "p-3")}>
        <div className={cn(label, "mb-2")}>Canal en visualización</div>
        <div className="flex items-center gap-3">
          <span className="font-display grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--ink-soft)] text-[15px] font-bold text-zinc-700 dark:text-zinc-200">
            {name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-display truncate text-[14px] font-bold tracking-[-0.01em] text-zinc-900 dark:text-zinc-50">
              {name}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              {!on ? (
                <Pill>Pausado</Pill>
              ) : live ? (
                <Pill tone="live">
                  <Radio size={10} /> En vivo
                </Pill>
              ) : (
                <Pill tone="outline">Esperando live</Pill>
              )}
              {on && live && state.viewerGate?.paused ? (
                <Pill tone="warning">
                  Pausa: {state.viewerGate.viewers ?? "?"} espectadores (mín. {cfg.minViewers})
                </Pill>
              ) : null}
              {otherHost ? (
                <span className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                  Transmite {live!.host}
                </span>
              ) : null}
            </div>
          </div>
          <Toggle checked={on} onChange={(v) => void bot.save({ enabled: v })} label="Bot activo" />
        </div>
        <div className="mt-2.5 border-t border-[var(--surface-edge)] pt-2">
          <div className={label}>Estado</div>
          <div className="mt-0.5 text-[12px] text-zinc-700 dark:text-zinc-200">
            {state.status || "—"}
          </div>
        </div>
        {!cfg.channels.length ? (
          <button
            type="button"
            onClick={onOpenSettings}
            className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-semibold text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white"
          >
            Agrega un streamer en Ajustes del bot <ChevronRight size={12} />
          </button>
        ) : null}
      </div>

      {/* Cuenta atrás y enviados */}
      <div className="grid grid-cols-2 gap-2">
        <div className={cn(card, "px-3 py-2.5")}>
          <div className="tabular font-mono text-[22px] font-semibold tracking-[-0.03em] text-zinc-900 dark:text-zinc-50">
            {countdown}
          </div>
          <div className={label}>Próximo mensaje</div>
        </div>
        <div className={cn(card, "px-3 py-2.5")}>
          <div className="tabular font-mono text-[22px] font-semibold tracking-[-0.03em] text-zinc-900 dark:text-zinc-50">
            {bot.todayCount}
          </div>
          <div className={label}>Mensajes enviados hoy</div>
        </div>
      </div>

      {state.pending ? (
        <div className={cn(card, "border-amber-500/40 p-3")}>
          <div className="mb-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
            Para aprobar
          </div>
          <textarea
            className={cn(input, "min-h-[52px] resize-y")}
            value={pendingText}
            onChange={(e) => setPendingText(e.target.value)}
          />
          <div className="mt-2 flex gap-2">
            <Button
              primary
              onClick={() => void bot.send({ type: "approve", text: pendingText.trim() })}
            >
              <Send size={12} /> Enviar
            </Button>
            <Button onClick={() => void bot.send({ type: "discard" })}>Descartar</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function StreamersSection({ bot }: { bot: ChatBot }) {
  const { cfg, state } = bot;
  const [newChannel, setNewChannel] = useState("");
  const addChannel = () => {
    const slug = newChannel
      .trim()
      .toLowerCase()
      .replace(/^.*kick\.com\//, "")
      .replace(/[^a-z0-9_-]/g, "");
    if (!slug || cfg.channels.includes(slug)) return;
    void bot.save({ channels: [...cfg.channels, slug] });
    setNewChannel("");
  };
  return (
    <SettingsSection
      id="kac-streamers"
      title="Streamers"
      description="El bot se conecta solo cuando alguno prende live."
    >
      <div className="py-2.5">
        <div className="flex gap-2">
          <input
            className={input}
            placeholder="canal o link de kick.com"
            value={newChannel}
            onChange={(e) => setNewChannel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addChannel()}
          />
          <Button primary onClick={addChannel}>
            <Plus size={13} /> Agregar
          </Button>
        </div>
        {cfg.channels.length ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {cfg.channels.map((c) => (
              <span
                key={c}
                className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 py-0.5 ps-2.5 pe-1 text-[11.5px] text-zinc-700 dark:border-zinc-700 dark:text-zinc-200"
              >
                {state.live?.slug === c ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--platform-kick)]" />
                ) : null}
                {c}
                <button
                  type="button"
                  aria-label={`Quitar ${c}`}
                  onClick={() => void bot.save({ channels: cfg.channels.filter((k) => k !== c) })}
                  className="grid h-4 w-4 place-items-center rounded-full text-zinc-400 hover:bg-[var(--ink-soft)] hover:text-zinc-800 dark:hover:text-zinc-100"
                >
                  <X size={10} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </SettingsSection>
  );
}

function ActionsSection({ bot }: { bot: ChatBot }) {
  const live = bot.state.live;
  const on = bot.cfg.enabled !== false;
  const secs = useCountdown(bot.state.nextAt, on && Boolean(live));
  return (
    <SettingsSection id="kac-actions" title="Acciones y uso">
      <div className="flex items-center gap-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">
            Comentar ahora
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            Respeta el mínimo de 3 minutos entre mensajes.
          </div>
        </div>
        <Button
          onClick={() => void bot.send({ type: "testComment" })}
          disabled={!live || !on || (secs ?? 0) > 0}
        >
          <Zap size={13} />{" "}
          {(secs ?? 0) > 0
            ? `En ${Math.floor(secs! / 60)}:${String(secs! % 60).padStart(2, "0")}`
            : "Comentar"}
        </Button>
      </div>
      <div className="flex items-center gap-4 border-t border-[var(--surface-edge)] py-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">
            Llamadas a la API hoy
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            Groq gratis tiene un límite diario; si se acaba, el bot espera solo.
          </div>
        </div>
        <span className="tabular font-mono text-[15px] font-semibold text-zinc-900 dark:text-zinc-50">
          {bot.usage}
        </span>
      </div>
      <div className="flex items-center gap-4 border-t border-[var(--surface-edge)] py-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">
            Bitácora
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            La historia de cada streamer y lo que pasó en cada live.
          </div>
        </div>
        <Button onClick={openJournal}>
          <BookOpen size={13} /> Abrir
        </Button>
      </div>
    </SettingsSection>
  );
}

// ---------- Mensajes ----------
function badItems(log: LogEntry[] = []) {
  return log
    .filter((l) => /^(🚫|🔁|⏱️|⏳|⌛|🎵)/u.test(l.text))
    .map((l) => {
      const m = l.text.match(/"([^"]+)"/);
      const why = l.text.match(/\(([^)]+)\)\s*$/);
      const kind = l.text.startsWith("🔁")
        ? "Muy parecido a uno reciente"
        : l.text.startsWith("⏱️")
          ? "Tardó demasiado"
          : l.text.startsWith("⏳")
            ? "Aún no pasaban 3 min"
            : l.text.startsWith("🎵")
              ? "Era música, no el streamer"
              : "Rechazado por el revisor";
      return {
        t: l.t,
        text: m ? m[1] : l.text.replace(/^\S+\s/, ""),
        why: why ? `${kind} · ${why[1]}` : kind,
      };
    });
}

export function ChatMessagesView() {
  const bot = useChatBot();
  const [filter, setFilter] = useState<"sent" | "bad">("sent");
  const [open, setOpen] = useState<number | null>(null);
  if (!bot.available) return <Unavailable />;
  const sent = bot.history;
  const bad = badItems(bot.state.log);
  const items = filter === "sent" ? sent : bad;
  let lastDay = "";
  return (
    <div className="space-y-2.5">
      <div
        className="inline-flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-700"
        role="tablist"
      >
        {(
          [
            ["sent", `Enviados · ${sent.length}`],
            ["bad", `Descartados · ${bad.length}`],
          ] as const
        ).map(([id, text]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            onClick={() => setFilter(id)}
            className={cn(
              "rounded-md px-2.5 py-1 text-[11.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)]",
              filter === id
                ? "bg-[var(--ink)] text-[var(--ink-contrast)]"
                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100",
            )}
          >
            {text}
          </button>
        ))}
      </div>
      {!items.length ? (
        <EmptyPanel>
          {filter === "sent"
            ? "Aún no se ha enviado ningún mensaje."
            : "Nada descartado en esta sesión."}
        </EmptyPanel>
      ) : (
        <div className="space-y-1.5">
          {items.slice(0, 150).map((h) => {
            const d = dayLabel(h.t);
            const head =
              d !== lastDay
                ? ((lastDay = d),
                  (
                    <div className="px-0.5 pt-1.5 text-[10.5px] font-semibold capitalize text-zinc-400">
                      {d}
                    </div>
                  ))
                : null;
            const s = h as SentEntry & { why?: string };
            const expandable = filter === "sent" && Boolean(s.heard || s.original || s.channel);
            const isOpen = open === h.t;
            return (
              <React.Fragment key={`${filter}-${h.t}`}>
                {head}
                <div className={cn(card, "overflow-hidden")}>
                  <button
                    type="button"
                    disabled={!expandable}
                    aria-expanded={expandable ? isOpen : undefined}
                    onClick={() => setOpen(isOpen ? null : h.t)}
                    className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-start outline-none enabled:hover:bg-[var(--accent-softer)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent-ring)]"
                  >
                    <span
                      className={cn(
                        "min-w-0 text-[12.5px]",
                        filter === "sent"
                          ? "text-zinc-800 dark:text-zinc-100"
                          : "text-zinc-500 dark:text-zinc-400",
                      )}
                    >
                      <Pretty text={h.text} />
                      {s.why ? (
                        <span className="mt-0.5 block text-[11px] text-amber-700 dark:text-amber-400">
                          {s.why}
                        </span>
                      ) : null}
                    </span>
                    <time className="tabular shrink-0 font-mono text-[10.5px] text-zinc-400">
                      {hhmm(h.t)}
                    </time>
                  </button>
                  {expandable && isOpen ? (
                    <dl className="space-y-1.5 border-t border-[var(--surface-edge)] px-3 py-2 text-[11.5px] text-zinc-600 dark:text-zinc-300">
                      {s.channel ? (
                        <div>
                          <dt className={label}>Canal</dt>
                          <dd>{s.channel}</dd>
                        </div>
                      ) : null}
                      {s.heard ? (
                        <div>
                          <dt className={label}>Lo que escuchó</dt>
                          <dd>“{s.heard.slice(0, 260)}”</dd>
                        </div>
                      ) : null}
                      {s.original ? (
                        <div>
                          <dt className={label}>Propuesta original</dt>
                          <dd>
                            <Pretty text={s.original} />
                          </dd>
                        </div>
                      ) : null}
                    </dl>
                  ) : null}
                </div>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------- Ajustes ----------
const maskKey = (k: string) => `gsk_••••${k.slice(-4)}`;

type KeyHealth = { tone: "ok" | "warn" | "bad" | "idle"; text: string };
function keyHealth(key: string, pool: KeyPool, now: number): KeyHealth {
  const id = key.slice(-6);
  const st = pool.stats?.[id];
  if (st?.invalid) return { tone: "bad", text: "Inválida" };
  const until = Object.entries(pool.dead ?? {})
    .filter(([k, t]) => k.startsWith(id + "|") && t > now)
    .map(([, t]) => t);
  const today = st?.day === new Date().toDateString() ? st : undefined;
  const calls = today?.calls ? ` · ${today.calls} usos hoy` : "";
  if (until.length) {
    const mins = Math.max(1, Math.ceil((Math.min(...until) - now) / 60000));
    return {
      tone: "warn",
      text: `Sin cuota en ${until.length === 1 ? "1 modelo" : `${until.length} modelos`} · vuelve en ${mins} min${calls}`,
    };
  }
  if (today?.remaining != null && today.limit) {
    const low = today.remaining / today.limit < 0.1;
    return {
      tone: low ? "warn" : "ok",
      text: `${low ? "Casi sin cuota" : "Activa"} · quedan ${today.remaining} de ${today.limit}${calls}`,
    };
  }
  return today?.calls
    ? { tone: "ok", text: `Activa${calls}` }
    : { tone: "idle", text: "Sin usar todavía" };
}
const HEALTH_DOT: Record<KeyHealth["tone"], string> = {
  ok: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-rose-500",
  idle: "bg-zinc-400",
};

function GroqKeysEditor({ bot }: { bot: ChatBot }) {
  const keys = splitKeys(bot.cfg.groqKey || "");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  const health = keys.map((k) => keyHealth(k, bot.keyPool, now));
  const active = health.filter((h) => h.tone === "ok" || h.tone === "idle").length;

  async function add() {
    const k = draft.trim();
    if (!k) return;
    if (keys.includes(k)) {
      setMsg({ ok: false, text: "Esa key ya está en la lista." });
      return;
    }
    setBusy(true);
    setMsg(null);
    const err = await testGroqKey(k);
    setBusy(false);
    if (err) {
      setMsg({ ok: false, text: err });
      return;
    }
    await bot.save({ groqKey: [...keys, k].join(", ") });
    setDraft("");
    setMsg({
      ok: true,
      text: keys.length ? `Key ${keys.length + 1} agregada al pool.` : "Key agregada.",
    });
  }
  async function remove(k: string) {
    setConfirmDel(null);
    await bot.save({ groqKey: keys.filter((x) => x !== k).join(", ") });
    setMsg({ ok: true, text: "Key quitada." });
  }

  return (
    <div className="space-y-2">
      {keys.length ? (
        <ul
          className="divide-y divide-[var(--surface-edge)] overflow-hidden rounded-lg border border-[var(--surface-edge)]"
          data-groq-keys
        >
          {keys.map((k, i) => (
            <li key={k} className="flex items-center gap-2.5 px-2.5 py-2">
              <span className="tabular grid h-[20px] w-[20px] shrink-0 place-items-center rounded-full bg-[var(--ink-soft)] font-mono text-[10.5px] font-semibold text-zinc-700 dark:text-zinc-200">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-[12px] text-zinc-800 dark:text-zinc-100">
                  {maskKey(k)}
                </div>
                <div
                  className="flex items-center gap-1.5 text-[10.5px] text-zinc-500 dark:text-zinc-400"
                  data-key-health={health[i].tone}
                >
                  <span
                    className={cn("h-1.5 w-1.5 shrink-0 rounded-full", HEALTH_DOT[health[i].tone])}
                    aria-hidden
                  />
                  <span className="truncate" title={health[i].text}>
                    {health[i].text}
                  </span>
                </div>
              </div>
              {confirmDel === k ? (
                <div className="flex items-center gap-1.5">
                  <Button className="px-2 py-1 text-[11px]" onClick={() => setConfirmDel(null)}>
                    Cancelar
                  </Button>
                  <Button primary className="px-2 py-1 text-[11px]" onClick={() => void remove(k)}>
                    Quitar
                  </Button>
                </div>
              ) : (
                <button
                  type="button"
                  title="Quitar key"
                  aria-label={`Quitar key ${i + 1}`}
                  onClick={() => setConfirmDel(k)}
                  className="grid h-7 w-7 place-items-center rounded-md text-zinc-400 outline-none transition-colors hover:bg-[var(--ink-soft)] hover:text-zinc-700 focus-visible:ring-2 focus-visible:ring-[var(--accent-ring)] dark:hover:text-zinc-200"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <input
          className={input}
          type="password"
          placeholder={keys.length ? "Pega otra key (gsk_…)" : "Pega tu key (gsk_…)"}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setMsg(null);
          }}
          onKeyDown={(e) => e.key === "Enter" && void add()}
        />
        <Button primary disabled={busy || !draft.trim()} onClick={() => void add()}>
          <Plus size={12} /> {busy ? "Probando…" : "Agregar"}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div
          className={cn(
            "text-[11px]",
            msg
              ? msg.ok
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-rose-600 dark:text-rose-400"
              : "text-zinc-500 dark:text-zinc-400",
          )}
        >
          {msg
            ? msg.text
            : keys.length > 1
              ? `${active} de ${keys.length} keys disponibles · se reparten el trabajo y se saltan las que no tienen cuota.`
              : "Con 2 o 3 keys el bot funciona todo el día sin pausas."}
        </div>
        <button
          type="button"
          onClick={() => openUrl("https://console.groq.com/keys")}
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-zinc-600 underline-offset-2 hover:underline dark:text-zinc-300"
        >
          Obtener key <ArrowUpRight size={11} />
        </button>
      </div>
    </div>
  );
}

function FieldRow({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="py-2.5">
      <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">{title}</div>
      {description ? (
        <div className="mt-0.5 text-[11px] leading-snug text-zinc-500 dark:text-zinc-400">
          {description}
        </div>
      ) : null}
      <div className="mt-1.5">{children}</div>
    </div>
  );
}
function CommitInput({
  value,
  onCommit,
  type = "text",
  min,
  max,
  multiline,
  placeholder,
}: {
  value: string | number;
  onCommit(v: string): void;
  type?: string;
  min?: number;
  max?: number;
  multiline?: boolean;
  placeholder?: string;
}) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const commit = () => {
    if (v !== String(value)) onCommit(v);
  };
  return multiline ? (
    <textarea
      className={cn(input, "min-h-[56px] resize-y")}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
    />
  ) : (
    <input
      className={input}
      type={type}
      min={min}
      max={max}
      placeholder={placeholder}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

/** Moonly Stream · varios canales de Kick a la vez (es del farmeo, no del bot). */
export interface KickChannelsControl {
  value: number;
  watching: string[];
  onChange(value: number): void;
}

function KickChannelsSection({ control }: { control: KickChannelsControl }) {
  return (
    <SettingsSection
      id="kac-kick-channels"
      title="Varios canales (farmeo de Kick)"
      description="Ve a la vez varios canales de tu lista de Kick, sin pestañas, para sumar puntos en todos. El bot de Chat IA sigue escuchando solo un canal, con tu cuenta principal."
    >
      <div className="flex items-center gap-4 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">
            Canales a la vez
          </div>
          <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
            Los extra salen de tu lista de canales de Kick, en su orden. Más canales a la vez, más
            riesgo de que Kick limite la cuenta.
          </div>
        </div>
        <SelectControl
          label="Canales a la vez"
          value={String(control.value)}
          options={[
            { value: "1", label: "1 · solo el del farmeo" },
            { value: "2", label: "2 canales" },
            { value: "3", label: "3 canales" },
            { value: "4", label: "4 canales" },
          ]}
          onChange={(v) => control.onChange(Number(v))}
        />
      </div>
      {control.value > 1 ? (
        <div className="pb-2.5 text-[11px] text-zinc-500 dark:text-zinc-400" aria-live="polite">
          {control.watching.length
            ? `Viendo además: ${control.watching.join(", ")}`
            : "Ahora no hay más canales de tu lista en vivo."}
        </div>
      ) : null}
    </SettingsSection>
  );
}

export function ChatSettingsView({ kickChannels }: { kickChannels?: KickChannelsControl } = {}) {
  const bot = useChatBot();
  const { cfg } = bot;
  const [tab, setTab] = useState<"bot" | "ai" | "behavior">("bot");
  if (!bot.available) return <Unavailable />;
  if (!bot.ready) return null;
  const num = (k: keyof ChatConfig, floor: number) => (v: string) => {
    const n = Math.max(floor, Number(v) || floor);
    void bot.save({ [k]: n } as Partial<ChatConfig>);
  };
  return (
    <div className="space-y-2.5">
      <GlassTabs
        label="Secciones del bot"
        tabs={[
          { id: "bot", label: "Bot" },
          { id: "ai", label: "IA" },
          { id: "behavior", label: "Comportamiento" },
        ]}
        value={tab}
        onChange={(next) => setTab(next as typeof tab)}
      />
      {tab === "bot" ? (
        <>
          <StreamersSection bot={bot} />
          {kickChannels ? <KickChannelsSection control={kickChannels} /> : null}
          <ActionsSection bot={bot} />
        </>
      ) : null}
      {tab === "ai" ? (
        <SettingsSection
          id="kac-ai"
          title="Inteligencia artificial"
          description="Groq transcribe el live y escribe los comentarios."
        >
          <FieldRow
            title="API keys de Groq"
            description="Gratis. Agrega varias: se reparten el trabajo y, si una se queda sin cuota, el bot sigue con las demás."
          >
            <GroqKeysEditor bot={bot} />
          </FieldRow>
          <div className="flex items-center gap-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">
                Modelo
              </div>
              <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                Si se acaba su cuota, usa otro solo.
              </div>
            </div>
            <SelectControl
              label="Modelo"
              value={cfg.groqModel}
              options={[
                { value: "openai/gpt-oss-120b", label: "GPT-OSS 120B" },
                { value: "llama-3.3-70b-versatile", label: "Llama 3.3 70B" },
                { value: "llama-3.1-8b-instant", label: "Llama 3.1 8B · más cuota" },
              ]}
              onChange={(v) => void bot.save({ groqModel: v })}
            />
          </div>
        </SettingsSection>
      ) : null}

      {tab === "behavior" ? (
        <>
          <SettingsSection id="kac-behavior" title="Comportamiento">
            <div className="flex items-center gap-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-zinc-800 dark:text-zinc-100">
                  Envío
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  Automático con revisor de IA, o apruebas tú cada mensaje.
                </div>
              </div>
              <SelectControl
                label="Envío"
                value={cfg.mode}
                options={[
                  { value: "auto", label: "Automático" },
                  { value: "approve", label: "Aprobar yo" },
                ]}
                onChange={(v) => void bot.save({ mode: v })}
              />
            </div>
            <FieldRow
              title="Intervalo entre mensajes"
              description="En segundos. Mínimo 180 (1 mensaje cada 3 min)."
            >
              <div className="grid grid-cols-2 gap-2">
                <CommitInput
                  type="number"
                  min={MIN_GAP_S}
                  value={cfg.minInterval}
                  onCommit={num("minInterval", MIN_GAP_S)}
                />
                <CommitInput
                  type="number"
                  min={MIN_GAP_S}
                  value={cfg.maxInterval}
                  onCommit={num("maxInterval", MIN_GAP_S)}
                />
              </div>
            </FieldRow>
            <SettingRow
              title="Pausar si bajan los espectadores"
              description="Deja de escribir cuando el directo baja del mínimo y vuelve solo cuando lo supera (con margen, para no ir y venir)."
              checked={cfg.pauseLowViewers !== false}
              onChange={(v) => void bot.save({ pauseLowViewers: v })}
            />
            {cfg.pauseLowViewers !== false ? (
              <FieldRow
                title="Mínimo de espectadores"
                description={`Recomendado: ${DEFAULT_MIN_VIEWERS}.`}
              >
                <CommitInput
                  type="number"
                  min={0}
                  value={cfg.minViewers}
                  onCommit={num("minViewers", 0)}
                />
                {Number(cfg.minViewers) !== DEFAULT_MIN_VIEWERS ? (
                  <p
                    role="note"
                    className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-800 dark:bg-amber-500/10 dark:text-amber-300"
                  >
                    Cambiaste el valor recomendado: asumes la responsabilidad. En directos pequeños
                    los mensajes automáticos se notan más y es más fácil que te baneen.
                  </p>
                ) : null}
              </FieldRow>
            ) : null}
            <FieldRow title="Personalidad" description="Cómo habla el bot en el chat.">
              <CommitInput
                multiline
                value={cfg.persona}
                onCommit={(v) => void bot.save({ persona: v.trim() })}
              />
            </FieldRow>
            <SettingRow
              title="Bitácora"
              description="Guarda lo que se dice en cada live y escribe la historia de cada streamer. Todo queda en tu PC."
              checked={cfg.record !== false}
              onChange={(v) => void bot.save({ record: v })}
            />
          </SettingsSection>

          <SettingsSection id="kac-advanced" title="Avanzado">
            <FieldRow title="Idioma y estilo">
              <CommitInput
                multiline
                value={cfg.language}
                onCommit={(v) => void bot.save({ language: v.trim() })}
              />
            </FieldRow>
            <FieldRow
              title="Audio y latencia"
              description="Segundos de audio que escucha · tiempo máximo para responder."
            >
              <div className="grid grid-cols-2 gap-2">
                <CommitInput
                  type="number"
                  min={10}
                  max={45}
                  value={cfg.audioSeconds}
                  onCommit={num("audioSeconds", 10)}
                />
                <CommitInput
                  type="number"
                  min={2}
                  value={cfg.maxLatency}
                  onCommit={num("maxLatency", 2)}
                />
              </div>
            </FieldRow>
            <FieldRow title="Palabras prohibidas" description="Separadas por coma.">
              <CommitInput
                value={cfg.banned}
                onCommit={(v) => void bot.save({ banned: v.trim() })}
              />
            </FieldRow>
          </SettingsSection>
        </>
      ) : null}
    </div>
  );
}
