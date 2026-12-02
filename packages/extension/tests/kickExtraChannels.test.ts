import { describe, expect, it, vi } from "vitest";
import { DEFAULT_STATE } from "@moonly-farm/core/defaults";
import {
  createKickExtraChannels,
  kickExtraChannelCandidates,
  kickExtraChannelSlots,
} from "@moonly-farm/core/kickExtraChannels";
import type { TablessWatchController } from "@moonly-farm/core/tablessWatch";
import {
  DEFAULT_ENGINE_SETTINGS,
  kickConcurrentChannels,
  mergeEngineSettings,
} from "@moonly-farm/shared/settings";
import type { EngineSettings, SchedulerState } from "@moonly-farm/shared/models";

function settingsWith(kick: Partial<EngineSettings["platform"]["kick"]>): EngineSettings {
  return mergeEngineSettings({
    ...DEFAULT_ENGINE_SETTINGS,
    platform: {
      ...DEFAULT_ENGINE_SETTINGS.platform,
      kick: { ...DEFAULT_ENGINE_SETTINGS.platform.kick, enabled: true, ...kick },
    },
  });
}

function stateWith(primary?: string): SchedulerState {
  return {
    ...DEFAULT_STATE,
    authHealth: {
      ...DEFAULT_STATE.authHealth,
      kick: { ...DEFAULT_STATE.authHealth.kick, status: "healthy" },
    },
    sessions: {
      ...DEFAULT_STATE.sessions,
      kick: {
        ...DEFAULT_STATE.sessions.kick,
        ...(primary
          ? {
              channel: {
                platform: "kick" as const,
                username: primary,
                displayName: primary,
                url: `https://kick.com/${primary}`,
              },
            }
          : {}),
      },
    },
  };
}

describe("kick concurrent channels setting", () => {
  it("defaults to one channel and clamps to the supported range", () => {
    // Sin elegir no se guarda (así no entra en los ajustes del CLI) y vale 1.
    expect(mergeEngineSettings(undefined).platform.kick.concurrentChannels).toBeUndefined();
    expect(kickConcurrentChannels(mergeEngineSettings(undefined))).toBe(1);
    expect(settingsWith({ concurrentChannels: 9 }).platform.kick.concurrentChannels).toBe(4);
    expect(settingsWith({ concurrentChannels: 0 }).platform.kick.concurrentChannels).toBe(1);
  });

  it("wants no extra channels while Kick is off, signed out or set to one", () => {
    expect(kickExtraChannelSlots(settingsWith({ concurrentChannels: 3 }), stateWith())).toBe(2);
    expect(kickExtraChannelSlots(settingsWith({ concurrentChannels: 1 }), stateWith())).toBe(0);
    expect(
      kickExtraChannelSlots(settingsWith({ concurrentChannels: 3, enabled: false }), stateWith()),
    ).toBe(0);
    expect(kickExtraChannelSlots(settingsWith({ concurrentChannels: 3 }), DEFAULT_STATE)).toBe(0);
  });

  it("keeps watchlist order, skipping the farmed channel and excluded ones", () => {
    const settings = settingsWith({
      watchlistChannels: ["Alfa", "beta", "gamma", "delta"],
      excludedChannels: ["gamma"],
    });
    expect(kickExtraChannelCandidates(settings, stateWith("beta"))).toEqual(["alfa", "delta"]);
  });
});

describe("kick extra channels service", () => {
  function harness(live: Record<string, boolean>) {
    let settings = settingsWith({ concurrentChannels: 3, watchlistChannels: ["a", "b", "c", "d"] });
    let state = stateWith("a");
    const watchers: Array<TablessWatchController & { channel?: string; stopped: boolean }> = [];
    const adapter = {
      checkChannel: vi.fn(async (channel: { username: string }) => ({
        live: live[channel.username] ?? false,
        categoryMatches: true,
        candidate: channel,
      })),
      createTablessWatcher: () => {
        const watcher = {
          platform: "kick" as const,
          channelUrl: undefined,
          channel: undefined as string | undefined,
          stopped: false,
          start: vi.fn(async (channel: { username: string }) => {
            watcher.channel = channel.username;
          }),
          tick: vi.fn(async () => ({ ok: true, live: live[watcher.channel ?? ""] ?? false })),
          drainEvents: () => [],
          stop: vi.fn(async () => {
            watcher.stopped = true;
          }),
        };
        watchers.push(watcher);
        return watcher;
      },
    };
    const ports = {
      storage: {
        loadSettings: async () => settings,
        loadState: async () => state,
      },
      jobs: { ensure: vi.fn(async () => undefined) },
    };
    const service = createKickExtraChannels(
      ports as never,
      { lifecycleSlice: { controllerShutdown: false } } as never,
      {
        createAdapter: () => adapter as never,
        persistPlatformState: async (_platform: string, next: SchedulerState) => {
          state = next;
          return true;
        },
        reportBestEffort: async () => undefined,
        withEventCollector: async (fn: (emit: () => void, events: unknown[]) => Promise<void>) =>
          fn(() => undefined, []),
        withStateLock: async (fn: () => Promise<void>) => fn(),
      } as never,
    );
    return {
      service,
      watchers,
      adapter,
      get state() {
        return state;
      },
      setSettings(next: EngineSettings) {
        settings = next;
      },
    };
  }

  it("watches the next live watchlist channels, never the farmed one", async () => {
    const h = harness({ a: true, b: false, c: true, d: true });
    await h.service.runKickExtraChannels();
    expect(h.watchers.map((w) => w.channel)).toEqual(["c", "d"]);
    expect(h.state.extraChannels?.kick?.channels).toEqual(["c", "d"]);
    expect(h.adapter.checkChannel).not.toHaveBeenCalledWith(
      expect.objectContaining({ username: "a" }),
    );
  });

  it("drops a channel whose stream ended and stops everything when set back to one", async () => {
    const live = { a: true, c: true, d: true } as Record<string, boolean>;
    const h = harness(live);
    await h.service.runKickExtraChannels();
    live.c = false;
    await h.service.runKickExtraChannels();
    expect(h.watchers.find((w) => w.channel === "c")?.stopped).toBe(true);
    expect(h.state.extraChannels?.kick?.channels).toEqual(["d"]);

    h.setSettings(settingsWith({ concurrentChannels: 1, watchlistChannels: ["a", "b", "c", "d"] }));
    await h.service.runKickExtraChannels();
    expect(h.watchers.every((w) => w.stopped)).toBe(true);
    expect(h.state.extraChannels?.kick?.channels).toEqual([]);
  });
});
