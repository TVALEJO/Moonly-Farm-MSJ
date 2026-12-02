import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  Settings2,
  ShieldCheck,
  Trash2,
  UserRound,
} from "lucide-react";
import type { Platform } from "@moonly-farm/shared/models";
import { PLATFORMS } from "./constants";
import { cn, Pill, Toggle } from "./primitives";
import { ProxyCard, type ProxyHostApi } from "./proxy";
import { QrCode } from "./qrCode";

// Moonly Stream · Multicuentas.
//
// Cada plataforma tiene su propia lista: la cuenta principal (la sesión del
// navegador, la única que usa el bot de Chat IA) y las secundarias, que farmean
// a la vez, sin pestañas, cada una con sus propios ajustes. "Configurar" abre
// todo el popup sobre esa cuenta.

export type AccountLoginStatus =
  | { status: "idle" }
  | {
      status: "waiting";
      platform: Platform;
      verificationUrl: string;
      userCode: string;
      expiresAt: number;
    }
  | { status: "done"; platform: Platform; login: string }
  | { status: "error"; platform: Platform; error: string };

export interface AccountSummaryView {
  id: string;
  platform: Platform;
  login: string;
  displayName: string;
  addedAt: string;
  needsLogin: boolean;
  farming: boolean;
  auth?: string;
  watching?: string;
  extraChannels: string[];
}

export interface AccountsListingView {
  principal: Record<Platform, { login?: string }>;
  accounts: AccountSummaryView[];
}

/** El popup activo sobre una cuenta secundaria (sus ajustes, su cola, su estado). */
export interface AccountScope {
  id: string;
  platform: Platform;
  login: string;
}

/** Lo que el anfitrión (la extensión) ofrece para gestionar cuentas. */
export interface AccountsHostApi {
  list(): Promise<AccountsListingView>;
  startLogin(platform: Platform): Promise<AccountLoginStatus>;
  loginStatus(): Promise<AccountLoginStatus>;
  cancelLogin(): Promise<AccountLoginStatus>;
  remove(id: string): Promise<AccountsListingView>;
  setFarming(id: string, enabled: boolean): Promise<AccountsListingView>;
  /** Cambia el popup a esa cuenta (null = la principal). */
  openScope(scope: AccountScope | null): void;
  scope?: AccountScope;
  /** Proxy residencial (solo Chrome). */
  proxy?: ProxyHostApi;
  /**
   * Filtro de cuenta de Actividad (solo en la cuenta principal): undefined =
   * todas, "" = solo la principal, "nombre" = esa cuenta secundaria.
   */
  activityAccount?: string;
  setActivityAccount?(account: string | undefined): void;
}

const PLATFORM_ORDER: Platform[] = ["twitch", "kick"];

const AUTH_LABEL: Record<string, string> = {
  healthy: "Sesión correcta",
  missing: "Sin sesión",
  expired: "Sesión caducada",
  rejected: "Sesión rechazada",
  unknown: "Comprobando…",
};

function statusLine(account: AccountSummaryView): {
  text: string;
  tone: "live" | "muted" | "warning";
} {
  if (account.needsLogin) return { text: "Hay que volver a añadirla", tone: "warning" };
  if (!account.farming) return { text: "Pausada", tone: "muted" };
  if (account.auth && account.auth !== "healthy" && account.auth !== "unknown")
    return { text: AUTH_LABEL[account.auth] ?? account.auth, tone: "warning" };
  if (account.watching) {
    const extra = account.extraChannels.length;
    return {
      text: `Viendo ${account.watching}${extra ? ` +${extra} canal${extra === 1 ? "" : "es"}` : ""}`,
      tone: "live",
    };
  }
  return { text: "Farmeando · buscando canal", tone: "muted" };
}

function PlatformSwitch({
  value,
  counts,
  onChange,
}: {
  value: Platform;
  counts: Record<Platform, number>;
  onChange(platform: Platform): void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Plataforma"
      className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-white/[0.04]"
    >
      {PLATFORM_ORDER.map((platform) => {
        const selected = value === platform;
        return (
          <button
            key={platform}
            type="button"
            role="tab"
            aria-selected={selected}
            data-accounts-platform={platform}
            onClick={() => onChange(platform)}
            className={cn(
              "flex items-center justify-center gap-2 rounded-lg px-3 py-1.5 text-[12px] font-semibold outline-none transition-[background-color,color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-pink-400/60",
              selected
                ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-white"
                : "text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100",
            )}
          >
            <span
              aria-hidden
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: PLATFORMS[platform].color }}
            />
            {PLATFORMS[platform].label}
            <span className="font-mono text-[10.5px] text-zinc-400 tabular">
              {counts[platform]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Avatar({ name, platform }: { name: string; platform: Platform }) {
  return (
    <span
      aria-hidden
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[12px] font-bold text-white"
      style={{
        background: `linear-gradient(135deg, ${PLATFORMS[platform].color}, ${PLATFORMS[platform].color}99)`,
        color: platform === "kick" ? "#0b0b0b" : "#fff",
      }}
    >
      {(name[0] ?? "?").toUpperCase()}
    </span>
  );
}

function PrincipalCard({
  platform,
  login,
  active,
  onOpen,
}: {
  platform: Platform;
  login?: string;
  active: boolean;
  onOpen(): void;
}) {
  return (
    <div
      data-account="principal"
      className={cn(
        "flex items-center gap-3 rounded-2xl border bg-white p-3 dark:bg-zinc-900",
        active
          ? "border-pink-400/60 ring-1 ring-pink-400/30"
          : "border-zinc-200 dark:border-white/[0.07]",
      )}
    >
      <Avatar name={login ?? "?"} platform={platform} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[12.5px] font-semibold text-zinc-900 dark:text-zinc-50">
            {login ? `@${login}` : "Sin sesión en el navegador"}
          </span>
          <Pill tone="accent">Principal</Pill>
        </div>
        <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
          La sesión del navegador. Es la única que usa el bot de Chat IA.
        </div>
      </div>
      <button
        type="button"
        onClick={onOpen}
        disabled={active}
        className="rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold text-pink-600 outline-none hover:bg-pink-50 focus-visible:ring-2 focus-visible:ring-pink-400/60 disabled:cursor-default disabled:text-zinc-400 disabled:hover:bg-transparent dark:text-pink-300 dark:hover:bg-white/[0.06]"
      >
        {active ? "Activa" : "Ver"}
      </button>
    </div>
  );
}

function AccountCard({
  account,
  active,
  busy,
  onToggle,
  onOpen,
  onRemove,
}: {
  account: AccountSummaryView;
  active: boolean;
  busy: boolean;
  onToggle(enabled: boolean): void;
  onOpen(): void;
  onRemove(): void;
}) {
  const [confirming, setConfirming] = useState(false);
  const status = statusLine(account);
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
      data-account={account.id}
      className={cn(
        "rounded-2xl border bg-white p-3 dark:bg-zinc-900",
        active
          ? "border-pink-400/60 ring-1 ring-pink-400/30"
          : "border-zinc-200 dark:border-white/[0.07]",
      )}
    >
      <div className="flex items-center gap-3">
        <Avatar name={account.displayName} platform={account.platform} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12.5px] font-semibold text-zinc-900 dark:text-zinc-50">
            @{account.displayName}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
            <span
              aria-hidden
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                status.tone === "live"
                  ? "bg-emerald-500"
                  : status.tone === "warning"
                    ? "bg-amber-500"
                    : "bg-zinc-400",
              )}
            />
            <span
              className={
                status.tone === "warning"
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-zinc-500 dark:text-zinc-400"
              }
            >
              {status.text}
            </span>
          </div>
        </div>
        <Toggle
          checked={account.farming}
          disabled={busy || account.needsLogin}
          onChange={onToggle}
          label={`Farmear con @${account.displayName}`}
          size="sm"
        />
      </div>
      <div className="mt-2.5 flex items-center gap-1.5">
        <button
          type="button"
          onClick={onOpen}
          disabled={account.needsLogin || active}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-700 outline-none hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-pink-400/60 disabled:opacity-50 dark:bg-white/[0.06] dark:text-zinc-200 dark:hover:bg-white/[0.1]"
        >
          <Settings2 size={13} />
          {active ? "Configurando" : "Configurar"}
        </button>
        <div className="flex-1" />
        {confirming ? (
          <>
            <span className="text-[11px] text-zinc-500">¿Quitar?</span>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-lg px-2 py-1.5 text-[11.5px] font-semibold text-zinc-500 outline-none hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-pink-400/60 dark:hover:bg-white/[0.06]"
            >
              No
            </button>
            <button
              type="button"
              onClick={onRemove}
              disabled={busy}
              className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11.5px] font-semibold text-white outline-none hover:bg-rose-700 focus-visible:ring-2 focus-visible:ring-rose-400/60 disabled:opacity-60"
            >
              Sí, quitar
            </button>
          </>
        ) : (
          <button
            type="button"
            aria-label={`Quitar @${account.displayName}`}
            onClick={() => setConfirming(true)}
            className="grid h-7 w-7 place-items-center rounded-lg text-zinc-400 outline-none hover:bg-rose-50 hover:text-rose-600 focus-visible:ring-2 focus-visible:ring-pink-400/60 dark:hover:bg-rose-500/10"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
    </motion.div>
  );
}

function useCountdown(expiresAt: number | undefined): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!expiresAt) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  if (!expiresAt) return "";
  const left = Math.max(0, Math.round((expiresAt - now) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

function LoginPanel({
  platform,
  status,
  onCancel,
  onRetry,
  openLink,
  copy,
}: {
  platform: Platform;
  status: AccountLoginStatus;
  onCancel(): void;
  onRetry(): void;
  openLink(url: string): void;
  copy(text: string): Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const waiting = status.status === "waiting" ? status : undefined;
  const countdown = useCountdown(waiting?.expiresAt);
  const label = PLATFORMS[platform].label;
  return (
    <div
      data-account-login
      className="rounded-2xl border border-pink-300/50 bg-gradient-to-b from-pink-50 to-white p-3.5 dark:border-pink-400/20 dark:from-pink-500/[0.06] dark:to-zinc-900"
    >
      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-zinc-900 dark:text-zinc-50">
        <KeyRound size={14} className="text-pink-500" />
        Añadir cuenta de {label}
      </div>
      <div aria-live="polite">
        {status.status === "idle" || (status.status === "waiting" && !waiting) ? (
          <div className="mt-3 flex items-center gap-2 text-[11.5px] text-zinc-500">
            <Loader2 size={13} className="animate-spin" /> Generando código…
          </div>
        ) : null}
        {waiting ? (
          <>
            <ol className="mt-2 list-decimal space-y-1 ps-4 text-[11.5px] leading-snug text-zinc-600 dark:text-zinc-300">
              {platform === "kick" ? (
                <>
                  <li>
                    Escanea el QR (o abre el enlace) en tu <b>móvil</b>, en la app de Kick con la{" "}
                    <b>otra</b> cuenta.
                  </li>
                  <li>Confirma que el código coincide.</li>
                </>
              ) : (
                <>
                  <li>
                    Abre el enlace con la <b>otra</b> cuenta (en el móvil o en una ventana de
                    incógnito, así no cierras tu sesión principal).
                  </li>
                  <li>Escribe el código y autoriza.</li>
                </>
              )}
            </ol>
            {platform === "kick" ? (
              <div className="mt-3 flex items-center gap-3 rounded-xl bg-white p-2.5 ring-1 ring-zinc-200 dark:bg-zinc-950 dark:ring-white/[0.08]">
                <QrCode
                  value={waiting.verificationUrl}
                  label="Código QR para aprobar la cuenta desde el móvil"
                />
                <p className="text-[11px] leading-snug text-zinc-600 dark:text-zinc-300">
                  Escanéalo con la <b>cámara del móvil</b>: se abre en la app de Kick, donde tienes
                  que estar con la <b>otra</b> cuenta.
                </p>
              </div>
            ) : null}
            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2.5 ring-1 ring-zinc-200 dark:bg-zinc-950 dark:ring-white/[0.08]">
              <span className="font-mono text-[22px] font-bold tracking-[0.18em] text-zinc-900 dark:text-white">
                {waiting.userCode}
              </span>
              <span className="text-end text-[10.5px] text-zinc-500">
                Caduca en
                <br />
                <span className="font-mono text-[12px] font-semibold text-zinc-700 dark:text-zinc-200">
                  {countdown}
                </span>
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => openLink(waiting.verificationUrl)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-pink-600 px-2.5 py-1.5 text-[11.5px] font-semibold text-white outline-none hover:bg-pink-700 focus-visible:ring-2 focus-visible:ring-pink-400/60"
              >
                <ExternalLink size={13} /> Abrir enlace
              </button>
              <button
                type="button"
                onClick={() =>
                  void copy(waiting.verificationUrl).then((ok) => {
                    setCopied(ok);
                    if (ok) setTimeout(() => setCopied(false), 1800);
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-700 outline-none hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-pink-400/60 dark:bg-white/[0.06] dark:text-zinc-200"
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}{" "}
                {copied ? "Copiado" : "Copiar enlace"}
              </button>
              <div className="flex-1" />
              <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
                <Loader2 size={12} className="animate-spin" /> Esperando…
              </span>
            </div>
            {platform === "kick" ? (
              <p className="mt-2 text-[10.5px] leading-snug text-zinc-500">
                ¿Sin cámara? Copia el enlace y envíalo a tu móvil (por ejemplo, a tu propio chat).
                Kick no tiene página para aprobarlo desde el ordenador.
              </p>
            ) : null}
          </>
        ) : null}
        {status.status === "error" ? (
          <div className="mt-2.5 rounded-xl bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
            {status.error}
          </div>
        ) : null}
      </div>
      <div className="mt-3 flex justify-end gap-1.5">
        {status.status === "error" ? (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg bg-pink-600 px-2.5 py-1.5 text-[11.5px] font-semibold text-white outline-none hover:bg-pink-700 focus-visible:ring-2 focus-visible:ring-pink-400/60"
          >
            Generar otro código
          </button>
        ) : null}
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold text-zinc-500 outline-none hover:bg-zinc-100 focus-visible:ring-2 focus-visible:ring-pink-400/60 dark:hover:bg-white/[0.06]"
        >
          {status.status === "error" ? "Cerrar" : "Cancelar"}
        </button>
      </div>
    </div>
  );
}

export function AccountsView({
  api,
  initialPlatform,
  openLink,
  copy,
}: {
  api: AccountsHostApi;
  initialPlatform: Platform;
  openLink(url: string): void;
  copy(text: string): Promise<boolean>;
}): React.ReactElement {
  const [platform, setPlatform] = useState<Platform>(api.scope?.platform ?? initialPlatform);
  const [listing, setListing] = useState<AccountsListingView | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [login, setLogin] = useState<AccountLoginStatus | undefined>();
  const [toast, setToast] = useState<string | undefined>();
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const next = await api.list();
      if (!mounted.current) return;
      setListing(next);
      setLoadError(undefined);
    } catch {
      if (mounted.current) setLoadError("No se pudieron cargar las cuentas.");
    }
  }, [api]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    // Si había un inicio de sesión a medias (el popup se cerró), se retoma.
    void api.loginStatus().then((s) => {
      if (mounted.current && s.status === "waiting") {
        setLogin(s);
        setPlatform(s.platform);
      }
    });
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, [api, refresh]);

  // Mientras se espera la aprobación, pregunta el estado cada 2 s.
  useEffect(() => {
    if (login?.status !== "waiting") return undefined;
    const timer = setInterval(() => {
      void api.loginStatus().then((s) => {
        if (!mounted.current) return;
        setLogin(s);
        if (s.status === "done") {
          setToast(`Cuenta @${s.login} añadida`);
          setLogin(undefined);
          void refresh();
          setTimeout(() => mounted.current && setToast(undefined), 2600);
        }
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [api, login?.status, refresh]);

  async function start(): Promise<void> {
    setLogin({ status: "idle" });
    try {
      setLogin(await api.startLogin(platform));
    } catch (error) {
      setLogin({
        status: "error",
        platform,
        error:
          error instanceof Error && error.message ? error.message : "No se pudo generar el código.",
      });
    }
  }

  async function act(id: string, run: () => Promise<AccountsListingView>): Promise<void> {
    setBusy(id);
    try {
      setListing(await run());
    } catch {
      setToast("No se pudo completar la acción.");
      setTimeout(() => mounted.current && setToast(undefined), 2600);
    } finally {
      if (mounted.current) setBusy(undefined);
    }
  }

  const counts: Record<Platform, number> = {
    twitch: listing?.accounts.filter((a) => a.platform === "twitch").length ?? 0,
    kick: listing?.accounts.filter((a) => a.platform === "kick").length ?? 0,
  };
  const accounts = listing?.accounts.filter((a) => a.platform === platform) ?? [];

  return (
    <div data-accounts-view className="space-y-2.5">
      <PlatformSwitch value={platform} counts={counts} onChange={(p) => setPlatform(p)} />

      {loadError ? (
        <div className="rounded-xl bg-rose-50 px-3 py-2 text-[11.5px] text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
          {loadError}{" "}
          <button type="button" className="font-semibold underline" onClick={() => void refresh()}>
            Reintentar
          </button>
        </div>
      ) : null}

      {!listing && !loadError ? (
        <div className="space-y-2" aria-busy="true">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="h-[62px] animate-pulse rounded-2xl bg-zinc-200/60 dark:bg-white/[0.04]"
            />
          ))}
        </div>
      ) : null}

      {listing ? (
        <>
          <PrincipalCard
            platform={platform}
            login={listing.principal[platform]?.login}
            active={!api.scope}
            onOpen={() => api.openScope(null)}
          />
          <AnimatePresence initial={false}>
            {accounts.map((account) => (
              <AccountCard
                key={account.id}
                account={account}
                active={api.scope?.id === account.id}
                busy={busy === account.id}
                onToggle={(enabled) =>
                  void act(account.id, () => api.setFarming(account.id, enabled))
                }
                onOpen={() =>
                  api.openScope({
                    id: account.id,
                    platform: account.platform,
                    login: account.login,
                  })
                }
                onRemove={() => {
                  if (api.scope?.id === account.id) api.openScope(null);
                  void act(account.id, () => api.remove(account.id));
                }}
              />
            ))}
          </AnimatePresence>
          {accounts.length === 0 && !login ? (
            <div className="grid place-items-center gap-1 rounded-2xl border border-dashed border-zinc-300 px-4 py-5 text-center dark:border-zinc-700">
              <UserRound size={18} className="text-zinc-400" />
              <div className="text-[12px] font-semibold text-zinc-600 dark:text-zinc-300">
                Aún no hay cuentas extra de {PLATFORMS[platform].label}
              </div>
              <div className="max-w-[300px] text-[11px] text-zinc-500">
                Cada cuenta que añadas farmea a la vez que la principal, con sus propios canales y
                juegos.
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {login ? (
        <LoginPanel
          platform={login.status === "idle" ? platform : login.platform}
          status={login}
          openLink={openLink}
          copy={copy}
          onRetry={() => void start()}
          onCancel={() => {
            setLogin(undefined);
            void api.cancelLogin();
          }}
        />
      ) : listing ? (
        <button
          type="button"
          data-accounts-add
          onClick={() => void start()}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-pink-300 py-2.5 text-[12px] font-semibold text-pink-600 outline-none transition-colors hover:bg-pink-50 focus-visible:ring-2 focus-visible:ring-pink-400/60 dark:border-pink-400/30 dark:text-pink-300 dark:hover:bg-pink-500/[0.06]"
        >
          <Plus size={14} /> Añadir cuenta de {PLATFORMS[platform].label}
        </button>
      ) : null}

      {api.proxy && listing ? <ProxyCard api={api.proxy} /> : null}

      <p className="flex items-start gap-1.5 px-1 text-[10.5px] leading-snug text-zinc-500">
        <ShieldCheck size={12} className="mt-px shrink-0 text-emerald-500" />
        Los accesos de las cuentas extra se guardan cifrados solo en este navegador y no se suben a
        tu cuenta de Google. Farmean sin pestañas, así que no usan el bot de Chat IA.
      </p>

      <AnimatePresence>
        {toast ? (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-full bg-zinc-900 px-3.5 py-1.5 text-[11.5px] font-semibold text-white shadow-lg dark:bg-white dark:text-zinc-900"
          >
            {toast}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** Franja que avisa de que el popup está mostrando una cuenta secundaria. */
export function AccountScopeBanner({
  scope,
  onExit,
}: {
  scope: AccountScope;
  onExit(): void;
}): React.ReactElement {
  return (
    <div
      data-account-scope={scope.id}
      className="mx-3 mt-2 flex items-center gap-2 rounded-xl px-3 py-1.5 text-[11.5px] font-semibold"
      style={{
        backgroundColor: `${PLATFORMS[scope.platform].color}1f`,
        boxShadow: `inset 0 0 0 1px ${PLATFORMS[scope.platform].color}55`,
      }}
    >
      <UserRound size={13} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-100">
        Cuenta @{scope.login} · {PLATFORMS[scope.platform].label}
      </span>
      <button
        type="button"
        onClick={onExit}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-0.5 text-zinc-600 outline-none hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-pink-400/60 dark:text-zinc-300 dark:hover:bg-white/10"
      >
        <ArrowLeft size={12} /> Principal
      </button>
    </div>
  );
}

/** Fichas para ver la Actividad de todas las cuentas, solo la principal o una extra. */
export function ActivityAccountFilter({
  api,
  platform,
}: {
  api: AccountsHostApi;
  platform: Platform;
}): React.ReactElement | null {
  const [logins, setLogins] = useState<string[] | undefined>();
  useEffect(() => {
    let live = true;
    void api
      .list()
      .then((listing) => {
        if (live)
          setLogins(listing.accounts.filter((a) => a.platform === platform).map((a) => a.login));
      })
      .catch(() => live && setLogins([]));
    return () => {
      live = false;
    };
  }, [api, platform]);
  const set = api.setActivityAccount;
  // Sin cuentas extra (y sin un filtro puesto) no hay nada que elegir.
  if (!set || !logins || (logins.length === 0 && api.activityAccount === undefined)) return null;
  const options: Array<{ value: string | undefined; label: string }> = [
    { value: undefined, label: "Todas" },
    { value: "", label: "Principal" },
    ...logins.map((login) => ({ value: login, label: `@${login}` })),
  ];
  return (
    <div
      data-activity-account-filter
      role="radiogroup"
      aria-label="Cuenta"
      className="mb-2 flex flex-wrap gap-1"
    >
      {options.map((option) => {
        const active = api.activityAccount === option.value;
        return (
          <button
            key={option.value ?? "*"}
            type="button"
            role="radio"
            aria-checked={active}
            data-activity-account={option.value ?? "*"}
            onClick={() => !active && set(option.value)}
            className={cn(
              "rounded-full px-2.5 py-1 text-[10.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-pink-400/60",
              active
                ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-white/[0.06] dark:text-zinc-300",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
