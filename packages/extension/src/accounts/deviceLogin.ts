import type { Platform } from "@moonly-farm/shared/models";

// Moonly Stream · inicio de sesión de cuentas secundarias sin tocar la sesión del
// navegador. Es el mismo método que usa la CLI (packages/cli/src/auth):
// - Twitch: código de dispositivo OAuth con el cliente Smart TV. Abres
//   twitch.tv/activate con la otra cuenta (en el móvil o en una ventana de
//   incógnito) y escribes el código.
// - Kick: enlace de TV. El enlace se abre en el móvil, en la app de Kick con la
//   otra cuenta, y se confirma el código.
//
// Todas las peticiones van con `credentials: "omit"`: nunca llevan las cookies
// de la cuenta principal. Los tokens no se registran en ningún log.

export const TWITCH_SMARTBOX_CLIENT_ID = "ue6666qo983tsx6so1t0vnawi233wa";
const TWITCH_DEVICE_ENDPOINT = "https://id.twitch.tv/oauth2/device";
const TWITCH_TOKEN_ENDPOINT = "https://id.twitch.tv/oauth2/token";
const TWITCH_VALIDATE_ENDPOINT = "https://id.twitch.tv/oauth2/validate";
const KICK_TV_LOGIN_URL = "https://kick.com/tv/login";
const KICK_TV_AUTHENTICATE = "https://kick.com/api/tv/link/authenticate";
const KICK_USER_ENDPOINT = "https://kick.com/api/v1/user";
const KICK_POLL_INTERVAL_MS = 5_000;
const KICK_EXPIRES_IN_MS = 5 * 60_000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type LoginPoll =
  | { status: "pending" }
  | { status: "slow_down" }
  | { status: "approved"; token: string };

export interface DeviceLoginFlow {
  platform: Platform;
  verificationUrl: string;
  userCode: string;
  intervalMs: number;
  expiresInMs: number;
  clientId?: string;
  poll(): Promise<LoginPoll>;
}

export interface AccountIdentity {
  login: string;
  displayName: string;
  userId?: string;
}

const omit = (init: RequestInit = {}): RequestInit => ({ ...init, credentials: "omit" });

async function readJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const value = (await response.json()) as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function startTwitchDeviceLogin(fetchImpl: FetchLike): Promise<DeviceLoginFlow> {
  const response = await fetchImpl(
    TWITCH_DEVICE_ENDPOINT,
    omit({
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: TWITCH_SMARTBOX_CLIENT_ID, scopes: "" }),
    }),
  );
  const data = await readJson(response);
  const deviceCode = typeof data.device_code === "string" ? data.device_code : "";
  const userCode = typeof data.user_code === "string" ? data.user_code : "";
  const verificationUrl =
    typeof data.verification_uri === "string"
      ? data.verification_uri
      : "https://www.twitch.tv/activate";
  if (!response.ok || !deviceCode || !userCode)
    throw new Error(`Twitch no dio un código (HTTP ${response.status})`);
  return {
    platform: "twitch",
    verificationUrl,
    userCode,
    intervalMs: (typeof data.interval === "number" ? data.interval : 5) * 1000,
    expiresInMs: (typeof data.expires_in === "number" ? data.expires_in : 1800) * 1000,
    clientId: TWITCH_SMARTBOX_CLIENT_ID,
    poll: async () => {
      const r = await fetchImpl(
        TWITCH_TOKEN_ENDPOINT,
        omit({
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            client_id: TWITCH_SMARTBOX_CLIENT_ID,
            device_code: deviceCode,
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          }),
        }),
      );
      const body = await readJson(r);
      if (typeof body.access_token === "string" && body.access_token)
        return { status: "approved", token: body.access_token };
      const reason = String(body.message ?? body.error ?? "");
      if (reason === "authorization_pending") return { status: "pending" };
      if (reason === "slow_down") return { status: "slow_down" };
      throw new Error(
        reason
          ? `Twitch rechazó el inicio de sesión: ${reason}`
          : "Twitch rechazó el inicio de sesión",
      );
    },
  };
}

export function createKickTvLink(random: { uuid(): string; code(): string } = defaultKickRandom) {
  const uuid = random.uuid().toUpperCase();
  const code = random.code();
  return { uuid, code, verificationUrl: `${KICK_TV_LOGIN_URL}?uuid=${uuid}&code=${code}` };
}

const defaultKickRandom = {
  uuid: () => crypto.randomUUID(),
  code: () => {
    const bytes = new Uint32Array(1);
    crypto.getRandomValues(bytes);
    return String(100000 + ((bytes[0] ?? 0) % 900000));
  },
};

export function startKickTvLogin(fetchImpl: FetchLike, link = createKickTvLink()): DeviceLoginFlow {
  return {
    platform: "kick",
    verificationUrl: link.verificationUrl,
    userCode: link.code,
    intervalMs: KICK_POLL_INTERVAL_MS,
    expiresInMs: KICK_EXPIRES_IN_MS,
    poll: async () => {
      const r = await fetchImpl(
        `${KICK_TV_AUTHENTICATE}/${encodeURIComponent(link.uuid)}`,
        omit({
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ key: link.code }),
        }),
      );
      if (r.status === 403) {
        const body = await readJson(r);
        if (/security policy|blocked/i.test(String(body.message ?? body.error ?? "")))
          throw new Error(
            "Cloudflare de Kick bloqueó la petición. Prueba de nuevo en unos minutos.",
          );
      }
      const body = await readJson(r);
      const token = typeof body.token === "string" ? body.token : "";
      // Kick no documenta un estado "pendiente": sin token, se sigue esperando.
      return token ? { status: "approved", token } : { status: "pending" };
    },
  };
}

export async function identifyAccount(
  platform: Platform,
  token: string,
  fetchImpl: FetchLike,
): Promise<AccountIdentity> {
  if (platform === "twitch") {
    const r = await fetchImpl(
      TWITCH_VALIDATE_ENDPOINT,
      omit({ headers: { authorization: `OAuth ${token}` } }),
    );
    const body = await readJson(r);
    const login = typeof body.login === "string" ? body.login : "";
    if (!r.ok || !login) throw new Error("Twitch no reconoce el token");
    return {
      login: login.toLowerCase(),
      displayName: login,
      ...(typeof body.user_id === "string" ? { userId: body.user_id } : {}),
    };
  }
  const r = await fetchImpl(
    KICK_USER_ENDPOINT,
    omit({ headers: { authorization: `Bearer ${token}`, accept: "application/json" } }),
  );
  const body = await readJson(r);
  const username = typeof body.username === "string" ? body.username : "";
  if (!r.ok || !username) throw new Error("Kick no reconoce el token");
  return {
    login: username.toLowerCase(),
    displayName: username,
    ...(body.id !== undefined ? { userId: String(body.id) } : {}),
  };
}
