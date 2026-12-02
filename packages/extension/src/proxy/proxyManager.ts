import type { SecretVault } from "../accounts/vault";
import {
  buildPacScript,
  normalizeProxyConfig,
  parseCloudflareTrace,
  PROXY_CONFIG_KEY,
  PROXY_PROVIDERS,
  PROXY_TEST_URL,
  PROXY_VAULT_ID,
  proxyAuth,
  type ProxyConfig,
  type ProxyCredentials,
} from "./proxyConfig";

// Moonly Stream · aplica el proxy residencial con chrome.proxy (script PAC) y
// responde a la autenticación del proxy con webRequest.onAuthRequired. Solo
// Chrome: Firefox usa otra API (proxy.onRequest) y no se ofrece ahí.
//
// Las credenciales viven cifradas en la bóveda (como los tokens de las cuentas)
// y nunca salen en un mensaje, un log ni el respaldo de Google.

export type ProxyMessage =
  | { type: "proxy:get" }
  | {
      type: "proxy:save";
      config: unknown;
      credentials?: { username?: unknown; password?: unknown };
    }
  | { type: "proxy:test" }
  | { type: "proxy:clearCredentials" };

export function isProxyMessage(message: unknown): message is ProxyMessage {
  const type = (message as { type?: unknown } | undefined)?.type;
  return typeof type === "string" && type.startsWith("proxy:");
}

export interface ProxyProviderInfo {
  label: string;
  scheme: ProxyConfig["scheme"];
  host: string;
  port: number;
  hint: string;
}

export interface ProxyStatusView {
  supported: boolean;
  providers: Record<ProxyConfig["provider"], ProxyProviderInfo>;
  config: ProxyConfig;
  hasCredentials: boolean;
  /** Otra extensión manda sobre el proxy de Chrome: el nuestro no se puede aplicar. */
  blockedByOther: boolean;
  applied: boolean;
  error?: string;
}

export type ProxyTestResult =
  | { ok: true; ip: string; country?: string; ms: number; countryMatches: boolean }
  | { ok: false; error: string };

interface ChromeSetting {
  get(details: { incognito?: boolean }): Promise<{ levelOfControl: string }>;
  set(details: { value: unknown; scope?: "regular" }): Promise<void>;
  clear(details: { scope?: "regular" }): Promise<void>;
}

export interface ProxyManagerDeps {
  storage: {
    get(keys: string): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
  };
  vault: Pick<SecretVault, "get" | "put" | "remove">;
  /** chrome.proxy.settings, o undefined si el navegador no lo tiene (Firefox). */
  proxySettings: ChromeSetting | undefined;
  fetch: typeof fetch;
  now?: () => number;
}

const MAX_AUTH_ATTEMPTS = 2;

const PROVIDER_INFO = Object.fromEntries(
  Object.entries(PROXY_PROVIDERS).map(([id, p]) => [
    id,
    { label: p.label, scheme: p.scheme, host: p.host, port: p.port, hint: p.hint },
  ]),
) as Record<ProxyConfig["provider"], ProxyProviderInfo>;

export function createProxyManager(deps: ProxyManagerDeps) {
  const now = deps.now ?? (() => Date.now());
  let credentials: Promise<ProxyCredentials | undefined> | undefined;
  let lastError: string | undefined;
  let applied = false;
  const attempts = new Map<string, number>();

  async function loadConfig(): Promise<ProxyConfig> {
    return normalizeProxyConfig((await deps.storage.get(PROXY_CONFIG_KEY))[PROXY_CONFIG_KEY]);
  }

  function loadCredentials(): Promise<ProxyCredentials | undefined> {
    credentials ??= deps.vault
      .get(PROXY_VAULT_ID)
      .then((raw) => {
        if (!raw) return undefined;
        const parsed = JSON.parse(raw) as Partial<ProxyCredentials>;
        return typeof parsed.username === "string" && typeof parsed.password === "string"
          ? { username: parsed.username, password: parsed.password }
          : undefined;
      })
      .catch(() => undefined);
    return credentials;
  }

  async function blockedByOther(): Promise<boolean> {
    if (!deps.proxySettings) return false;
    const { levelOfControl } = await deps.proxySettings.get({ incognito: false });
    return (
      levelOfControl === "controlled_by_other_extensions" || levelOfControl === "not_controllable"
    );
  }

  async function applyConfig(config: ProxyConfig): Promise<void> {
    const settings = deps.proxySettings;
    if (!settings) return;
    try {
      if (!config.enabled) {
        // Solo se limpia si el proxy es nuestro: no se toca el de otra extensión.
        if (!(await blockedByOther())) await settings.clear({ scope: "regular" });
        applied = false;
        lastError = undefined;
        return;
      }
      if (await blockedByOther()) {
        applied = false;
        lastError = "Otra extensión controla el proxy de Chrome. Desactívala para usar este.";
        return;
      }
      await settings.set({
        value: { mode: "pac_script", pacScript: { data: buildPacScript(config), mandatory: true } },
        scope: "regular",
      });
      applied = true;
      lastError = undefined;
    } catch {
      applied = false;
      lastError = "Chrome no aceptó la configuración del proxy.";
    }
  }

  async function apply(): Promise<void> {
    await applyConfig(await loadConfig());
  }

  async function status(): Promise<ProxyStatusView> {
    const config = await loadConfig();
    return {
      supported: Boolean(deps.proxySettings),
      providers: PROVIDER_INFO,
      config,
      hasCredentials: Boolean(await loadCredentials()),
      blockedByOther: await blockedByOther().catch(() => false),
      applied,
      ...(lastError ? { error: lastError } : {}),
    };
  }

  async function save(
    message: Extract<ProxyMessage, { type: "proxy:save" }>,
  ): Promise<ProxyStatusView> {
    const config = normalizeProxyConfig(message.config);
    const username =
      typeof message.credentials?.username === "string" ? message.credentials.username.trim() : "";
    const password =
      typeof message.credentials?.password === "string" ? message.credentials.password : "";
    const willHaveCredentials = Boolean(username && password) || Boolean(await loadCredentials());
    if (config.scheme === "socks5" && willHaveCredentials) {
      return {
        ...(await status()),
        error: "Chrome no admite usuario y contraseña con SOCKS5. Usa HTTP o HTTPS.",
      };
    }
    if (username && password) {
      await deps.vault.put(PROXY_VAULT_ID, JSON.stringify({ username, password }));
      credentials = undefined;
    }
    await deps.storage.set({ [PROXY_CONFIG_KEY]: config });
    attempts.clear();
    await applyConfig(config);
    return status();
  }

  async function test(): Promise<ProxyTestResult> {
    const config = await loadConfig();
    if (!config.host) return { ok: false, error: "Escribe el host del proxy y guarda." };
    if (!deps.proxySettings) return { ok: false, error: "Este navegador no permite proxy." };
    if (await blockedByOther())
      return { ok: false, error: "Otra extensión controla el proxy de Chrome." };
    // La prueba siempre va por kick.com: se aplica un momento con Kick incluido
    // (aunque el proxy esté apagado) y luego se deja como estaba.
    attempts.clear();
    await applyConfig({ ...config, enabled: true, platforms: { ...config.platforms, kick: true } });
    const started = now();
    try {
      const response = await deps.fetch(`${PROXY_TEST_URL}?t=${started}`, {
        cache: "no-store",
        credentials: "omit",
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 407)
        return { ok: false, error: "El proxy rechazó el usuario o la contraseña." };
      if (!response.ok) return { ok: false, error: `El proxy respondió ${response.status}.` };
      const trace = parseCloudflareTrace(await response.text());
      if (!trace.ip) return { ok: false, error: "No se pudo leer la IP de salida." };
      return {
        ok: true,
        ip: trace.ip,
        ...(trace.country ? { country: trace.country } : {}),
        ms: now() - started,
        countryMatches: trace.country?.toLowerCase() === config.country,
      };
    } catch (error) {
      const timeout = error instanceof DOMException && error.name === "TimeoutError";
      return {
        ok: false,
        error: timeout
          ? "El proxy no respondió en 15 s."
          : "No se pudo conectar con el proxy (host, puerto o credenciales).",
      };
    } finally {
      await applyConfig(config);
    }
  }

  async function handleMessage(message: ProxyMessage): Promise<unknown> {
    switch (message.type) {
      case "proxy:get":
        return status();
      case "proxy:save":
        return save(message);
      case "proxy:test":
        return test();
      case "proxy:clearCredentials":
        await deps.vault.remove(PROXY_VAULT_ID);
        credentials = undefined;
        return status();
    }
  }

  /**
   * Respuesta a webRequest.onAuthRequired. Solo contesta desafíos del propio
   * proxy (isProxy y el mismo host); a los de un sitio no les da nada. Tras
   * MAX_AUTH_ATTEMPTS fallos de una petición la cancela, para que Chrome no
   * repita el desafío sin fin con credenciales malas.
   */
  async function authFor(details: {
    requestId: string;
    isProxy?: boolean;
    challenger?: { host: string; port: number };
  }): Promise<{ authCredentials?: ProxyCredentials; cancel?: boolean } | undefined> {
    if (!details.isProxy) return undefined;
    const config = await loadConfig();
    if (!config.host || details.challenger?.host.toLowerCase() !== config.host.toLowerCase())
      return undefined;
    const count = (attempts.get(details.requestId) ?? 0) + 1;
    attempts.set(details.requestId, count);
    if (attempts.size > 500) attempts.clear();
    if (count > MAX_AUTH_ATTEMPTS) return { cancel: true };
    const stored = await loadCredentials();
    if (!stored) return { cancel: true };
    return { authCredentials: proxyAuth(config, stored) };
  }

  function requestFinished(requestId: string): void {
    attempts.delete(requestId);
  }

  return { apply, status, handleMessage, authFor, requestFinished };
}

export type ProxyManager = ReturnType<typeof createProxyManager>;
