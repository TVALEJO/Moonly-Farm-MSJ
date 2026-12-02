import type React from "react";
import { useEffect, useId, useState } from "react";
import { Target, TrendingUp } from "lucide-react";
import type { FarmingSessionSummary } from "@moonly-farm/shared/farmingSessions";
import type { Platform } from "@moonly-farm/shared/models";
import {
  dailyPointsAverage,
  daysToGoal,
  normalizeGoals,
  POINTS_AVERAGE_DAYS,
  POINTS_GOAL_KEY,
  type PointsGoals,
  pointsSince,
} from "./pointsStats";

const fmt = (n: number) => n.toLocaleString("es");

/** Media diaria de puntos y "Meta de puntos" con los días que faltan a ese ritmo. */
export function PointsStatsCard({
  sessions,
  platform,
  goalStore,
  now = Date.now(),
}: {
  sessions: readonly FarmingSessionSummary[];
  platform: Platform;
  goalStore: {
    getStorage(keys: string): Promise<Record<string, unknown>>;
    setStorage(values: Record<string, unknown>): Promise<void>;
  };
  now?: number;
}): React.ReactElement | null {
  const [goals, setGoals] = useState<PointsGoals | undefined>();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputId = useId();

  useEffect(() => {
    let live = true;
    void goalStore
      .getStorage(POINTS_GOAL_KEY)
      .then((stored) => live && setGoals(normalizeGoals(stored[POINTS_GOAL_KEY])))
      .catch(() => live && setGoals({}));
    return () => {
      live = false;
    };
  }, [goalStore]);

  const stats = dailyPointsAverage(sessions, platform, now);
  const goal = goals?.[platform];
  if (!goals || (stats.days === 0 && !goal && !editing)) return null;

  async function saveGoal(target: number | undefined): Promise<void> {
    const next: PointsGoals = { ...goals };
    if (target) next[platform] = { target, since: new Date(now).toISOString() };
    else delete next[platform];
    setGoals(next);
    setEditing(false);
    await goalStore.setStorage({ [POINTS_GOAL_KEY]: next }).catch(() => undefined);
  }

  const earned = goal ? pointsSince(sessions, platform, goal.since) : 0;
  const remaining = goal ? Math.max(0, goal.target - earned) : 0;
  const days = goal ? daysToGoal(remaining, stats.average) : undefined;
  const percent = goal ? Math.min(100, Math.round((earned / goal.target) * 100)) : 0;

  return (
    <section
      data-points-stats
      className="mb-2 rounded-2xl border border-[var(--surface-edge)] bg-[var(--surface)] p-3"
    >
      <div className="flex items-center gap-2">
        <TrendingUp size={14} className="shrink-0 text-[var(--accent-text)]" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
            Media diaria
          </div>
          <div
            data-points-average
            className="text-[14px] font-bold tabular-nums text-zinc-900 dark:text-zinc-50"
          >
            +{fmt(stats.average)}{" "}
            <span className="text-[11px] font-medium text-zinc-500">
              puntos/día · últimos {stats.days || POINTS_AVERAGE_DAYS} d
            </span>
          </div>
        </div>
        {!editing ? (
          <button
            type="button"
            data-points-goal-edit
            onClick={() => {
              setDraft(goal ? String(goal.target) : "");
              setEditing(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--accent-text)] outline-none hover:bg-[var(--accent-soft)] focus-visible:ring-2 focus-visible:ring-pink-400/60"
          >
            <Target size={12} aria-hidden />
            {goal ? "Cambiar meta" : "Meta de puntos"}
          </button>
        ) : null}
      </div>

      {editing ? (
        <form
          className="mt-2 flex items-end gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const value = Number(draft.replace(/\D/g, ""));
            void saveGoal(Number.isInteger(value) && value > 0 ? Math.min(value, 1e9) : undefined);
          }}
        >
          <div className="flex-1 space-y-1">
            <label htmlFor={inputId} className="block text-[10.5px] font-semibold text-zinc-500">
              Meta de puntos (a ganar desde hoy)
            </label>
            <input
              id={inputId}
              inputMode="numeric"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))}
              placeholder="50000"
              className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[12px] tabular-nums outline-none focus-visible:border-pink-400 focus-visible:ring-2 focus-visible:ring-pink-400/30 dark:border-white/[0.08] dark:bg-zinc-950"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-pink-600 px-3 py-1.5 text-[11.5px] font-semibold text-white outline-none hover:bg-pink-700 focus-visible:ring-2 focus-visible:ring-pink-400/60"
          >
            Guardar
          </button>
          {goal ? (
            <button
              type="button"
              onClick={() => void saveGoal(undefined)}
              className="rounded-lg px-2 py-1.5 text-[11px] font-semibold text-zinc-500 outline-none hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
            >
              Quitar
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded-lg px-2 py-1.5 text-[11px] font-semibold text-zinc-500 outline-none hover:bg-zinc-100 dark:hover:bg-white/[0.06]"
            >
              Cancelar
            </button>
          )}
        </form>
      ) : goal ? (
        <div data-points-goal className="mt-2.5 space-y-1">
          <div className="flex items-baseline justify-between text-[11px] tabular-nums">
            <span className="font-semibold text-zinc-700 dark:text-zinc-200">
              {fmt(earned)} / {fmt(goal.target)}
            </span>
            <span className="text-zinc-500">
              {days === 0
                ? "¡Meta cumplida!"
                : days === undefined
                  ? "Sin ritmo todavía"
                  : `≈ ${days} ${days === 1 ? "día" : "días"} restantes`}
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Progreso de la meta de puntos"
            className="h-1.5 overflow-hidden rounded-full bg-zinc-200/70 dark:bg-white/[0.08]"
          >
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500"
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
