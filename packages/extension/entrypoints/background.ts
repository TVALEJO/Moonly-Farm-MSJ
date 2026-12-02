import { createTwitchExtensionGrantCompletion } from "../src/extensions/grantCompletion";
import { KickRealtimeConnection, kickRealtimePost } from "@moonly-farm/core/kick/realtime";
import { createSocketHostFactory } from "../src/core/socketHostFactory";
import { SOCKET_HOST_PATH } from "../src/core/socketHost";
import { installChatBot } from "../src/chatbot/bot";
import { installSelfUpdate } from "../src/core/selfUpdate";
import { installSettingsBackup } from "../src/core/settingsBackup";
import { createAccountsManager, isAccountsMessage } from "../src/accounts/manager";
import { createProxyManager, isProxyMessage } from "../src/proxy/proxyManager";
import { parseAccountAlarm } from "../src/accounts/runtime";
import { SecretVault, indexedDbKeyStore } from "../src/accounts/vault";
import { createAdmittedWebSocketFactory, createSocketAdmission } from "../src/core/socketAdmission";
import {
  installSocketOriginListener,
  type BlockingWebRequestApi,
} from "../src/core/platformSocketOrigin";
import { browser } from "wxt/browser";
import {
  loadSettings,
  loadState,
  loadTwitchIntegrity,
  resetStorage,
  saveSettings,
  saveState,
  saveTwitchIntegrity,
} from "../src/core/storage";
import type {
  CoreRuntimeMessage,
  RuntimeMessage,
  RuntimeSnapshot,
} from "@moonly-farm/shared/messages";
import { createBrowserTabs, liveBrowserTabApi } from "../src/core/tabs";
import { createExtensionTabPorts } from "../src/core/tabPorts";
import { inspectKickDocument } from "../src/core/kickPageDocument";
import { createTabRegistry } from "@moonly-farm/core/tabRegistry";
import {
  createBackgroundAlarmListener,
  createBackgroundController,
  EXTENSION_CAPABILITIES,
} from "@moonly-farm/core/controller";
import { createAlarmJobScheduler } from "../src/core/jobs";
import { resolveCompatibility } from "@moonly-farm/core";
import { applySettingsPatch } from "@moonly-farm/shared/settings";
import {
  effectiveLocale,
  translateFromCatalogs,
  type MessageCatalog,
} from "@moonly-farm/shared/i18n";
import { loadCatalog } from "@moonly-farm/locales";
import type { ExtensionSettings, Platform, SupportedLocale } from "@moonly-farm/shared/models";
import { driverRewardEvent, type DriverReward } from "../src/extensions/rewardEvents";
import { withActivityDiagnostics } from "@moonly-farm/core/activityDiagnostics";
import type { EventEmitter, EngineEvent } from "@moonly-farm/shared/events";
import type { WebSocketFactory, WebSocketLike } from "@moonly-farm/core/webSocket";
import {
  createKickFetcher,
  KickAdapter,
  KickClaimState,
  KickDiscoveryState,
  KickPageContextRecoveryTracker,
} from "@moonly-farm/core/kick";
import { TwitchAdapter, TwitchDiscoveryState } from "@moonly-farm/core/twitch";
import { isMinorOrMajorBump } from "../src/core/version";
import { armOnboardingForLifecycle } from "../src/core/onboarding";
import { savePendingChangelogVersion } from "../src/core/updateNotice";
import {
  appendActivityEvents,
  clearActivityEvents,
  exportDiagnosticsEvents,
  loadActivityEvents,
  loadActivitySessions,
} from "../src/core/activityStorage";
import {
  createActivityEventReporter,
  createActivityMessageHandler,
  createRuntimeMessageDispatcher,
} from "../src/core/activityMessages";
import {
  twitchHeartbeatExchange,
  twitchHeartbeatFetchText,
  twitchHeartbeatPost,
} from "../src/core/twitchHeartbeatTransport";
import {
  createCredentialAvailabilityProvider,
  createCredentialReader,
} from "../src/core/credentialAvailability";
import { createTwitchExtensionCommitHook } from "../src/extensions/commitHook";
import { createTwitchExtensionHost } from "../src/extensions/host";
import { createTwitchExtensionSessionSource } from "../src/extensions/transport";
import { createFortniteDriver } from "../src/extensions/fortnite/driver";
import { createNoPixelDriver } from "../src/extensions/nopixel/driver";
import { createCredentialHealthObserver } from "../src/core/credentialObserver";
import { buildCliCredentialBlob } from "../src/core/cliCredentialExport";
import { REQUEST_FAILED_RESPONSE } from "../src/core/runtimeRequests";
import { createToolbarStatusApplier } from "../src/core/toolbarStatus";
import {
  installPlatformOriginRules,
  type DynamicRulesApi,
} from "../src/core/platformRequestOrigin";

interface ChromeOffscreen {
  createDocument(parameters: {
    url: string;
    reasons: string[];
    justification: string;
  }): Promise<void>;
  closeDocument(): Promise<void>;
}
type ChromeGetContexts = (filter: { contextTypes: string[] }) => Promise<unknown[]>;

const localeCatalogs = new Map<string, MessageCatalog | undefined>();
const getMessage = browser.i18n.getMessage as (
  key: string,
  substitutions?: string | string[],
) => string;
const handleActivityMessage = createActivityMessageHandler({
  load: loadActivityEvents,
  loadSessions: loadActivitySessions,
  exportDiagnostics: exportDiagnosticsEvents,
  clear: clearActivityEvents,
});
const reportEvents = createActivityEventReporter({
  loadDiagnosticLogging: async () => (await loadSettings()).diagnosticLogging,
  append: appendActivityEvents,
});
// One tab registry for this controller, shared by the browser tab mechanics
// and the controller that reads its page-context snapshot (#598).
const tabRegistry = createTabRegistry();
// The shared Twitch integrity mint can outlive the caller that started it, so
// it reports each event through the controller as it happens rather than into
// that caller's collector, which drops whatever arrives after it closes.
const reportIntegrityAcquisition: EventEmitter = withActivityDiagnostics((event) => {
  void controller.reportEvents([event]);
});
const {
  cancelTwitchIntegrityAcquisition,
  currentValidTwitchIntegrity,
  ensureTwitchIntegrity,
  fetchJsonInPage,
  fetchKickInBackground,
  fetchTwitchInBackground,
  recordManagedPageContextFallback,
} = createBrowserTabs(tabRegistry, reportIntegrityAcquisition);
const kickClaimState = new KickClaimState();
const kickDiscoveryState = new KickDiscoveryState();
const kickPageContextRecovery = new KickPageContextRecoveryTracker();
const twitchDiscoveryState = new TwitchDiscoveryState();
// Kick realtime negotiation from the worker only: no page-context tab
// fallback, since discovery signals negotiate on every Kick farm (#755).
const kickRealtimeFetcher = createKickFetcher({
  background: (url, init) => fetchKickInBackground<unknown>(url, init),
});
const KICK_PAGE_CONTEXT_URL = "https://kick.com/drops/inventory";
const TWITCH_EXTENSION_LANE_KEY = "twitchExtensionLane";
const createBrowserWebSocket: WebSocketFactory = (url) =>
  new WebSocket(url) as unknown as WebSocketLike;
const extensionOrigin = new URL(browser.runtime.getURL("/")).origin;
let originRules: Promise<boolean> | undefined;
// The Origin rules, installed once per worker start. Platform sockets wait
// for them (#792).
const platformOriginRulesReady = () =>
  (originRules ??= installPlatformOriginRules(
    browser.declarativeNetRequest as DynamicRulesApi | undefined,
    new URL(extensionOrigin).hostname,
  ).catch(() => false));
// Firefox rewrites its sockets' Origin with blocking webRequest. The listener
// is registered first thing in the background's main, and in any case before
// a socket is admitted. (Not at module level: WXT evaluates this module at
// build time against a fake browser without webRequest.)
let socketOriginListener = false;
const ensureSocketOriginListener = () =>
  (socketOriginListener ||= installSocketOriginListener(
    browser.webRequest as unknown as BlockingWebRequestApi,
    extensionOrigin,
  ));
const chromeOffscreen = (
  globalThis as {
    chrome?: { offscreen?: ChromeOffscreen; runtime?: { getContexts?: ChromeGetContexts } };
  }
).chrome;
const admitSocket = createSocketAdmission({
  originReady: async () =>
    import.meta.env.FIREFOX
      ? ensureSocketOriginListener()
      : chromeOffscreen?.offscreen !== undefined && (await platformOriginRulesReady()),
  hasPermission: (origin) => browser.permissions.contains({ origins: [origin] }),
  report: ({ platform, message }) => {
    void reportEvents([
      { category: "diagnostic", ...(platform ? { platform } : {}), level: "warn", message },
    ]).catch(() => undefined);
  },
});
// Every platform socket presents the platform's Origin, never the
// extension's (#792). On Chrome the sockets live in the offscreen socket host,
// where the DNR rules reach them; on Firefox they open here and the webRequest
// listener rewrites them. Either way a socket whose Origin cannot be set stays
// closed.
//
// The Chrome host registers runtime.onConnect as soon as it is created. WXT
// 0.21 evaluates this module during `wxt prepare` against a fake browser that
// rejects that call, so the host is installed from the background main instead
// of at import. That main is the worker's real startup, still before a
// document can connect. Until then, sockets use the admitted factory; Firefox
// never replaces it.
let platformWebSocket: WebSocketFactory = createAdmittedWebSocketFactory(
  admitSocket,
  createBrowserWebSocket,
);

// Moonly Stream: el documento offscreen es uno solo y lo comparten el socket host
// de Moonly Stream y el audio del Chat IA. Mientras el bot está conectado a un live
// no se cierra; en su lugar se le pide al documento que rehaga su Worker.
async function sharedDocumentOpen(): Promise<boolean> {
  return (
    ((await chromeOffscreen?.runtime?.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }))
      ?.length ?? 0) > 0
  );
}
async function chatBotNeedsDocument(): Promise<boolean> {
  const { "kac.state": state } = (await browser.storage.session.get("kac.state")) as {
    "kac.state"?: { live?: unknown };
  };
  return Boolean(state?.live);
}
async function createSharedDocument(): Promise<void> {
  if (await sharedDocumentOpen()) {
    await browser.runtime
      .sendMessage({ ns: "kac-host", type: "reconnectSocketHost" })
      .catch(() => undefined);
    return;
  }
  await chromeOffscreen!.offscreen!.createDocument({
    url: SOCKET_HOST_PATH,
    reasons: ["WORKERS", "USER_MEDIA"],
    justification:
      "Runs the extension's Twitch and Kick connections in a worker and captures the live audio for the chat assistant.",
  });
}
async function closeSharedDocument(): Promise<void> {
  if (await chatBotNeedsDocument()) return;
  await chromeOffscreen!.offscreen!.closeDocument();
}

function installChromeSocketHost(): void {
  if (!chromeOffscreen?.offscreen) return;
  platformWebSocket = createSocketHostFactory({
    onConnect: browser.runtime.onConnect as never,
    documentUrl: `${extensionOrigin}/${SOCKET_HOST_PATH}`,
    // Without getContexts (Chrome before 116) a stale document cannot be
    // seen; creating one then fails and the socket retries.
    hasDocument: async () =>
      ((await chromeOffscreen.runtime?.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }))
        ?.length ?? 0) > 0,
    createDocument: createSharedDocument,
    closeDocument: closeSharedDocument,
    admit: admitSocket,
  });
}
// The one Kick realtime connection, shared by discovery signals and chat
// presence (#755). Its socket carries kick.com's origin, so Kick's Centrifugo
// accepts it as well as Pusher.
const kickRealtime = new KickRealtimeConnection({
  // Read the factory at call time. Chrome replaces it when the background starts.
  createWebSocket: (url) => platformWebSocket(url),
  postJson: kickRealtimePost((url, init) => kickRealtimeFetcher.fetchJson<unknown>(url, init)),
});
const credentialCookies = {
  get: (details: { url: string; name: string }) => browser.cookies.get(details),
};
const checkCredentialAvailability = createCredentialAvailabilityProvider(credentialCookies);

async function catalog(locale: string): Promise<MessageCatalog | undefined> {
  if (localeCatalogs.has(locale)) return localeCatalogs.get(locale);
  const loaded = await loadCatalog(locale as SupportedLocale);
  localeCatalogs.set(locale, loaded);
  return loaded;
}

// The engine no longer carries the locale; the host resolves it from its own
// settings on demand.
async function translate(key: string, substitutions?: string | string[]): Promise<string> {
  const { languageOverride } = await loadSettings();
  if (languageOverride === "browser") {
    const message = getMessage(key, substitutions);
    if (message) return message;
  }
  const locale = effectiveLocale(languageOverride, browser.i18n.getUILanguage());
  const [active, fallback] = await Promise.all([catalog(locale), catalog("en")]);
  return translateFromCatalogs(key, substitutions, active, fallback ?? {});
}

function createExtensionAdapter(
  platform: Platform,
  emit: EventEmitter,
  settings: ExtensionSettings,
) {
  const resolution = resolveCompatibility(settings.compatibility, {
    host: "extension",
    twitchIdentity: "web",
  });
  const adapter =
    platform === "twitch"
      ? new TwitchAdapter(
          { fetchJson: (url, init) => fetchTwitchInBackground(url, init) },
          (request) => ensureTwitchIntegrity(emit, request),
          {
            compatibility: resolution.compatibility.twitch,
            discoveryState: twitchDiscoveryState,
            strictCampaignAvailability: settings.platform.twitch.strictCampaignAvailability,
            currentIntegrity: currentValidTwitchIntegrity,
            heartbeatIdentity: "web",
            heartbeatFetchText: twitchHeartbeatFetchText,
            heartbeatPost: twitchHeartbeatPost,
            heartbeatExchange: twitchHeartbeatExchange,
            webSocketFactory: platformWebSocket,
            getAuthToken: async () =>
              (await browser.cookies.get({ url: "https://www.twitch.tv", name: "auth-token" }))
                ?.value,
          },
          emit,
        )
      : new KickAdapter(
          createKickFetcher({
            routeState: kickDiscoveryState.routeDiagnostics,
            background: (url, init) => fetchKickInBackground<unknown>(url, init),
            pageFetch: (url, init) =>
              fetchJsonInPage<unknown>(KICK_PAGE_CONTEXT_URL, url, init, {
                retainPageContext: { platform: "kick" },
                inspectDocument: inspectKickDocument,
                emit,
                openReason: "background_rejected",
              }),
            onBackgroundSuccess: (host) => kickPageContextRecovery.recordBackgroundSuccess(host),
            onPageFallback: (host, operationEmit) => {
              kickPageContextRecovery.recordPageFallback(host);
              recordManagedPageContextFallback(host, operationEmit);
            },
          }),
          platformWebSocket,
          {
            compatibility: resolution.compatibility.kick,
            claimState: kickClaimState,
            discoveryState: kickDiscoveryState,
            realtime: { connection: kickRealtime, kickOrigin: true },
            realtimeFetcher: kickRealtimeFetcher,
          },
          emit,
        );
  return { adapter, ...resolution };
}

const controller = createBackgroundController<ExtensionSettings>({
  capabilities: EXTENSION_CAPABILITIES,
  storage: { loadSettings, saveSettings, loadState, saveState, applySettingsPatch },
  events: {
    report: reportEvents,
    notify: async ({ title, message }) => {
      await browser.notifications.create({
        type: "basic",
        iconUrl: browser.runtime.getURL("/icon/128.png"),
        title,
        message,
      });
    },
    translate,
  },
  jobs: createAlarmJobScheduler(browser.alarms),
  tabRegistry,
  credentials: { checkAvailability: checkCredentialAvailability },
  adapters: {
    createAdapter: createExtensionAdapter,
    createAdapters: (emit, settings) => {
      const twitch = createExtensionAdapter("twitch", emit, settings);
      const kick = createExtensionAdapter("kick", emit, settings);
      return {
        adapters: {
          twitch: twitch.adapter,
          kick: kick.adapter,
        },
        compatibility: twitch.compatibility,
        warnings: twitch.warnings,
      };
    },
  },
  tabs: createExtensionTabPorts(tabRegistry, liveBrowserTabApi, loadSettings, {
    recoveryEvidence: { kick: kickPageContextRecovery },
    documentInspectors: { kick: inspectKickDocument },
  }),
  twitch: {
    integrity: {
      ensure: (emit, request) => ensureTwitchIntegrity(emit, request),
      cancelAcquisition: cancelTwitchIntegrityAcquisition,
      load: loadTwitchIntegrity,
      save: saveTwitchIntegrity,
    },
    supplementalSources: {
      select: (state, settings, signal, source) =>
        extensionHost.chooseWatchTarget(settings, state, signal, source),
      refreshNow: (provider, channelId) => extensionHost.refreshNow(provider, channelId),
      broadcastToken: (provider, channelId) => extensionHost.broadcastToken(provider, channelId),
    },
  },
});

// A driver's reward, published through its session so that nothing is
// reported once the session has ended (#594).
function publishDriverReward(
  publish: ((events: readonly EngineEvent[]) => void) | undefined,
  channel: { username: string } | undefined,
  provider: "fortnite" | "nopixel",
  reward: DriverReward,
): void {
  if (!publish || !channel || !/^[a-zA-Z0-9_]{1,25}$/.test(channel.username)) return;
  const events: EngineEvent[] = [];
  withActivityDiagnostics((event) => events.push(event))(
    driverRewardEvent(provider, channel.username, reward),
  );
  publish(events);
}

const extensionHost = createTwitchExtensionHost({
  source: createTwitchExtensionSessionSource({
    hasSession: async () => (await checkCredentialAvailability("twitch")).status === "available",
    fetchJson: (url, init) => fetchTwitchInBackground(url, init),
  }),
  permissions: {
    request: (details) => browser.permissions.request(details),
    contains: (details) => browser.permissions.contains(details),
  },
  drivers: {
    fortnite: async (session, emit, channel, publish) =>
      createFortniteDriver({
        allowTakeovers: (await loadSettings()).twitchExtensions.fortnite.allowTakeovers,
        // A takeover is not a reward: it is logged, not listed in Activity.
        onTakeoverStarted: () =>
          publish?.([
            {
              category: "diagnostic",
              platform: "twitch",
              level: "info",
              message: `Fortnite takeover started on ${channel?.username ?? "the watched channel"}`,
            },
          ]),
        // Through the socket host, so it presents the extension frame's origin (#798).
        createSocket: (url) => platformWebSocket(url),
        onCaptured: ({ collectableId }) =>
          publishDriverReward(publish, channel, "fortnite", { type: "capture", collectableId }),
      })(session, emit, channel, publish),
    nopixel: async (session, emit, channel, publish) =>
      createNoPixelDriver(
        (url, init) => fetch(url, init),
        () => publishDriverReward(publish, channel, "nopixel", { type: "giveaway" }),
        Date.now,
        (message) =>
          publish?.([{ category: "diagnostic", platform: "twitch", level: "warn", message }]),
        {
          autoOpenPacks: (await loadSettings()).twitchExtensions.nopixel.autoOpenPacks,
          onOpened: (pack) =>
            publishDriverReward(publish, channel, "nopixel", { type: "pack", ...pack }),
        },
      )(session, emit, channel, publish),
  },
  loadSettings,
  loadState,
  savePatch: async (settingsPatch) => {
    await controller.handleMessage({ type: "saveSettings", settingsPatch });
  },
  diagnostic: (message, level = "warn") => {
    void reportEvents([{ category: "diagnostic", platform: "twitch", level, message }]).catch(
      () => undefined,
    );
  },
  // Through the controller's report choke point, so driver rewards are stamped
  // with the farming session like every other activity event.
  publish: (events) => {
    void controller.reportEvents(events);
  },
  // Completion and cooldowns outlive the service worker (#594). Reset clears
  // the key with the rest of local storage.
  memory: {
    load: async () =>
      (await browser.storage.local.get(TWITCH_EXTENSION_LANE_KEY))[TWITCH_EXTENSION_LANE_KEY],
    save: (memory) => browser.storage.local.set({ [TWITCH_EXTENSION_LANE_KEY]: memory }),
  },
  // Twitch's `login` cookie holds the username, not a credential.
  viewerLogin: async () =>
    (await browser.cookies.get({ url: "https://www.twitch.tv", name: "login" }))?.value,
  // Never awaited: it runs from the lane's commit hook.
  requestTick: () => {
    void controller.tick(["twitch"], "tabless_fallback").catch(() => undefined);
  },
  onSessionReady: () => {
    void controller.reconcileTwitchObservers().catch(() => undefined);
  },
});

const extensionGrantCompletion = createTwitchExtensionGrantCompletion({
  storage: browser.storage.local,
  now: Date.now,
  contains: (details) => browser.permissions.contains(details),
  enable: async (provider) => {
    await extensionHost.setEnabled(provider, true);
    await controller.tickAndHandOff(["twitch"], "manual_tick");
  },
});
// The lane follows the controller's accepted commits (#594), not storage events
// or alarms. A worker wake, startup and an auth check reconcile it too.
const extensionCommits = createTwitchExtensionCommitHook(extensionHost, () => {
  // Never include transport/provider exceptions or payloads in diagnostics.
  void reportEvents([
    {
      category: "diagnostic",
      platform: "twitch",
      level: "warn",
      message: "Twitch Extension background reconciliation failed.",
    },
  ]).catch(() => undefined);
});
controller.onCommit(extensionCommits.onCommit);
const reconcileExtensions = extensionCommits.reconcile;

// The toolbar icon follows accepted commits only (#900). Firefox MV2 exposes
// the same API as browserAction. Never awaited: it must not hold commit locks.
const toolbarStatus = createToolbarStatusApplier(
  browser.action ?? browser.browserAction,
  translate,
);
controller.onCommit((change) => {
  void (async () => {
    if (change.kind === "state") await toolbarStatus.apply(await loadSettings(), change.state);
    else await toolbarStatus.apply(change.settings, await loadState());
  })().catch(() => undefined);
});

// Re-applies from storage: on every worker wake (the browser restores the
// manifest icon on restart) and after a reset, which bypasses commits.
function refreshToolbarStatus(): void {
  toolbarStatus.invalidate();
  void (async () => toolbarStatus.apply(await loadSettings(), await loadState()))().catch(
    () => undefined,
  );
}

function withExtensionSnapshot(value: unknown): unknown {
  if (value && typeof value === "object" && "state" in value && "settings" in value) {
    const snapshot = value as RuntimeSnapshot<ExtensionSettings>;
    return {
      ...snapshot,
      state: { ...snapshot.state, twitchExtensions: extensionHost.snapshot() },
    };
  }
  return value;
}

let resetMutation: Promise<RuntimeSnapshot<ExtensionSettings>> | undefined;

function resetExtension(): Promise<RuntimeSnapshot<ExtensionSettings>> {
  if (resetMutation) return resetMutation;
  resetMutation = (async () => {
    await extensionGrantCompletion.cancelAll();
    // Disable invalidates permission generations and drains in-flight enables
    // before reset can finish; a delayed grant cannot commit afterward.
    await Promise.all([
      extensionHost.setEnabled("nopixel", false),
      extensionHost.setEnabled("fortnite", false),
    ]);
    extensionHost.invalidate();
    await controller.prepareForHostReset(async () => {
      kickClaimState.clear();
      accounts.resetAll();
      await resetStorage();
    });
    refreshToolbarStatus();
    return (await controller.handleMessage({
      type: "getSnapshot",
    })) as RuntimeSnapshot<ExtensionSettings>;
  })().finally(() => {
    resetMutation = undefined;
  });
  return resetMutation;
}

// Credential export reads the user's live session cookies, which only the
// extension can do. Keep it ahead of activity routing and core delegation.
const dispatchRuntimeMessage = createRuntimeMessageDispatcher({
  exportCliCredentials: () =>
    buildCliCredentialBlob(async (url, name, partitionedUnder) => {
      try {
        const details = partitionedUnder
          ? { url, name, partitionKey: { topLevelSite: partitionedUnder } }
          : { url, name };
        return (await browser.cookies.get(details))?.value ?? undefined;
      } catch {
        // Browsers without partitioned-cookie support reject `partitionKey`.
        return undefined;
      }
    }),
  resetExtension,
  handleActivityMessage,
  handleTwitchExtensionMessage: async (message) => {
    await extensionGrantCompletion.cancel(message.provider);
    return extensionHost.setEnabled(message.provider, message.enabled);
  },
  handleCoreMessage: async (message, sender) =>
    withExtensionSnapshot(await controller.handleMessage(message, sender)),
});

// Moonly Stream · multicuentas: cuentas secundarias de Twitch y Kick que farmean a
// la vez que la principal (la sesión del navegador), cada una con sus ajustes.
let principalKickLogin: { login?: string; at: number } | undefined;
// Una sola bóveda: dos instancias podrían crear dos claves a la vez.
const secretVault = new SecretVault(browser.storage.local, indexedDbKeyStore());
const accounts = createAccountsManager({
  storage: browser.storage.local,
  alarms: browser.alarms,
  vault: secretVault,
  fetch: (url, init) => fetch(url, init),
  webSocket: () => platformWebSocket,
  report: (events) => reportEvents(events),
  notify: async (title, message) => {
    await browser.notifications.create({
      type: "basic",
      iconUrl: browser.runtime.getURL("/icon/128.png"),
      title,
      message,
    });
  },
  translate,
  loadMainSettings: loadSettings,
  principalLogin: async (platform) => {
    if (platform === "twitch")
      return (await browser.cookies.get({ url: "https://www.twitch.tv", name: "login" }))?.value;
    // Kick no guarda el nombre en una cookie: se pregunta con la sesión del navegador.
    if (principalKickLogin && Date.now() - principalKickLogin.at < 10 * 60_000)
      return principalKickLogin.login;
    const user = await fetchKickInBackground<{ username?: string }>(
      "https://kick.com/api/v1/user",
    ).catch(() => undefined);
    principalKickLogin = { login: user?.username?.toLowerCase(), at: Date.now() };
    return principalKickLogin.login;
  },
  keepAlive: async () => {
    await browser.storage.session.set({ "moonly.loginHeartbeat": Date.now() });
  },
});

// Moonly Stream · proxy residencial (solo Chrome). Las credenciales comparten la
// bóveda cifrada de las cuentas.
const chromeProxySettings = import.meta.env.FIREFOX
  ? undefined
  : (globalThis as { chrome?: { proxy?: { settings?: unknown } } }).chrome?.proxy?.settings;
const proxy = createProxyManager({
  storage: browser.storage.local,
  vault: secretVault,
  proxySettings: chromeProxySettings as Parameters<typeof createProxyManager>[0]["proxySettings"],
  fetch: (url, init) => fetch(url, init),
});

// Los mensajes de cuentas solo los puede mandar una página de la extensión (el
// popup), nunca un content script de twitch.tv o kick.com.
function fromExtensionPage(sender: { id?: string; url?: string } | undefined): boolean {
  return (
    sender?.id === browser.runtime.id && Boolean(sender.url?.startsWith(`${extensionOrigin}/`))
  );
}

const ACCOUNT_SCOPE_BLOCKED = new Set([
  "setTwitchExtensionEnabled",
  "exportCliCredentials",
  "resetExtension",
  "getTabId",
]);

async function dispatchMessage(
  message: RuntimeMessage & { accountId?: unknown },
  sender: { id?: string; url?: string; tab?: { id?: number } } | undefined,
): Promise<unknown> {
  if (isAccountsMessage(message)) {
    if (!fromExtensionPage(sender)) throw new Error("not allowed");
    return accounts.handleMessage(message);
  }
  if (isProxyMessage(message)) {
    if (!fromExtensionPage(sender)) throw new Error("not allowed");
    return proxy.handleMessage(message);
  }
  if (typeof message.accountId === "string") {
    if (!fromExtensionPage(sender) || ACCOUNT_SCOPE_BLOCKED.has(message.type))
      throw new Error("not allowed");
    const { accountId, ...rest } = message;
    // La actividad es un solo registro; los eventos de cada cuenta van marcados.
    if (rest.type === "getActivity" || rest.type === "getActivitySessions") {
      // Con una cuenta abierta, la Actividad muestra solo lo suyo.
      const login = await accounts.accountLogin(accountId);
      if (!login) throw new Error("not allowed");
      return handleActivityMessage({ ...rest, account: login } as RuntimeMessage);
    }
    if (rest.type === "exportDiagnostics" || rest.type === "clearActivity")
      return handleActivityMessage(rest as RuntimeMessage);
    return accounts.handleScopedMessage(accountId, rest as CoreRuntimeMessage);
  }
  return dispatchRuntimeMessage(message, sender as Parameters<typeof dispatchRuntimeMessage>[1]);
}

export default defineBackground(() => {
  installChromeSocketHost();
  if (!import.meta.env.FIREFOX) installSelfUpdate();
  installSettingsBackup();
  // Moonly Stream · Chat IA (solo Chrome: necesita el documento offscreen para el audio)
  if (chromeOffscreen?.offscreen) {
    installChatBot({
      ensureDocument: async () => {
        if (!(await sharedDocumentOpen())) await createSharedDocument();
      },
    });
  }
  if (import.meta.env.FIREFOX) ensureSocketOriginListener();
  void platformOriginRulesReady();

  createCredentialHealthObserver(
    {
      addListener: (listener) => browser.cookies.onChanged.addListener(listener),
      removeListener: (listener) => browser.cookies.onChanged.removeListener(listener),
    },
    {
      invalidateAuthHealth: (platform) => {
        // A Twitch cookie change may be a different account: the providers
        // stop, and what the lane learned is dropped if the login changed.
        if (platform === "twitch") void extensionHost.credentialsChanged().catch(() => undefined);
        return controller.invalidateAuthHealth(platform);
      },
      checkAuthHealth: async (platform) => {
        await controller.checkAuthHealth(platform);
        if (platform === "twitch") await reconcileExtensions();
      },
    },
    createCredentialReader(credentialCookies),
  );

  browser.permissions.onAdded.addListener((details) => {
    void extensionGrantCompletion.added(details).catch(() => undefined);
  });
  browser.permissions.onRemoved.addListener((details) => {
    void extensionGrantCompletion.removed(details).catch(() => undefined);
    void extensionHost.removed(details).catch(() => undefined);
  });
  // The grant flow's own intent keys; the lane itself follows commits.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    void extensionGrantCompletion.changed(changes).catch(() => undefined);
  });
  // Runs on every MV3 wake/MV2 background start. Stored grants are verified;
  // provider credentials/resources are reacquired rather than restored.
  void reconcileExtensions();
  refreshToolbarStatus();

  browser.runtime.onInstalled.addListener(async (details) => {
    // A failed onboarding write must not skip the install setup below.
    await armOnboardingForLifecycle(details.reason).catch(() => undefined);
    await controller.ensureAlarm();
    // Stamp the install date once so the popup can time the rate/review nudge.
    // Set-if-missing (rather than gating on reason === "install") also backfills
    // a sane date for users upgrading from a pre-nudge version.
    await controller.ensureInstalledAt();

    // On a meaningful update (major/minor — not a patch bugfix, not a fresh
    // install), queue a popup notice so returning users can choose to see
    // what's new without an unsolicited browser tab interrupting them.
    const currentVersion = browser.runtime.getManifest().version;
    if (
      details.reason === "update"
      && isMinorOrMajorBump(details.previousVersion, currentVersion)
    ) {
      await savePendingChangelogVersion(currentVersion);
    }
  });

  browser.runtime.onStartup.addListener(async () => {
    await controller.handleStartup();
    await reconcileExtensions();
    await accounts.handleBrowserStartup().catch(() => undefined);
  });

  // Las alarmas del Chat IA (kac-*) no son trabajos de Moonly Stream: runBackgroundJob las ignora.
  // Las de cuentas secundarias (moonly-acct:<id>|<trabajo>) van a su propio motor.
  const mainAlarmListener = createBackgroundAlarmListener(controller);
  browser.alarms.onAlarm.addListener((alarm) => {
    if (parseAccountAlarm(alarm.name)) void accounts.runAlarm(alarm.name).catch(() => undefined);
    else mainAlarmListener(alarm);
  });
  void accounts.init().catch(() => undefined);

  // Proxy: credenciales en el desafío del proxy. Se registra arriba del todo para
  // que siga activo cada vez que el service worker despierta.
  const chromeWebRequest = (
    globalThis as {
      chrome?: {
        webRequest?: {
          onAuthRequired?: {
            addListener(
              cb: (details: never, callback?: (response: unknown) => void) => void,
              filter: { urls: string[] },
              spec: string[],
            ): void;
          };
          onCompleted?: {
            addListener(cb: (d: { requestId: string }) => void, f: { urls: string[] }): void;
          };
          onErrorOccurred?: {
            addListener(cb: (d: { requestId: string }) => void, f: { urls: string[] }): void;
          };
        };
      };
    }
  ).chrome?.webRequest;
  if (chromeProxySettings && chromeWebRequest?.onAuthRequired) {
    chromeWebRequest.onAuthRequired.addListener(
      (details, callback) => {
        void proxy
          .authFor(details)
          .catch(() => undefined)
          .then((response) => callback?.(response ?? {}));
      },
      { urls: ["<all_urls>"] },
      ["asyncBlocking"],
    );
    const done = (d: { requestId: string }) => proxy.requestFinished(d.requestId);
    chromeWebRequest.onCompleted?.addListener(done, { urls: ["<all_urls>"] });
    chromeWebRequest.onErrorOccurred?.addListener(done, { urls: ["<all_urls>"] });
    void proxy.apply().catch(() => undefined);
  }

  async function reconsiderTab(tabId: number, url: string | undefined): Promise<void> {
    if (!url) return;
    await controller.handleTabUpdated(tabId, url);
    // Ask for current playback rather than interpreting a platform URL as watching.
    try {
      const parsed = new URL(url);
      if (!["twitch.tv", "www.twitch.tv", "kick.com", "www.kick.com"].includes(parsed.hostname))
        return;
      await browser.tabs.sendMessage(tabId, { type: "requestPlaybackTelemetry" });
    } catch {
      // A newly opened/navigating tab may not have its content script yet.
      // Its initial report and periodic telemetry cover that case.
    }
  }

  browser.tabs.onCreated.addListener((tab) => {
    if (tab.id != null) void reconsiderTab(tab.id, tab.pendingUrl ?? tab.url);
  });
  browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === "complete") {
      void reconsiderTab(tabId, changeInfo.url ?? tab.url);
    }
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    void controller.handleTabRemoved(tabId);
  });

  // Capture the Client-Integrity token the live twitch.tv page sends on its own
  // GQL requests so the background can replay it on authenticated mutations
  // (drop claims). Registered at top level so it re-binds on each SW wake. The
  // background's own replays are seen here too, with tab id -1; the controller
  // ignores those.
  // requestHeaders exposes the custom Client-Integrity header; if a future
  // Chrome build hides it, add "extraHeaders" to this spec.
  browser.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      void controller.captureTwitchIntegrity(details.requestHeaders, details.tabId);
      return undefined;
    },
    { urls: ["https://gql.twitch.tv/*"] },
    ["requestHeaders"],
  );

  browser.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
    const ns = (message as { ns?: string } | undefined)?.ns;
    if (ns === "kac" || ns === "kac-host") return false; // mensajes del Chat IA
    void dispatchMessage(message, sender).then(sendResponse, () =>
      sendResponse(REQUEST_FAILED_RESPONSE),
    );
    return true;
  });
});
