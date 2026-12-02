// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AccountsView,
  type AccountsHostApi,
  type AccountsListingView,
} from "../../popup-ui/src/accounts";
import { scopedPopupAdapter } from "../src/accounts/popupScope";

// Como en las demás pruebas del popup: sin animaciones de salida en happy-dom.
vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>();
  const plain = ({
    children,
    layout: _l,
    initial: _i,
    animate: _a,
    exit: _e,
    transition: _t,
    ...rest
  }: Record<string, unknown> & { children?: React.ReactNode }) => (
    <div {...(rest as object)}>{children}</div>
  );
  return {
    ...actual,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    motion: { ...actual.motion, div: plain },
  };
});

let root: Root | undefined;

afterEach(() => {
  if (root) act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

const listing: AccountsListingView = {
  principal: { twitch: { login: "yo_twitch" }, kick: { login: "yo_kick" } },
  accounts: [
    {
      id: "acc-kick-1",
      platform: "kick",
      login: "segunda",
      displayName: "Segunda",
      addedAt: "2026-12-01T00:00:00.000Z",
      needsLogin: false,
      farming: true,
      auth: "healthy",
      watching: "canal_a",
      extraChannels: ["canal_b"],
    },
    {
      id: "acc-twitch-1",
      platform: "twitch",
      login: "otra",
      displayName: "Otra",
      addedAt: "2026-12-01T00:00:00.000Z",
      needsLogin: false,
      farming: false,
      extraChannels: [],
    },
  ],
};

function fakeApi(overrides: Partial<AccountsHostApi> = {}): AccountsHostApi {
  return {
    list: vi.fn(async () => listing),
    startLogin: vi.fn(async (platform) => ({
      status: "waiting" as const,
      platform,
      verificationUrl: "https://kick.com/tv/login?uuid=X&code=123456",
      userCode: "123456",
      expiresAt: Date.now() + 300_000,
    })),
    loginStatus: vi.fn(async () => ({ status: "idle" as const })),
    cancelLogin: vi.fn(async () => ({ status: "idle" as const })),
    remove: vi.fn(async () => listing),
    setFarming: vi.fn(async () => listing),
    openScope: vi.fn(),
    ...overrides,
  };
}

async function render(api: AccountsHostApi, platform: "twitch" | "kick" = "kick") {
  document.body.innerHTML = "<div id=app></div>";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.getElementById("app")!;
  await act(async () => {
    root = createRoot(container);
    root.render(
      <AccountsView
        api={api}
        initialPlatform={platform}
        openLink={() => undefined}
        copy={async () => true}
      />,
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return container;
}

describe("AccountsView", () => {
  it("lists each platform's accounts separately, principal first", async () => {
    const container = await render(fakeApi());
    expect(container.querySelector("[data-account=principal]")?.textContent).toContain("@yo_kick");
    expect(container.querySelector("[data-account=acc-kick-1]")?.textContent).toContain(
      "Viendo canal_a +1 canal",
    );
    expect(container.querySelector("[data-account=acc-twitch-1]")).toBeNull();

    await act(async () => {
      container.querySelector<HTMLElement>("[data-accounts-platform=twitch]")!.click();
    });
    expect(container.querySelector("[data-account=principal]")?.textContent).toContain(
      "@yo_twitch",
    );
    expect(container.querySelector("[data-account=acc-twitch-1]")?.textContent).toContain(
      "Pausada",
    );
  });

  it("shows the code and the link to approve a new Kick account", async () => {
    const api = fakeApi();
    const container = await render(api);
    await act(async () => {
      container.querySelector<HTMLElement>("[data-accounts-add]")!.click();
    });
    expect(api.startLogin).toHaveBeenCalledWith("kick");
    const panel = container.querySelector("[data-account-login]")!;
    expect(panel.textContent).toContain("123456");
    expect(panel.textContent).toContain("app de Kick");
    // QR con el enlace de aprobación, dibujado sin innerHTML.
    const qr = panel.querySelector("svg[data-qr-code]")!;
    expect(qr).not.toBeNull();
    expect(qr.querySelector("path")?.getAttribute("d")?.length).toBeGreaterThan(100);
  });

  it("opens an account's settings with Configurar", async () => {
    const api = fakeApi();
    const container = await render(api);
    const button = [
      ...container.querySelectorAll<HTMLElement>("[data-account=acc-kick-1] button"),
    ].find((b) => b.textContent?.includes("Configurar"))!;
    await act(async () => button.click());
    expect(api.openScope).toHaveBeenCalledWith({
      id: "acc-kick-1",
      platform: "kick",
      login: "segunda",
    });
  });
});

describe("scoped popup adapter", () => {
  it("tags every message with the account and pins its platform", async () => {
    const sent: unknown[] = [];
    const base = {
      send: async (message: unknown) => {
        sent.push(message);
        return undefined as never;
      },
      getStorage: async () => ({ "popup:selectedPlatform": "twitch" }),
      setStorage: vi.fn(async () => undefined),
      resetExtension: async () => undefined as never,
    } as never;
    const scope = { id: "acc-kick-1", platform: "kick" as const, login: "segunda" };
    const adapter = scopedPopupAdapter(base, scope, fakeApi({ scope }));
    await adapter.send({ type: "getSnapshot" });
    expect(sent).toEqual([{ type: "getSnapshot", accountId: "acc-kick-1" }]);
    expect(await adapter.getStorage("popup:selectedPlatform")).toEqual({
      "popup:selectedPlatform": "kick",
    });
    await adapter.setStorage({ "popup:selectedPlatform": "twitch" });
    expect((base as { setStorage: ReturnType<typeof vi.fn> }).setStorage).not.toHaveBeenCalled();
    expect(adapter.resetExtension).toBeUndefined();
  });
});
