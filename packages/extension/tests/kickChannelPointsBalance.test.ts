import { describe, expect, it } from "vitest";
import { parseKickChannelPoints } from "@moonly-farm/core/kick/channelPoints";
import {
  KICK_CHANNEL_POINTS_POLL_INTERVAL_MS,
  kickPointsPollDue,
  nextChannelPointsBalance,
} from "@moonly-farm/core/kickChannelPointsBalance";
import { channelPointsLine } from "../src/core/inPagePanel";

describe("Kick channel points balance", () => {
  it("reads the balance from the likely response shapes", () => {
    expect(parseKickChannelPoints({ data: { points: 1234 } })).toBe(1234);
    expect(parseKickChannelPoints({ points: "56" })).toBe(56);
    expect(parseKickChannelPoints({ data: { balance: 7.9 } })).toBe(7);
    expect(parseKickChannelPoints({ data: 99 })).toBe(99);
    expect(parseKickChannelPoints({ data: { points: -1 } })).toBeUndefined();
    expect(parseKickChannelPoints("nope")).toBeUndefined();
  });

  it("polls a new channel at once and the same one every 2.5 minutes", () => {
    const now = Date.parse("2026-12-02T12:00:00Z");
    const prev = { channel: "a", lastCheckedAt: new Date(now - 60_000).toISOString() };
    expect(kickPointsPollDue(undefined, "a", now)).toBe(true);
    expect(kickPointsPollDue(prev, "b", now)).toBe(true);
    expect(kickPointsPollDue(prev, "a", now)).toBe(false);
    expect(kickPointsPollDue(prev, "a", now + KICK_CHANNEL_POINTS_POLL_INTERVAL_MS)).toBe(true);
  });

  it("keeps the session baseline and reports only rises", () => {
    const first = nextChannelPointsBalance(undefined, {
      channel: "a",
      balance: 100,
      sessionId: "s1",
      at: "t1",
    });
    expect(first).toEqual({
      record: {
        channel: "a",
        lastCheckedAt: "t1",
        sessionId: "s1",
        balance: 100,
        sessionStart: 100,
        fetchedAt: "t1",
      },
      earned: 0,
    });
    const second = nextChannelPointsBalance(first.record, {
      channel: "a",
      balance: 150,
      sessionId: "s1",
      at: "t2",
    });
    expect(second.earned).toBe(50);
    expect(second.record.sessionStart).toBe(100);
    // Un canje baja el saldo: no cuenta como ganancia negativa.
    expect(
      nextChannelPointsBalance(second.record, {
        channel: "a",
        balance: 20,
        sessionId: "s1",
        at: "t3",
      }).earned,
    ).toBe(0);
    // Otro canal o una sesión nueva reinicia la línea base.
    const other = nextChannelPointsBalance(second.record, {
      channel: "b",
      balance: 9,
      sessionId: "s1",
      at: "t4",
    });
    expect(other).toMatchObject({ earned: 0, record: { channel: "b", sessionStart: 9 } });
    // Una lectura fallida solo mueve la marca de tiempo.
    const failed = nextChannelPointsBalance(second.record, {
      channel: "a",
      sessionId: "s1",
      at: "t5",
    });
    expect(failed.record).toMatchObject({ balance: 150, lastCheckedAt: "t5" });
  });

  it("shows the balance in the page menu only on the farmed channel", () => {
    const state = {
      channelPointsBalance: {
        kick: { channel: "canal", lastCheckedAt: "t", balance: 1500, sessionStart: 1000 },
      },
    };
    expect(channelPointsLine(state, "kick", "Canal")).toMatch(
      /^1.?500 puntos · \+500 esta sesión$/,
    );
    expect(channelPointsLine(state, "kick", "otro")).toBeUndefined();
  });
});
