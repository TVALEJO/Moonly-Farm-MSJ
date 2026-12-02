import { describe, expect, it, vi } from "vitest";
import {
  buildPacScript,
  normalizeProxyConfig,
  parseCloudflareTrace,
  PROXY_CONFIG_KEY,
  PROXY_VAULT_ID,
  proxyAuth,
} from "../src/proxy/proxyConfig";
import { createProxyManager } from "../src/proxy/proxyManager";

function runPac(script: string, host: string): string {
  const dnsDomainIs = (h: string, d: string) => h.endsWith(d);
  // eslint-disable-next-line no-new-func
  const fn = new Function("dnsDomainIs", `${script}; return FindProxyForURL;`)(dnsDomainIs) as (
    url: string,
    host: string,
  ) => string;
  return fn(`https://${host}/`, host);
}

describe("proxy config", () => {
  it("normalizes bad input and never enables without a host", () => {
    const config = normalizeProxyConfig({
      enabled: true,
      host: "bad host!",
      port: 99999,
      country: "col",
    });
    expect(config).toMatchObject({ enabled: false, host: "", port: 8080, country: "co" });
    expect(config.platforms).toEqual({ twitch: true, kick: true });
  });

  it("routes only the chosen platforms' hosts through the proxy", () => {
    const pac = buildPacScript(
      normalizeProxyConfig({
        enabled: true,
        host: "geo.iproyal.com",
        port: 12321,
        platforms: { twitch: false, kick: true },
      }),
    );
    expect(runPac(pac, "kick.com")).toBe("PROXY geo.iproyal.com:12321");
    expect(runPac(pac, "ws-us2.pusher.com")).toBe("PROXY geo.iproyal.com:12321");
    expect(runPac(pac, "www.twitch.tv")).toBe("DIRECT");
    expect(runPac(pac, "google.com")).toBe("DIRECT");
    // Un dominio que solo termina igual no cuenta.
    expect(runPac(pac, "notkick.com")).toBe("DIRECT");
  });

  it("adds the country where each provider expects it", () => {
    const creds = { username: "u", password: "p" };
    const at = (provider: string) =>
      proxyAuth(normalizeProxyConfig({ provider, host: "h" }), creds);
    expect(at("brightdata")).toEqual({ username: "u-country-co", password: "p" });
    expect(at("oxylabs")).toEqual({ username: "customer-u-cc-CO", password: "p" });
    expect(at("decodo")).toEqual({ username: "user-u-country-co", password: "p" });
    expect(at("iproyal")).toEqual({ username: "u", password: "p_country-co" });
    expect(at("custom")).toEqual(creds);
  });

  it("reads the exit IP and country from Cloudflare's trace", () => {
    expect(parseCloudflareTrace("fl=1\nip=181.1.2.3\nloc=CO\n")).toEqual({
      ip: "181.1.2.3",
      country: "CO",
    });
  });
});

function setup(stored: Record<string, unknown> = {}, secret?: string) {
  const data: Record<string, unknown> = { ...stored };
  const settings = {
    get: vi.fn(async () => ({ levelOfControl: "controllable_by_this_extension" })),
    set: vi.fn(async () => undefined),
    clear: vi.fn(async () => undefined),
  };
  const vault = {
    secret,
    get: vi.fn(async () => vault.secret),
    put: vi.fn(async (_id: string, value: string) => {
      vault.secret = value;
    }),
    remove: vi.fn(async () => {
      vault.secret = undefined;
    }),
  };
  const manager = createProxyManager({
    storage: {
      get: async (key) => ({ [key]: data[key] }),
      set: async (items) => void Object.assign(data, items),
    },
    vault: vault as never,
    proxySettings: settings,
    fetch: vi.fn(async () => new Response("ip=181.1.2.3\nloc=CO\n")) as never,
  });
  return { manager, settings, vault, data };
}

describe("proxy manager", () => {
  it("saves credentials to the vault, never to storage or the status", async () => {
    const { manager, vault, data, settings } = setup();
    const status = await manager.handleMessage({
      type: "proxy:save",
      config: { enabled: true, provider: "custom", host: "proxy.example", port: 8000 },
      credentials: { username: "user", password: "secreto" },
    });
    expect(vault.put).toHaveBeenCalledWith(
      PROXY_VAULT_ID,
      JSON.stringify({ username: "user", password: "secreto" }),
    );
    expect(JSON.stringify(data)).not.toContain("secreto");
    expect(JSON.stringify(status)).not.toContain("secreto");
    expect(status).toMatchObject({ hasCredentials: true, applied: true });
    expect(settings.set).toHaveBeenCalledWith(
      expect.objectContaining({ value: expect.objectContaining({ mode: "pac_script" }) }),
    );
  });

  it("refuses SOCKS5 with a username and password", async () => {
    const { manager, vault } = setup();
    const status = (await manager.handleMessage({
      type: "proxy:save",
      config: { enabled: true, scheme: "socks5", host: "proxy.example", port: 1080 },
      credentials: { username: "u", password: "p" },
    })) as { error?: string };
    expect(status.error).toContain("SOCKS5");
    expect(vault.put).not.toHaveBeenCalled();
  });

  it("answers only its own proxy's challenge and gives up after repeated failures", async () => {
    const { manager } = setup(
      {
        [PROXY_CONFIG_KEY]: {
          enabled: true,
          provider: "brightdata",
          host: "brd.superproxy.io",
          port: 33335,
        },
      },
      JSON.stringify({ username: "brd-customer-x", password: "p" }),
    );
    expect(await manager.authFor({ requestId: "1", isProxy: false })).toBeUndefined();
    expect(
      await manager.authFor({
        requestId: "1",
        isProxy: true,
        challenger: { host: "evil.example", port: 1 },
      }),
    ).toBeUndefined();
    const challenge = {
      requestId: "2",
      isProxy: true,
      challenger: { host: "brd.superproxy.io", port: 33335 },
    };
    expect(await manager.authFor(challenge)).toEqual({
      authCredentials: { username: "brd-customer-x-country-co", password: "p" },
    });
    await manager.authFor(challenge);
    expect(await manager.authFor(challenge)).toEqual({ cancel: true });
  });

  it("tests through Kick and restores the saved setup", async () => {
    const { manager, settings } = setup({
      [PROXY_CONFIG_KEY]: { enabled: false, host: "proxy.example", port: 8000 },
    });
    const result = await manager.handleMessage({ type: "proxy:test" });
    expect(result).toMatchObject({
      ok: true,
      ip: "181.1.2.3",
      country: "CO",
      countryMatches: true,
    });
    expect(settings.set).toHaveBeenCalledTimes(1);
    expect(settings.clear).toHaveBeenCalledTimes(1);
  });

  it("does not take over a proxy another extension controls", async () => {
    const { manager, settings } = setup();
    settings.get.mockResolvedValue({ levelOfControl: "controlled_by_other_extensions" });
    const status = await manager.handleMessage({
      type: "proxy:save",
      config: { enabled: true, host: "proxy.example", port: 8000 },
    });
    expect(settings.set).not.toHaveBeenCalled();
    expect(status).toMatchObject({ blockedByOther: true, applied: false });
  });
});
