import type { FarmingSessionSummary } from "@moonly-farm/shared/farmingSessions";
import type { Platform } from "@moonly-farm/shared/models";

// Moonly Stream · estadísticas de puntos: media diaria y meta de puntos.
// Todo sale de los resúmenes de las sesiones de farmeo (la suma de puntos que
// ya muestra Actividad), sin pedir nada nuevo a las plataformas.

export const POINTS_GOAL_KEY = "moonly.pointsGoal";
export const POINTS_AVERAGE_DAYS = 7;
const DAY_MS = 86_400_000;

export interface PointsGoal {
  target: number;
  // Desde cuándo cuenta la meta (ISO).
  since: string;
}

export type PointsGoals = Partial<Record<Platform, PointsGoal>>;

export function sessionPoints(summary: FarmingSessionSummary): number {
  return Object.values(summary.tallies).reduce((sum, tally) => sum + tally.total, 0);
}

/**
 * Media diaria de los últimos `windowDays` días. Si el historial es más corto,
 * se divide entre los días que realmente hay (mínimo 1), para no hundir la
 * media de quien acaba de empezar.
 */
export function dailyPointsAverage(
  sessions: readonly FarmingSessionSummary[],
  platform: Platform,
  now: number,
  windowDays = POINTS_AVERAGE_DAYS,
): { average: number; total: number; days: number } {
  const from = now - windowDays * DAY_MS;
  const recent = sessions.filter(
    (s) => s.platform === platform && Date.parse(s.endedAt ?? new Date(now).toISOString()) >= from,
  );
  const total = recent.reduce((sum, s) => sum + sessionPoints(s), 0);
  if (recent.length === 0) return { average: 0, total: 0, days: 0 };
  const earliest = Math.max(from, Math.min(...recent.map((s) => Date.parse(s.startedAt))));
  const days = Math.min(windowDays, Math.max(1, Math.ceil((now - earliest) / DAY_MS)));
  return { average: Math.round(total / days), total, days };
}

/** Puntos ganados desde que se puso la meta (sesiones que terminaron después). */
export function pointsSince(
  sessions: readonly FarmingSessionSummary[],
  platform: Platform,
  since: string,
): number {
  const start = Date.parse(since);
  return sessions
    .filter(
      (s) =>
        s.platform === platform
        && (s.endedAt === undefined || Date.parse(s.endedAt) >= start)
        && Date.parse(s.startedAt) >= start - DAY_MS,
    )
    .reduce((sum, s) => sum + sessionPoints(s), 0);
}

/** Días que faltan a este ritmo; undefined si no hay ritmo todavía. 0 = cumplida. */
export function daysToGoal(remaining: number, average: number): number | undefined {
  if (remaining <= 0) return 0;
  if (average <= 0) return undefined;
  return Math.ceil(remaining / average);
}

export function normalizeGoals(value: unknown): PointsGoals {
  const out: PointsGoals = {};
  if (!value || typeof value !== "object") return out;
  for (const platform of ["twitch", "kick"] as Platform[]) {
    const goal = (value as Record<string, unknown>)[platform] as Partial<PointsGoal> | undefined;
    const target = Number(goal?.target);
    if (
      Number.isInteger(target)
      && target > 0
      && target <= 1e9
      && typeof goal?.since === "string"
      && Number.isFinite(Date.parse(goal.since))
    )
      out[platform] = { target, since: goal.since };
  }
  return out;
}
