import type { Platform } from "@moonly-farm/shared/models";

// Moonly Stream · proxy residencial (pensado para Colombia).
//
// Limitaciones reales de la API de proxy de Chrome (chrome.proxy):
// - Es UNA configuración para todo el perfil, no por petición ni por pestaña.
//   Con un script PAC se limita a los dominios de Twitch/Kick; el resto de tu
//   navegación va directa.
// - El PAC decide solo por la URL (el host), no por quién hace la petición. Por
//   eso se puede elegir proxy por PLATAFORMA, pero no por cuenta: la principal y
//   las secundarias de una misma plataforma comparten proxy.
// - Chrome no admite usuario y contraseña en SOCKS5: con credenciales hay que
//   usar HTTP o HTTPS. Las credenciales se dan con webRequest.onAuthRequired.
// - Si otra extensión controla el proxy, Chrome no deja aplicar el nuestro.
// - Sin alternativa directa: si el proxy cae, Twitch/Kick dejan de cargar (así
//   nunca se filtra tu IP real a esas plataformas).

export const PROXY_CONFIG_KEY = "moonly.proxy";
export const PROXY_VAULT_ID = "proxy-credentials";
// La prueba pide la "traza" de Cloudflare de kick.com (ip=… loc=CO): es un host
// con permiso de la extensión, así Chrome le pasa las credenciales del proxy.
export const PROXY_TEST_URL = "https://kick.com/cdn-cgi/trace";

export type ProxyScheme = "http" | "https" | "socks5";
export type ProxyProviderId = "custom" | "brightdata" | "oxylabs" | "decodo" | "iproyal";

export interface ProxyConfig {
  enabled: boolean;
  provider: ProxyProviderId;
  scheme: ProxyScheme;
  host: string;
  port: number;
  // Código ISO de país para los proveedores que lo admiten (co = Colombia).
  country: string;
  platforms: Record<Platform, boolean>;
}

export interface ProxyCredentials {
  username: string;
  password: string;
}

export interface ProxyProvider {
  label: string;
  scheme: ProxyScheme;
  host: string;
  port: number;
  // Cómo pide el proveedor el país. Plantillas según su documentación pública:
  // si tu panel muestra otro formato, usa "Personalizado" y escríbelo tal cual.
  username(user: string, country: string): string;
  password(pass: string, country: string): string;
  hint: string;
}

const same = (value: string) => value;

export const PROXY_PROVIDERS: Record<ProxyProviderId, ProxyProvider> = {
  custom: {
    label: "Personalizado",
    scheme: "http",
    host: "",
    port: 8080,
    username: same,
    password: same,
    hint: "Usa exactamente el host, puerto, usuario y contraseña que te da tu proveedor (con la segmentación por Colombia ya incluida).",
  },
  brightdata: {
    label: "Bright Data",
    scheme: "http",
    host: "brd.superproxy.io",
    port: 33335,
    username: (user, cc) => `${user}-country-${cc}`,
    password: same,
    hint: "Usuario: brd-customer-…-zone-… (de tu zona residencial). Se añade -country-co.",
  },
  oxylabs: {
    label: "Oxylabs",
    scheme: "http",
    host: "pr.oxylabs.io",
    port: 7777,
    username: (user, cc) => `customer-${user}-cc-${cc.toUpperCase()}`,
    password: same,
    hint: "Usuario: el de tu panel, sin prefijo. Se envía como customer-USUARIO-cc-CO.",
  },
  decodo: {
    label: "Decodo (Smartproxy)",
    scheme: "http",
    host: "gate.decodo.com",
    port: 7000,
    username: (user, cc) => `user-${user}-country-${cc}`,
    password: same,
    hint: "Usuario: el de tu panel, sin prefijo. Se envía como user-USUARIO-country-co.",
  },
  iproyal: {
    label: "IPRoyal",
    scheme: "http",
    host: "geo.iproyal.com",
    port: 12321,
    username: same,
    password: (pass, cc) => `${pass}_country-${cc}`,
    hint: "El país va en la contraseña: se envía como CONTRASEÑA_country-co.",
  },
};

// Dominios que van por el proxy, por plataforma. Incluye los de vídeo y sockets.
export const PLATFORM_PROXY_HOSTS: Record<Platform, string[]> = {
  twitch: ["twitch.tv", "ttvnw.net", "jtvnw.net", "twitchcdn.net", "ext-twitch.tv"],
  kick: ["kick.com", "pusher.com", "live-video.net"],
};

export const DEFAULT_PROXY_CONFIG: ProxyConfig = {
  enabled: false,
  provider: "custom",
  scheme: "http",
  host: "",
  port: 8080,
  country: "co",
  platforms: { twitch: true, kick: true },
};

const HOST_PATTERN = /^[a-z0-9.-]{1,253}$/i;

export function normalizeProxyConfig(value: unknown): ProxyConfig {
  const raw = (value && typeof value === "object" ? value : {}) as Partial<ProxyConfig>;
  const provider = (Object.keys(PROXY_PROVIDERS) as ProxyProviderId[]).includes(
    raw.provider as ProxyProviderId,
  )
    ? (raw.provider as ProxyProviderId)
    : "custom";
  const scheme: ProxyScheme =
    raw.scheme === "https" || raw.scheme === "socks5" ? raw.scheme : "http";
  const host =
    typeof raw.host === "string" && HOST_PATTERN.test(raw.host.trim()) ? raw.host.trim() : "";
  const port = Number(raw.port);
  const country =
    typeof raw.country === "string" && /^[a-z]{2}$/i.test(raw.country)
      ? raw.country.toLowerCase()
      : "co";
  return {
    enabled: raw.enabled === true && Boolean(host),
    provider,
    scheme,
    host,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PROXY_CONFIG.port,
    country,
    platforms: {
      twitch: raw.platforms?.twitch !== false,
      kick: raw.platforms?.kick !== false,
    },
  };
}

/** Las credenciales tal como se envían al proxy (con el país donde lo pide el proveedor). */
export function proxyAuth(config: ProxyConfig, credentials: ProxyCredentials): ProxyCredentials {
  const provider = PROXY_PROVIDERS[config.provider];
  return {
    username: provider.username(credentials.username, config.country),
    password: provider.password(credentials.password, config.country),
  };
}

const PAC_KEYWORD: Record<ProxyScheme, string> = {
  http: "PROXY",
  https: "HTTPS",
  socks5: "SOCKS5",
};

/** Hosts que van por el proxy: los de las plataformas elegidas. */
export function proxiedHosts(config: ProxyConfig): string[] {
  return (Object.keys(PLATFORM_PROXY_HOSTS) as Platform[])
    .filter((platform) => config.platforms[platform])
    .flatMap((platform) => PLATFORM_PROXY_HOSTS[platform]);
}

/** ip y país de la traza de Cloudflare ("ip=1.2.3.4\nloc=CO\n…"). */
export function parseCloudflareTrace(text: string): { ip?: string; country?: string } {
  const fields = Object.fromEntries(
    text
      .split("\n")
      .map((line) => line.split("="))
      .filter((parts) => parts.length >= 2)
      .map(([k, ...v]) => [k!.trim(), v.join("=").trim()]),
  );
  return {
    ...(fields.ip ? { ip: fields.ip } : {}),
    ...(fields.loc ? { country: fields.loc.toUpperCase() } : {}),
  };
}

/** Script PAC: solo esos dominios van por el proxy; el resto, directo. */
export function buildPacScript(config: ProxyConfig): string {
  const target = `${PAC_KEYWORD[config.scheme]} ${config.host}:${config.port}`;
  const hosts = proxiedHosts(config);
  return [
    "function FindProxyForURL(url, host) {",
    "  host = host.toLowerCase();",
    `  var hosts = ${JSON.stringify(hosts)};`,
    "  for (var i = 0; i < hosts.length; i++) {",
    "    if (host === hosts[i] || dnsDomainIs(host, '.' + hosts[i])) {",
    `      return ${JSON.stringify(target)};`,
    "    }",
    "  }",
    "  return 'DIRECT';",
    "}",
  ].join("\n");
}
