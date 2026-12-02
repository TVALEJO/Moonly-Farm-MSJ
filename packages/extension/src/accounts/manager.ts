import type { CoreRuntimeMessage } from "@moonly-farm/shared/messages";
import type { ExtensionSettings, Platform } from "@moonly-farm/shared/models";
import { withSchemaVersion } from "@moonly-farm/shared/settingsSchema";
import {
  type AccountIdentity,
  type DeviceLoginFlow,
  type FetchLike,
  identifyAccount,
  startKickTvLogin,
  startTwitchDeviceLogin,
} from "./deviceLogin";
import {
  type AccountRecord,
  type AccountSecret,
  MAX_ACCOUNTS_PER_PLATFORM,
  accountSettingsKey,
  accountStateKey,
  loadAccounts,
  newAccountId,
  saveAccounts,
} from "./registry";
import {
  type AccountController,
  type AccountRuntimeDeps,
  clearAccountAlarms,
  createAccountController,
  initialAccountSettings,
  parseAccountAlarm,
} from "./runtime";
import type { SecretVault } from "./vault";

// Moonly Stream · gestor de cuentas secundarias (vive en el service worker).
//
// Arranca un controlador del motor por cuenta, enruta sus alarmas, guía el
// inicio de sesión por código y responde a los mensajes del popup. Los mensajes
// solo se aceptan desde páginas de la propia extensión (ver isExtensionPage en
// background.ts): un content script en twitch.tv/kick.com no puede usarlos.

export type LoginStatus =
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

export interface AccountSummary {
  id: string;
  platform: Platform;
  login: string;
  displayName: string;
  addedAt: string;
  // Sin token legible (bóveda perdida): hay que volver a iniciar sesión.
  needsLogin: boolean;
  farming: boolean;
  auth?: string;
  watching?: string;
  extraChannels: string[];
}

export interface AccountsListing {
  principal: Record<Platform, { login?: string }>;
  accounts: AccountSummary[];
}

export type AccountsMessage =
  | { type: "accounts:list" }
  | { type: "accounts:startLogin"; platform: Platform }
  | { type: "accounts:loginStatus" }
  | { type: "accounts:cancelLogin" }
  | { type: "accounts:remove"; id: string }
  | { type: "accounts:setFarming"; id: string; enabled: boolean };

export function isAccountsMessage(message: unknown): message is AccountsMessage {
  const type = (message as { type?: unknown } | undefined)?.type;
  return typeof type === "string" && type.startsWith("accounts:");
}

export interface AccountsManagerDeps extends AccountRuntimeDeps {
  vault: SecretVault;
  fetch: FetchLike;
  loadMainSettings(): Promise<ExtensionSettings>;
  principalLogin(platform: Platform): Promise<string | undefined>;
  // Una llamada a una API de la extensión, para que Chrome no duerma el service
  // worker mientras se espera la aprobación del código.
  keepAlive(): Promise<void>;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  now?(): number;
}

interface Running {
  record: AccountRecord;
  controller?: AccountController;
}

interface PendingLogin {
  flow: DeviceLoginFlow;
  expiresAt: number;
  intervalMs: number;
  timer?: unknown;
}

const SLOW_DOWN_STEP_MS = 5_000;

export function createAccountsManager(deps: AccountsManagerDeps) {
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = deps.now ?? Date.now;
  const running = new Map<string, Running>();
  let ready: Promise<void> | undefined;
  let pending: PendingLogin | undefined;
  let loginStatus: LoginStatus = { status: "idle" };

  async function readSecret(id: string): Promise<AccountSecret | undefined> {
    const raw = await deps.vault.get(id);
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as Partial<AccountSecret>;
      return typeof parsed.token === "string" && parsed.token
        ? { token: parsed.token, ...(parsed.clientId ? { clientId: parsed.clientId } : {}) }
        : undefined;
    } catch {
      return undefined;
    }
  }

  async function startRuntime(record: AccountRecord): Promise<Running> {
    const secret = await readSecret(record.id);
    const entry: Running = { record };
    if (secret) entry.controller = createAccountController(record, secret, deps);
    running.set(record.id, entry);
    return entry;
  }

  /** Arranca los controladores de las cuentas guardadas (en cada arranque del worker). */
  function init(): Promise<void> {
    ready ??= (async () => {
      for (const record of await loadAccounts(deps.storage)) await startRuntime(record);
    })();
    return ready;
  }

  async function handleBrowserStartup(): Promise<void> {
    await init();
    await Promise.all(
      [...running.values()].map((r) => r.controller?.handleStartup().catch(() => undefined)),
    );
  }

  /** Una alarma de cuenta. Devuelve false si no era de ninguna cuenta. */
  async function runAlarm(name: string): Promise<boolean> {
    const parsed = parseAccountAlarm(name);
    if (!parsed) return false;
    await init();
    const entry = running.get(parsed.accountId);
    if (entry?.controller) await entry.controller.runJob(parsed.job);
    else await deps.alarms.clear(name); // alarma huérfana de una cuenta borrada
    return true;
  }

  async function controllerFor(id: string): Promise<AccountController> {
    await init();
    const controller = running.get(id)?.controller;
    if (!controller) throw new Error("Esa cuenta necesita iniciar sesión de nuevo");
    return controller;
  }

  /** El nombre de una cuenta secundaria (el que marca sus eventos de Actividad). */
  async function accountLogin(id: string): Promise<string | undefined> {
    await init();
    return running.get(id)?.record.login;
  }

  /** Un mensaje del popup para el motor de una cuenta (ver la vista con ámbito de cuenta). */
  async function handleScopedMessage(id: string, message: CoreRuntimeMessage): Promise<unknown> {
    return (await controllerFor(id)).handleMessage(message);
  }

  async function summary(entry: Running): Promise<AccountSummary> {
    const { record, controller } = entry;
    const base: AccountSummary = {
      id: record.id,
      platform: record.platform,
      login: record.login,
      displayName: record.displayName,
      addedAt: record.addedAt,
      needsLogin: !controller,
      farming: false,
      extraChannels: [],
    };
    if (!controller) return base;
    try {
      const snap = (await controller.handleMessage({ type: "getSnapshot" })) as {
        settings: ExtensionSettings;
        state: {
          authHealth: Record<Platform, { status: string }>;
          sessions: Record<Platform, { channel?: { username: string } }>;
          extraChannels?: Partial<Record<Platform, { channels: string[] }>>;
        };
      };
      const p = record.platform;
      return {
        ...base,
        farming: snap.settings.platform[p].enabled,
        auth: snap.state.authHealth[p]?.status,
        ...(snap.state.sessions[p]?.channel?.username
          ? { watching: snap.state.sessions[p].channel!.username }
          : {}),
        extraChannels: snap.state.extraChannels?.[p]?.channels ?? [],
      };
    } catch {
      return base;
    }
  }

  async function list(): Promise<AccountsListing> {
    await init();
    const [twitch, kick] = await Promise.all([
      deps.principalLogin("twitch").catch(() => undefined),
      deps.principalLogin("kick").catch(() => undefined),
    ]);
    return {
      principal: {
        twitch: twitch ? { login: twitch } : {},
        kick: kick ? { login: kick } : {},
      },
      accounts: await Promise.all([...running.values()].map(summary)),
    };
  }

  function stopPolling(): void {
    if (pending?.timer !== undefined) clearTimer(pending.timer);
    pending = undefined;
  }

  async function addAccount(
    platform: Platform,
    identity: AccountIdentity,
    secret: AccountSecret,
  ): Promise<AccountRecord> {
    const accounts = await loadAccounts(deps.storage);
    const principal = (await deps.principalLogin(platform).catch(() => undefined))?.toLowerCase();
    if (principal && principal === identity.login)
      throw new Error("Esa es tu cuenta principal (la del navegador)");
    if (accounts.some((a) => a.platform === platform && a.login === identity.login))
      throw new Error("Esa cuenta ya está añadida");
    if (accounts.filter((a) => a.platform === platform).length >= MAX_ACCOUNTS_PER_PLATFORM)
      throw new Error(`Máximo ${MAX_ACCOUNTS_PER_PLATFORM} cuentas por plataforma`);
    const record: AccountRecord = {
      id: newAccountId(),
      platform,
      login: identity.login,
      displayName: identity.displayName,
      ...(identity.userId ? { userId: identity.userId } : {}),
      addedAt: new Date(now()).toISOString(),
    };
    await deps.vault.put(record.id, JSON.stringify(secret));
    const settings = initialAccountSettings(await deps.loadMainSettings(), platform);
    await deps.storage.set({ [accountSettingsKey(record.id)]: withSchemaVersion(settings) });
    await saveAccounts(deps.storage, [...accounts, record]);
    await init();
    const entry = await startRuntime(record);
    await entry.controller?.ensureAlarm().catch(() => undefined);
    return record;
  }

  function schedulePoll(): void {
    const current = pending;
    if (!current) return;
    current.timer = setTimer(() => void pollOnce(current), current.intervalMs);
  }

  async function pollOnce(current: PendingLogin): Promise<void> {
    if (pending !== current) return;
    const platform = current.flow.platform;
    if (now() >= current.expiresAt) {
      stopPolling();
      loginStatus = { status: "error", platform, error: "El código caducó. Genera otro." };
      return;
    }
    try {
      await deps.keepAlive().catch(() => undefined);
      const result = await current.flow.poll();
      if (pending !== current) return;
      if (result.status === "approved") {
        stopPolling();
        const secret: AccountSecret = {
          token: result.token,
          ...(current.flow.clientId ? { clientId: current.flow.clientId } : {}),
        };
        const identity = await identifyAccount(platform, result.token, deps.fetch);
        const record = await addAccount(platform, identity, secret);
        loginStatus = { status: "done", platform, login: record.login };
        return;
      }
      if (result.status === "slow_down") current.intervalMs += SLOW_DOWN_STEP_MS;
      schedulePoll();
    } catch (error) {
      if (pending === current) stopPolling();
      loginStatus = {
        status: "error",
        platform,
        error: error instanceof Error ? error.message : "No se pudo iniciar sesión",
      };
    }
  }

  async function startLogin(platform: Platform): Promise<LoginStatus> {
    stopPolling();
    const flow =
      platform === "twitch"
        ? await startTwitchDeviceLogin(deps.fetch)
        : startKickTvLogin(deps.fetch);
    pending = { flow, expiresAt: now() + flow.expiresInMs, intervalMs: flow.intervalMs };
    loginStatus = {
      status: "waiting",
      platform,
      verificationUrl: flow.verificationUrl,
      userCode: flow.userCode,
      expiresAt: pending.expiresAt,
    };
    schedulePoll();
    return loginStatus;
  }

  async function remove(id: string): Promise<void> {
    await init();
    const entry = running.get(id);
    entry?.controller?.shutdown();
    running.delete(id);
    await clearAccountAlarms(id, deps.alarms);
    await deps.vault.remove(id);
    await deps.storage.remove([accountSettingsKey(id), accountStateKey(id)]);
    await saveAccounts(
      deps.storage,
      (await loadAccounts(deps.storage)).filter((a) => a.id !== id),
    );
  }

  async function setFarming(id: string, enabled: boolean): Promise<void> {
    const entry = running.get(id) ?? (await init(), running.get(id));
    if (!entry?.controller) throw new Error("Esa cuenta necesita iniciar sesión de nuevo");
    await entry.controller.handleMessage({
      type: "setPlatformEnabled",
      platform: entry.record.platform,
      enabled,
    });
  }

  /** Tras un "Restablecer": el almacenamiento ya está vacío, se paran los motores. */
  function resetAll(): void {
    stopPolling();
    loginStatus = { status: "idle" };
    for (const entry of running.values()) entry.controller?.shutdown();
    running.clear();
    ready = undefined;
  }

  async function handleMessage(message: AccountsMessage): Promise<unknown> {
    switch (message.type) {
      case "accounts:list":
        return list();
      case "accounts:startLogin":
        if (message.platform !== "twitch" && message.platform !== "kick")
          throw new Error("Plataforma no válida");
        return startLogin(message.platform);
      case "accounts:loginStatus":
        return loginStatus;
      case "accounts:cancelLogin":
        stopPolling();
        loginStatus = { status: "idle" };
        return loginStatus;
      case "accounts:remove":
        await remove(message.id);
        return list();
      case "accounts:setFarming":
        await setFarming(message.id, message.enabled === true);
        return list();
    }
  }

  return {
    init,
    handleBrowserStartup,
    runAlarm,
    handleMessage,
    handleScopedMessage,
    accountLogin,
    resetAll,
  };
}

export type AccountsManager = ReturnType<typeof createAccountsManager>;
