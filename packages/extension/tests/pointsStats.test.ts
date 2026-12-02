import { describe, expect, it } from "vitest";
import {
  dailyPointsAverage,
  daysToGoal,
  normalizeGoals,
  pointsSince,
} from "../../popup-ui/src/pointsStats";

const DAY = 86_400_000;
const now = Date.parse("2026-12-10T12:00:00Z");
const session = (id: string, platform: "twitch" | "kick", daysAgo: number, total: number) => ({
  id,
  platform,
  startedAt: new Date(now - daysAgo * DAY).toISOString(),
  endedAt: new Date(now - daysAgo * DAY + 3_600_000).toISOString(),
  tallies: { a: { kind: "channel_points", subject: { id: "a" }, total } } as never,
  rewardCounts: {},
});

describe("points stats", () => {
  const sessions = [
    session("1", "kick", 2, 300),
    session("2", "kick", 1, 400),
    session("3", "twitch", 1, 9999),
    session("4", "kick", 20, 5000),
  ];

  it("averages the last 7 days over the days actually farmed", () => {
    expect(dailyPointsAverage(sessions, "kick", now)).toEqual({
      average: 350,
      total: 700,
      days: 2,
    });
    expect(dailyPointsAverage([], "kick", now)).toEqual({ average: 0, total: 0, days: 0 });
  });

  it("counts goal progress from when it was set and estimates days left", () => {
    expect(pointsSince(sessions, "kick", new Date(now - 1.5 * DAY).toISOString())).toBe(400);
    expect(pointsSince(sessions, "kick", new Date(now - 0.5 * DAY).toISOString())).toBe(0);
    expect(daysToGoal(1000, 350)).toBe(3);
    expect(daysToGoal(0, 0)).toBe(0);
    expect(daysToGoal(10, 0)).toBeUndefined();
  });

  it("drops malformed goals", () => {
    expect(
      normalizeGoals({
        kick: { target: 5000, since: "2026-12-01T00:00:00Z" },
        twitch: { target: -1 },
      }),
    ).toEqual({ kick: { target: 5000, since: "2026-12-01T00:00:00Z" } });
  });
});
