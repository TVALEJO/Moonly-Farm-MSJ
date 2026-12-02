import {
  CLI_CAPABILITIES,
  createBackgroundController,
  type JobSchedulerPort,
} from "@moonly-farm/core/controller";
import { resolveCompatibility } from "@moonly-farm/core";
import { mergeSchedulerState } from "@moonly-farm/core/defaults";
import {
  createKickFetcher,
  KickAdapter,
  KickClaimState,
  KickDiscoveryState,
} from "@moonly-farm/core/kick";
import { TwitchAdapter, TwitchDiscoveryState } from "@moonly-farm/core/twitch";
import {
  createTwitchRequestIdentity,
  fetchKickInBackgroundWith,
  fetchTwitchInBackgroundWith,
  type CookieApi,
} from "@moonly-farm/core/transport";
import type { WebSocketFactory } from "@moonly-farm/core/webSocket";
import type { EngineEvent, EventEmitter } from "@moonly-farm/shared/events";
import type { CredentialAvailability } from "@moonly-farm/core/controller";
import type { ExtensionSettings, Platform, SchedulerState } from "@moonly-farm/shared/models";
import { applySettingsPatch, mergeSettings } from "@moonly-farm/shared/settings";
import { withSchemaVersion } from "@moonly-farm/shared/settingsSchema";
import { readStoredSettings } from "../core/storedSettings";
import {
  twitchHeartbeatExchange,
  twitchHeartbeatFetchText,
  twitchHeartbeatPost,
} from "../core/twitchHeartbeatTransport";
import {
  type AccountRecord,
  type AccountSecret,
  accountSettingsKey,
  accountStateKey,
} from "./registry";
import { TWITCH_SMARTBOX_CLIENT_ID } from "./deviceLogin";
import type { VaultStorageArea } from "./vault";

// Moonly Stream · una cuenta secundaria farmeando a la vez que la principal.
//
// Es el mismo motor que la extensión y la CLI (createBackgroundController), con
// las capacidades de la CLI: sin pestañas, sin token de integridad de Twitch y
// sin fuentes suplementarias. Todo lo suyo va separado del resto:
// - ajustes y estado en moonly.acct.<id>.settings / .state;
// - alarmas con el prefijo moonly-acct:<id>| (ACCOUNT_ALARM_PREFIX);
// - peticiones solo con su token y `credentials: "omit"`, así nunca viajan las
//   cookies de la cuenta principal.

export const ACCOUNT_ALARM_PREFIX = "moonly-acct:";

export function accountAlarmName(accountId: string, job: string): string {
  return `${ACCOUNT_ALARM_PREFIX}${accountId}|${job}`;
}

export function parseAccountAlarm(name: string): { accountId: string; job: string } | undefined {
  if (!name.startsWith(ACCOUNT_ALARM_PREFIX)) return undefined;
  const rest = name.slice(ACCOUNT_ALARM_PREFIX.length);
  const bar = rest.indexOf("|");
  if (bar <= 0) return undefined;
  return { accountId: rest.slice(0, bar), job: rest.slice(bar + 1) };
}

export interface AlarmsApi {
  create(name: string, info: { periodInMinutes?: number; when?: number }): Promise<void> | void;
  get(name: string): Promise<{ scheduledTime: number } | undefined>;
  clear(name: string): Promise<boolean>;
  getAll(): Promise<Array<{ name: string }>>;
}

export function accountJobScheduler(accountId: string, alarms: AlarmsApi): JobSchedulerPort {
  return {
    ensure: async (name, schedule) => {
      await alarms.create(accountAlarmName(accountId, name), schedule);
    },
    cancel: (name) => alarms.clear(accountAlarmName(accountId, name)),
    get: async (name) => {
      const alarm = await alarms.get(accountAlarmName(accountId, name));
      return alarm ? { scheduledTime: alarm.scheduledTime } : undefined;
    },
  };
}

export async function clearAccountAlarms(accountId: string, alarms: AlarmsApi): Promise<void> {
  const prefix = accountAlarmName(accountId, "");
  const all = await alarms.getAll();
  await Promise.all(all.filter((a) => a.name.startsWith(prefix)).map((a) => alarms.clear(a.name)));
}

/**
 * Ajustes iniciales de una cuenta nueva: copia los de la principal (juegos,
 * canales, filtros) y deja encendida solo su plataforma. Después cada cuenta los
 * cambia por su cuenta.
 */
export function initialAccountSettings(
  main: ExtensionSettings,
  platform: Platform,
): ExtensionSettings {
  const other: Platform = platform === "twitch" ? "kick" : "twitch";
  return mergeSettings({
    ...main,
    pauseOnManualWatch: false,
    autoStartDropFarming: true,
    platform: {
      ...main.platform,
      [platform]: { ...main.platform[platform], enabled: true },
      [other]: { ...main.platform[other], enabled: false },
    } as ExtensionSettings["platform"],
  } as Partial<ExtensionSettings>);
}

/** Las peticiones de la cuenta: su token y nunca las cookies del navegador. */
function tokenCookieApi(platform: Platform, secret: AccountSecret): CookieApi {
  const name = platform === "twitch" ? "auth-token" : "session_token";
  return {
    cookies: {
      get: async (details) => (details.name === name ? { value: secret.token } : undefined),
    },
  };
}

const withoutCookies = (init?: RequestInit): RequestInit => ({ ...init, credentials: "omit" });

export interface AccountRuntimeDeps {
  storage: VaultStorageArea;
  alarms: AlarmsApi;
  /** El WebSocket de plataforma (socket host del documento offscreen). */
  webSocket: () => WebSocketFactory;
  report(events: readonly EngineEvent[]): Promise<void>;
  notify(title: string, message: string): Promise<void>;
  translate?(key: string, substitutions?: string | string[]): Promise<string>;
}

export type AccountController = ReturnType<typeof createBackgroundController<ExtensionSettings>>;

export function createAccountController(
  record: AccountRecord,
  secret: AccountSecret,
  deps: AccountRuntimeDeps,
): AccountController {
  const settingsKey = accountSettingsKey(record.id);
  const stateKey = accountStateKey(record.id);
  const tag = `@${record.login}`;
  const twitchDiscoveryState = new TwitchDiscoveryState();
  const kickDiscoveryState = new KickDiscoveryState();
  const kickClaimState = new KickClaimState();
  const twitchIdentity = createTwitchRequestIdentity();
  const cookieApi = tokenCookieApi(record.platform, secret);

  async function loadSettings(): Promise<ExtensionSettings> {
    const raw = (await deps.storage.get(settingsKey))[settingsKey];
    return readStoredSettings(raw).settings;
  }
  async function saveSettings(settings: ExtensionSettings): Promise<void> {
    await deps.storage.set({ [settingsKey]: withSchemaVersion(settings) });
  }
  async function loadState(): Promise<SchedulerState> {
    const raw = (await deps.storage.get(stateKey))[stateKey] as Partial<SchedulerState> | undefined;
    return mergeSchedulerState(raw);
  }
  async function saveState(state: SchedulerState): Promise<void> {
    await deps.storage.set({ [stateKey]: state });
  }

  function createAdapter(platform: Platform, emit: EventEmitter, settings: ExtensionSettings) {
    const resolution = resolveCompatibility(settings.compatibility, {
      host: "cli",
      twitchIdentity: "web",
    });
    const adapter =
      platform === "twitch"
        ? new TwitchAdapter(
            {
              fetchJson: (url, init) =>
                fetchTwitchInBackgroundWith(cookieApi, url, init, twitchIdentity, false),
            },
            async () => false,
            {
              clientId: secret.clientId ?? TWITCH_SMARTBOX_CLIENT_ID,
              compatibility: resolution.compatibility.twitch,
              discoveryState: twitchDiscoveryState,
              strictCampaignAvailability: settings.platform.twitch.strictCampaignAvailability,
              heartbeatIdentity: "web",
              heartbeatFetchText: (url, init) =>
                twitchHeartbeatFetchText(url, withoutCookies(init)),
              heartbeatPost: (url, init) => twitchHeartbeatPost(url, withoutCookies(init)),
              heartbeatExchange: (url, init) => twitchHeartbeatExchange(url, withoutCookies(init)),
              chatWebSocketFactory: (url) => deps.webSocket()(url),
              getAuthToken: async () => secret.token,
              liveDiscoveryGames: [
                ...settings.platform.twitch.categories,
                ...settings.platform.twitch.favouriteCategories,
              ].filter(
                (game) => !settings.platform.twitch.blockedCategories.some((b) => b.id === game.id),
              ),
            },
            emit,
          )
        : new KickAdapter(
            createKickFetcher({
              routeState: kickDiscoveryState.routeDiagnostics,
              background: (url, init) =>
                fetchKickInBackgroundWith<unknown>(cookieApi, url, withoutCookies(init)),
            }),
            (url) => deps.webSocket()(url),
            {
              compatibility: resolution.compatibility.kick,
              claimState: kickClaimState,
              discoveryState: kickDiscoveryState,
            },
            emit,
          );
    return { adapter, ...resolution };
  }

  const tagEvents = (events: readonly EngineEvent[]): EngineEvent[] =>
    events.map((event) =>
      event.category === "diagnostic"
        ? { ...event, account: record.login, message: `[${tag}] ${event.message}` }
        : { ...event, account: record.login },
    );

  return createBackgroundController<ExtensionSettings>({
    // Sin pestañas, como el CLI, pero con los trabajos propios de Kick (varios canales).
    capabilities: { ...CLI_CAPABILITIES, kickExtras: true },
    storage: {
      loadSettings,
      saveSettings,
      loadState,
      saveState,
      applySettingsPatch: (current, patch) => applySettingsPatch(current, patch),
    },
    events: {
      report: (events) => deps.report(tagEvents(events)),
      notify: async ({ title, message }) => deps.notify(`${title} · ${tag}`, message),
      ...(deps.translate ? { translate: deps.translate } : {}),
    },
    jobs: accountJobScheduler(record.id, deps.alarms),
    adapters: {
      createAdapter: (platform, emit, settings) => createAdapter(platform, emit, settings),
      createAdapters: (emit, settings) => {
        const twitch = createAdapter("twitch", emit, settings);
        const kick = createAdapter("kick", emit, settings);
        return {
          adapters: { twitch: twitch.adapter, kick: kick.adapter },
          compatibility: twitch.compatibility,
          warnings: twitch.warnings,
        };
      },
    },
    credentials: {
      checkAvailability: async (platform): Promise<CredentialAvailability> =>
        platform === record.platform && secret.token
          ? { status: "available" }
          : { status: "missing" },
    },
    twitch: {},
  });
}
