import type React from "react";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Globe2, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import type { Platform } from "@moonly-farm/shared/models";
import { cn, Pill, Toggle } from "./primitives";

// Moonly Stream · Proxy residencial (Colombia). La tarjeta vive en Multicuentas.
// Las credenciales se escriben aquí y van directo a la bóveda cifrada de la
// extensión: la contraseña nunca vuelve al popup.

export type ProxySchemeView = "http" | "https" | "socks5";
export type ProxyProviderView = "custom" | "brightdata" | "oxylabs" | "decodo" | "iproyal";

export interface ProxyConfigView {
  enabled: boolean;
  provider: ProxyProviderView;
  scheme: ProxySchemeView;
  host: string;
  port: number;
  country: string;
  platforms: Record<Platform, boolean>;
}

export interface ProxyProviderInfo {
  label: string;
  scheme: ProxySchemeView;
  host: string;
  port: number;
  hint: string;
}

export interface ProxyStatusView {
  supported: boolean;
  /** Plantillas de cada proveedor (vienen de la extensión). */
  providers: Record<ProxyProviderView, ProxyProviderInfo>;
  config: ProxyConfigView;
  hasCredentials: boolean;
  blockedByOther: boolean;
  applied: boolean;
  error?: string;
}

export type ProxyTestView =
  | { ok: true; ip: string; country?: string; ms: number; countryMatches: boolean }
  | { ok: false; error: string };

export interface ProxyHostApi {
  get(): Promise<ProxyStatusView>;
  save(
    config: ProxyConfigView,
    credentials?: { username: string; password: string },
  ): Promise<ProxyStatusView>;
  test(): Promise<ProxyTestView>;
  clearCredentials(): Promise<ProxyStatusView>;
}

const inputClass =
  "w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[12px] text-zinc-900 outline-none placeholder:text-zinc-400 focus-visible:border-pink-400 focus-visible:ring-2 focus-visible:ring-pink-400/30 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100";

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: (id: string) => React.ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("space-y-1", className)}>
      <label htmlFor={id} className="block text-[10.5px] font-semibold text-zinc-500">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

export function ProxyCard({ api }: { api: ProxyHostApi }): React.ReactElement | null {
  const [status, setStatus] = useState<ProxyStatusView | undefined>();
  const [draft, setDraft] = useState<ProxyConfigView | undefined>();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | undefined>();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | undefined>();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    void api
      .get()
      .then((s) => {
        if (!mounted.current) return;
        setStatus(s);
        setDraft(s.config);
      })
      .catch(() => undefined);
    return () => {
      mounted.current = false;
    };
  }, [api]);

  if (!status || !draft) return null;
  if (!status.supported) return null;

  const update = (patch: Partial<ProxyConfigView>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const providers = status.providers;
  const provider = providers[draft.provider];
  const socksWithAuth =
    draft.scheme === "socks5" && (status.hasCredentials || Boolean(username && password));
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(status.config) || Boolean(username || password);

  async function save(nextDraft = draft): Promise<ProxyStatusView | undefined> {
    if (!nextDraft) return undefined;
    setBusy("save");
    setMessage(undefined);
    try {
      const next = await api.save(
        nextDraft,
        username && password ? { username: username.trim(), password } : undefined,
      );
      if (!mounted.current) return next;
      setStatus(next);
      setDraft(next.config);
      if (next.error) setMessage({ tone: "error", text: next.error });
      else {
        setUsername("");
        setPassword("");
        setMessage({ tone: "ok", text: "Guardado." });
      }
      return next;
    } catch {
      if (mounted.current) setMessage({ tone: "error", text: "No se pudo guardar." });
      return undefined;
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  }

  async function test(): Promise<void> {
    if (dirty) {
      const saved = await save();
      if (!saved || saved.error) return;
    }
    setBusy("test");
    setMessage(undefined);
    try {
      const result = await api.test();
      if (!mounted.current) return;
      setMessage(
        result.ok
          ? {
              tone: result.countryMatches ? "ok" : "error",
              text: `Salida: ${result.ip}${result.country ? ` (${result.country})` : ""} · ${result.ms} ms${
                result.countryMatches ? "" : " · no es el país elegido"
              }`,
            }
          : { tone: "error", text: result.error },
      );
    } catch {
      if (mounted.current) setMessage({ tone: "error", text: "No se pudo probar el proxy." });
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  }

  const stateLabel = status.blockedByOther ? (
    <Pill tone="danger">Bloqueado</Pill>
  ) : status.config.enabled && status.applied ? (
    <Pill tone="live">Activo · {status.config.country.toUpperCase()}</Pill>
  ) : (
    <Pill>Apagado</Pill>
  );

  return (
    <section
      data-proxy-card
      className="rounded-2xl border border-zinc-200 bg-white dark:border-white/[0.07] dark:bg-zinc-900"
    >
      <div className="flex items-center gap-3 p-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-pink-500/10 text-pink-600 dark:text-pink-300">
          <Globe2 size={15} />
        </span>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-pink-400/60"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] font-semibold text-zinc-900 dark:text-zinc-50">
              Proxy residencial
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
              {stateLabel}
              <span className="truncate">
                {status.config.host
                  ? `${status.config.host}:${status.config.port}`
                  : "Sin configurar"}
              </span>
            </span>
          </span>
          <ChevronDown
            size={15}
            className={cn("shrink-0 text-zinc-400 transition-transform", open && "rotate-180")}
          />
        </button>
        <Toggle
          checked={status.config.enabled}
          disabled={busy !== undefined || !status.config.host}
          onChange={(enabled) => {
            const next = { ...status.config, enabled };
            setDraft(next);
            void save(next);
          }}
          label="Usar proxy residencial"
          size="sm"
        />
      </div>

      {open ? (
        <div className="space-y-2.5 border-t border-zinc-100 p-3 dark:border-white/[0.05]">
          <Field label="Proveedor">
            {(id) => (
              <select
                id={id}
                value={draft.provider}
                onChange={(e) => {
                  const next = providers[e.target.value as ProxyProviderView];
                  update({
                    provider: e.target.value as ProxyProviderView,
                    scheme: next.scheme,
                    ...(next.host ? { host: next.host, port: next.port } : {}),
                  });
                }}
                className={inputClass}
              >
                {(Object.keys(providers) as ProxyProviderView[]).map((p) => (
                  <option key={p} value={p}>
                    {providers[p].label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <p className="text-[10.5px] leading-snug text-zinc-500">{provider?.hint}</p>

          <div className="grid grid-cols-[88px_1fr_76px] gap-2">
            <Field label="Tipo">
              {(id) => (
                <select
                  id={id}
                  value={draft.scheme}
                  onChange={(e) => update({ scheme: e.target.value as ProxySchemeView })}
                  className={inputClass}
                >
                  <option value="http">HTTP</option>
                  <option value="https">HTTPS</option>
                  <option value="socks5">SOCKS5</option>
                </select>
              )}
            </Field>
            <Field label="Host">
              {(id) => (
                <input
                  id={id}
                  value={draft.host}
                  onChange={(e) => update({ host: e.target.value.trim() })}
                  placeholder="proxy.proveedor.com"
                  autoComplete="off"
                  spellCheck={false}
                  className={inputClass}
                />
              )}
            </Field>
            <Field label="Puerto">
              {(id) => (
                <input
                  id={id}
                  inputMode="numeric"
                  value={String(draft.port)}
                  onChange={(e) => update({ port: Number(e.target.value.replace(/\D/g, "")) || 0 })}
                  className={inputClass}
                />
              )}
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Field label="Usuario">
              {(id) => (
                <input
                  id={id}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={status.hasCredentials ? "Guardado (escribe para cambiar)" : ""}
                  autoComplete="off"
                  spellCheck={false}
                  className={inputClass}
                />
              )}
            </Field>
            <Field label="Contraseña">
              {(id) => (
                <input
                  id={id}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={status.hasCredentials ? "••••••••" : ""}
                  autoComplete="new-password"
                  className={inputClass}
                />
              )}
            </Field>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Field label="País" className="w-16">
              {(id) => (
                <input
                  id={id}
                  value={draft.country.toUpperCase()}
                  maxLength={2}
                  onChange={(e) => update({ country: e.target.value.toLowerCase() })}
                  className={cn(inputClass, "uppercase")}
                />
              )}
            </Field>
            <fieldset className="space-y-1">
              <legend className="text-[10.5px] font-semibold text-zinc-500">Usar en</legend>
              <div className="flex gap-3 pt-1">
                {(["twitch", "kick"] as Platform[]).map((p) => (
                  <label
                    key={p}
                    className="flex items-center gap-1.5 text-[11.5px] text-zinc-700 dark:text-zinc-300"
                  >
                    <input
                      type="checkbox"
                      checked={draft.platforms[p]}
                      onChange={(e) =>
                        update({ platforms: { ...draft.platforms, [p]: e.target.checked } })
                      }
                      className="accent-pink-600"
                    />
                    {p === "twitch" ? "Twitch" : "Kick"}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          {socksWithAuth ? (
            <p className="flex items-start gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-700 dark:text-amber-300">
              <TriangleAlert size={12} className="mt-px shrink-0" />
              Chrome no admite usuario y contraseña con SOCKS5: usa HTTP o HTTPS.
            </p>
          ) : null}

          {message ? (
            <p
              role="status"
              data-proxy-message
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-[11px]",
                message.tone === "ok"
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
              )}
            >
              {message.text}
            </p>
          ) : status.error ? (
            <p className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-700 dark:text-rose-300">
              {status.error}
            </p>
          ) : null}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-proxy-save
              disabled={busy !== undefined || !dirty || socksWithAuth}
              onClick={() => void save()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-pink-600 px-3 py-1.5 text-[11.5px] font-semibold text-white outline-none hover:bg-pink-700 focus-visible:ring-2 focus-visible:ring-pink-400/60 disabled:opacity-50"
            >
              {busy === "save" ? <Loader2 size={12} className="animate-spin" /> : null}
              Guardar
            </button>
            <button
              type="button"
              data-proxy-test
              disabled={busy !== undefined || !draft.host || socksWithAuth}
              onClick={() => void test()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-700 outline-none hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-pink-400/60 disabled:opacity-50 dark:bg-white/[0.06] dark:text-zinc-200"
            >
              {busy === "test" ? <Loader2 size={12} className="animate-spin" /> : null}
              Probar conexión
            </button>
            <div className="flex-1" />
            {status.hasCredentials ? (
              <button
                type="button"
                onClick={() =>
                  void api.clearCredentials().then((s) => mounted.current && setStatus(s))
                }
                className="rounded-lg px-2 py-1.5 text-[11px] font-semibold text-zinc-500 outline-none hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-pink-400/60 dark:hover:bg-white/[0.06]"
              >
                Borrar acceso
              </button>
            ) : null}
          </div>

          <p className="flex items-start gap-1.5 text-[10.5px] leading-snug text-zinc-500">
            <ShieldCheck size={12} className="mt-px shrink-0 text-emerald-500" />
            Solo Twitch y Kick van por el proxy; el resto de tu navegación, no. Es uno para todo el
            navegador: la cuenta principal y las extra de una plataforma salen por la misma IP. Si
            el proxy cae, esas webs no cargan (tu IP real no se filtra). La contraseña se guarda
            cifrada y no se sube a tu cuenta de Google.
          </p>
        </div>
      ) : null}
    </section>
  );
}
