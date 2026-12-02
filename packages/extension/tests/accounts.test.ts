import { describe, expect, it, vi } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { SecretVault, VAULT_PREFIX, indexedDbKeyStore } from "../src/accounts/vault";
import {
  TWITCH_SMARTBOX_CLIENT_ID,
  createKickTvLink,
  identifyAccount,
  startKickTvLogin,
  startTwitchDeviceLogin,
} from "../src/accounts/deviceLogin";
import { ACCOUNTS_KEY, accountSettingsKey, loadAccounts } from "../src/accounts/registry";
import {
  accountAlarmName,
  accountJobScheduler,
  initialAccountSettings,
  parseAccountAlarm,
} from "../src/accounts/runtime";
import { createAccountsManager } from "../src/accounts/manager";
import { DEFAULT_SETTINGS } from "@moonly-farm/shared/settings";

function memoryArea() {
  const data = new Map<string, unknown>();
  return {
    data,
    async get(keys: string | string[]) {
      const list = typeof keys === "string" ? [keys] : keys;
      return Object.fromEntries(list.filter((k) => data.has(k)).map((k) => [k, data.get(k)]));
    },
    async set(items: Record<string, unknown>) {
      for (const [k, v] of Object.entries(items)) data.set(k, structuredClone(v));
    },
    async remove(keys: string | string[]) {
      for (const k of typeof keys === "string" ? [keys] : keys) data.delete(k);
    },
  };
}

function memoryKeys() {
  let key: CryptoKey | undefined;
  return { load: async () => key, save: async (k: CryptoKey) => void (key = k) };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("SecretVault", () => {
  it("round-trips a secret and never stores it in plain text", async () => {
    const area = memoryArea();
    const vault = new SecretVault(area, memoryKeys());
    await vault.put("acct-1234", "gsk_super_secret_token");
    const stored = JSON.stringify([...area.data.values()]);
    expect(stored).not.toContain("gsk_super_secret_token");
    expect(await vault.get("acct-1234")).toBe("gsk_super_secret_token");
    await vault.remove("acct-1234");
    expect(await vault.get("acct-1234")).toBeUndefined();
  });

  it("uses a fresh IV per write", async () => {
    const area = memoryArea();
    const vault = new SecretVault(area, memoryKeys());
    await vault.put("a-12345678", "same");
    const first = area.data.get(`${VAULT_PREFIX}a-12345678`);
    await vault.put("a-12345678", "same");
    expect(area.data.get(`${VAULT_PREFIX}a-12345678`)).not.toEqual(first);
  });

  it("cannot read secrets once the key is lost", async () => {
    const area = memoryArea();
    await new SecretVault(area, memoryKeys()).put("a-12345678", "token");
    expect(await new SecretVault(area, memoryKeys()).get("a-12345678")).toBeUndefined();
  });

  it("keeps a non-extractable key in IndexedDB across vault instances", async () => {
    const factory = new IDBFactory();
    const area = memoryArea();
    await new SecretVault(area, indexedDbKeyStore("test-vault", factory)).put("a-12345678", "t0k");
    const reopened = new SecretVault(area, indexedDbKeyStore("test-vault", factory));
    expect(await reopened.get("a-12345678")).toBe("t0k");
    const key = await indexedDbKeyStore("test-vault", factory).load();
    expect(key?.extractable).toBe(false);
  });
});

describe("device login", () => {
  it("runs Twitch's device flow with the Smart TV client and without cookies", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.credentials).toBe("omit");
      if (url.endsWith("/device"))
        return json({
          device_code: "dev",
          user_code: "ABCD1234",
          verification_uri: "https://www.twitch.tv/activate",
          interval: 5,
          expires_in: 1800,
        });
      const body = String(init?.body);
      expect(body).toContain(`client_id=${TWITCH_SMARTBOX_CLIENT_ID}`);
      return fetchImpl.mock.calls.length < 3
        ? json({ message: "authorization_pending" }, 400)
        : json({ access_token: "tok" });
    });
    const flow = await startTwitchDeviceLogin(fetchImpl);
    expect(flow.userCode).toBe("ABCD1234");
    expect(await flow.poll()).toEqual({ status: "pending" });
    expect(await flow.poll()).toEqual({ status: "approved", token: "tok" });
  });

  it("builds Kick's TV link and treats a reply without token as pending", async () => {
    const link = createKickTvLink({ uuid: () => "abc-def", code: () => "123456" });
    expect(link.verificationUrl).toBe("https://kick.com/tv/login?uuid=ABC-DEF&code=123456");
    let approved = false;
    const flow = startKickTvLogin(async (url, init) => {
      expect(url).toBe("https://kick.com/api/tv/link/authenticate/ABC-DEF");
      expect(init?.credentials).toBe("omit");
      expect(JSON.parse(String(init?.body))).toEqual({ key: "123456" });
      return json(approved ? { token: "kick-token" } : {});
    }, link);
    expect(await flow.poll()).toEqual({ status: "pending" });
    approved = true;
    expect(await flow.poll()).toEqual({ status: "approved", token: "kick-token" });
  });

  it("identifies each platform's account from its own token", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const auth = new Headers(init?.headers).get("authorization");
      if (url.includes("twitch")) {
        expect(auth).toBe("OAuth t1");
        return json({ login: "OtraCuenta", user_id: "42" });
      }
      expect(auth).toBe("Bearer k1");
      return json({ username: "Kicker", id: 7 });
    });
    expect(await identifyAccount("twitch", "t1", fetchImpl)).toEqual({
      login: "otracuenta",
      displayName: "OtraCuenta",
      userId: "42",
    });
    expect(await identifyAccount("kick", "k1", fetchImpl)).toEqual({
      login: "kicker",
      displayName: "Kicker",
      userId: "7",
    });
  });
});

describe("account runtime helpers", () => {
  it("namespaces each account's alarms", async () => {
    expect(parseAccountAlarm(accountAlarmName("id-1", "moonly-farm.tick.kick"))).toEqual({
      accountId: "id-1",
      job: "moonly-farm.tick.kick",
    });
    expect(parseAccountAlarm("moonly-farm.tick.kick")).toBeUndefined();
    const created: string[] = [];
    const jobs = accountJobScheduler("id-1", {
      create: (name) => void created.push(name),
      get: async () => undefined,
      clear: async () => true,
      getAll: async () => [],
    });
    await jobs.ensure("moonly-farm.watch", { periodInMinutes: 1 });
    expect(created).toEqual(["moonly-acct:id-1|moonly-farm.watch"]);
  });

  it("starts a new account from the main settings with only its platform on", () => {
    const main = {
      ...DEFAULT_SETTINGS,
      platform: {
        ...DEFAULT_SETTINGS.platform,
        twitch: { ...DEFAULT_SETTINGS.platform.twitch, enabled: true },
        kick: { ...DEFAULT_SETTINGS.platform.kick, enabled: false, watchlistChannels: ["x"] },
      },
    };
    const settings = initialAccountSettings(main, "kick");
    expect(settings.platform.kick.enabled).toBe(true);
    expect(settings.platform.twitch.enabled).toBe(false);
    expect(settings.platform.kick.watchlistChannels).toEqual(["x"]);
  });
});

describe("accounts manager", () => {
  function manager(principal: string | undefined = "principal") {
    const storage = memoryArea();
    const timers: Array<() => void> = [];
    const alarms = {
      create: vi.fn(),
      get: vi.fn(async () => undefined),
      clear: vi.fn(async () => true),
      getAll: vi.fn(async () => []),
    };
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("/authenticate/")) return json({ token: "kick-secret" });
      if (url.endsWith("/api/v1/user")) return json({ username: "Segunda", id: 9 });
      return json({}, 404);
    });
    const vault = new SecretVault(storage, memoryKeys());
    const m = createAccountsManager({
      storage,
      alarms,
      vault,
      fetch: fetchImpl,
      webSocket: () => () => {
        throw new Error("no sockets in tests");
      },
      report: async () => undefined,
      notify: async () => undefined,
      loadMainSettings: async () => DEFAULT_SETTINGS,
      principalLogin: async (platform) => (platform === "kick" ? principal : undefined),
      keepAlive: async () => undefined,
      setTimer: (fn) => timers.push(fn),
      clearTimer: () => undefined,
    });
    const flush = async () => {
      const fn = timers.shift();
      fn?.();
      for (let i = 0; i < 100; i++) {
        const status = (await m.handleMessage({ type: "accounts:loginStatus" })) as {
          status: string;
        };
        if (status.status !== "waiting") return;
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    return { m, storage, alarms, flush };
  }

  it("adds a Kick account once approved, keeping the token only in the vault", async () => {
    const { m, storage, flush } = manager();
    const started = (await m.handleMessage({ type: "accounts:startLogin", platform: "kick" })) as {
      status: string;
      verificationUrl: string;
    };
    expect(started.status).toBe("waiting");
    expect(started.verificationUrl).toMatch(/^https:\/\/kick\.com\/tv\/login\?uuid=/);
    await flush();
    expect(await m.handleMessage({ type: "accounts:loginStatus" })).toEqual({
      status: "done",
      platform: "kick",
      login: "segunda",
    });
    const accounts = await loadAccounts(storage);
    expect(accounts.map((a) => [a.platform, a.login])).toEqual([["kick", "segunda"]]);
    expect(JSON.stringify(storage.data.get(ACCOUNTS_KEY))).not.toContain("kick-secret");
    expect(JSON.stringify([...storage.data.entries()])).not.toContain("kick-secret");
    expect(storage.data.has(accountSettingsKey(accounts[0]!.id))).toBe(true);
  });

  it("refuses the browser's own account", async () => {
    const { m, flush } = manager("segunda");
    await m.handleMessage({ type: "accounts:startLogin", platform: "kick" });
    await flush();
    expect(await m.handleMessage({ type: "accounts:loginStatus" })).toEqual({
      status: "error",
      platform: "kick",
      error: "Esa es tu cuenta principal (la del navegador)",
    });
  });

  it("removes an account with its secret, settings and alarms", async () => {
    const { m, storage, alarms, flush } = manager();
    await m.handleMessage({ type: "accounts:startLogin", platform: "kick" });
    await flush();
    const [account] = await loadAccounts(storage);
    alarms.getAll.mockResolvedValueOnce([
      { name: accountAlarmName(account!.id, "moonly-farm.tick.kick") },
      { name: "moonly-farm.tick.kick" },
    ] as never);
    await m.handleMessage({ type: "accounts:remove", id: account!.id });
    expect(await loadAccounts(storage)).toEqual([]);
    expect([...storage.data.keys()].filter((k) => k.includes(account!.id))).toEqual([]);
    expect(alarms.clear).toHaveBeenCalledWith(
      accountAlarmName(account!.id, "moonly-farm.tick.kick"),
    );
    expect(alarms.clear).not.toHaveBeenCalledWith("moonly-farm.tick.kick");
  });
});
