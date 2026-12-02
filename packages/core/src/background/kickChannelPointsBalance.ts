import type {
  ChannelPointsBalance,
  EngineSettings,
  SchedulerState,
} from "@moonly-farm/shared/models";
import { errorMessage } from "@moonly-farm/shared/errors";
import { KICK_CHANNEL_POINTS_BALANCE_ALARM_NAME } from "./constants";
import { type ControllerSlices, lateBound } from "./context";
import type { BackgroundHostPorts } from "./hostPorts";
import type { BackgroundJob } from "./jobs";
import type { ControllerCalls } from "./types";

// Moonly Stream · saldo de puntos de Kick del canal que se está viendo.
//
// Su propio trabajo (nunca dentro de un tick), como el progreso de la cuenta:
// cada ~2,5 min lee el saldo SOLO del canal que ve el farmeo, lo guarda en el
// estado con el saldo inicial de la sesión (para la ganancia) y emite la subida
// como `points_earned`, así cuenta en Actividad y en las estadísticas.

export const KICK_CHANNEL_POINTS_POLL_INTERVAL_MS = 150_000;
export const KICK_CHANNEL_POINTS_JOB_PERIOD_MINUTES = 1;

export const KICK_CHANNEL_POINTS_BALANCE_JOBS: Readonly<Record<string, BackgroundJob>> = {
  [KICK_CHANNEL_POINTS_BALANCE_ALARM_NAME]: {
    run: (runner) => runner.runKickChannelPointsBalance(),
    requires: "kickExtras",
  },
};

/** El canal que ve el farmeo de Kick ahora, o undefined si no hay que leer nada. */
export function kickPointsChannel(
  settings: EngineSettings,
  state: SchedulerState,
): string | undefined {
  if (!settings.platform.kick.enabled) return undefined;
  if (state.authHealth.kick.status !== "healthy") return undefined;
  return state.sessions.kick?.channel?.username?.trim().toLowerCase() || undefined;
}

export function kickPointsPollDue(
  previous: ChannelPointsBalance | undefined,
  channel: string,
  now: number,
): boolean {
  if (!previous || previous.channel !== channel) return true;
  const last = Date.parse(previous.lastCheckedAt);
  if (!Number.isFinite(last) || last > now) return true;
  return now - last >= KICK_CHANNEL_POINTS_POLL_INTERVAL_MS;
}

/**
 * El siguiente registro a partir de una lectura. La línea base de la sesión se
 * reinicia al cambiar de canal o de sesión de farmeo. Devuelve también cuánto
 * subió el saldo desde la lectura anterior (0 si bajó: canjes).
 */
export function nextChannelPointsBalance(
  previous: ChannelPointsBalance | undefined,
  read: { channel: string; balance?: number; sessionId?: string; at: string },
): { record: ChannelPointsBalance; earned: number } {
  const sameRun = previous?.channel === read.channel && previous.sessionId === read.sessionId;
  const base: ChannelPointsBalance = sameRun
    ? { ...previous, lastCheckedAt: read.at }
    : {
        channel: read.channel,
        lastCheckedAt: read.at,
        ...(read.sessionId ? { sessionId: read.sessionId } : {}),
      };
  if (read.balance === undefined) return { record: base, earned: 0 };
  const earned =
    sameRun && previous?.balance !== undefined ? Math.max(0, read.balance - previous.balance) : 0;
  return {
    record: {
      ...base,
      balance: read.balance,
      sessionStart: base.sessionStart ?? read.balance,
      fetchedAt: read.at,
    },
    earned,
  };
}

export function createKickChannelPointsBalance<S extends EngineSettings>(
  ports: BackgroundHostPorts<S>,
  { lifecycleSlice }: Pick<ControllerSlices<S>, "lifecycleSlice">,
  calls: Pick<
    ControllerCalls<S>,
    | "createAdapter"
    | "persistPlatformState"
    | "reportBestEffort"
    | "withEventCollector"
    | "withStateLock"
  >,
): Pick<ControllerCalls<S>, "ensureKickChannelPointsBalanceJob" | "runKickChannelPointsBalance"> {
  const {
    createAdapter,
    persistPlatformState,
    reportBestEffort,
    withEventCollector,
    withStateLock,
  } = lateBound(calls);
  let reading = false;

  async function ensureKickChannelPointsBalanceJob(): Promise<void> {
    await ports.jobs.ensure(KICK_CHANNEL_POINTS_BALANCE_ALARM_NAME, {
      periodInMinutes: KICK_CHANNEL_POINTS_JOB_PERIOD_MINUTES,
    });
  }

  async function runKickChannelPointsBalance(): Promise<void> {
    if (lifecycleSlice.controllerShutdown || reading) return;
    const [settings, state] = await Promise.all([
      ports.storage.loadSettings(),
      ports.storage.loadState(),
    ]);
    const channel = kickPointsChannel(settings, state);
    if (!channel) return;
    if (!kickPointsPollDue(state.channelPointsBalance?.kick, channel, Date.now())) return;
    reading = true;
    try {
      await withEventCollector(async (emit, events) => {
        const at = new Date().toISOString();
        let balance: number | undefined;
        try {
          const adapter = createAdapter("kick", settings, emit);
          if (!adapter.fetchChannelPointsBalance) return;
          balance = await adapter.fetchChannelPointsBalance(channel);
          if (balance === undefined) {
            emit({
              category: "diagnostic",
              platform: "kick",
              level: "debug",
              message: `Saldo de puntos de ${channel}: respuesta sin número legible`,
            });
          }
        } catch (error) {
          emit({
            category: "diagnostic",
            platform: "kick",
            level: "debug",
            message: `Saldo de puntos de ${channel}: ${errorMessage(error)}`,
          });
        }
        if (lifecycleSlice.controllerShutdown) return;
        await withStateLock(async () => {
          const latest = await ports.storage.loadState();
          // Si el farmeo cambió de canal mientras se leía, la lectura ya no vale.
          if (kickPointsChannel(settings, latest) !== channel) return;
          const sessionId = latest.farmingSessions?.kick?.id;
          const { record, earned } = nextChannelPointsBalance(latest.channelPointsBalance?.kick, {
            channel,
            ...(balance !== undefined ? { balance } : {}),
            ...(sessionId ? { sessionId } : {}),
            at,
          });
          await persistPlatformState("kick", {
            ...latest,
            channelPointsBalance: { ...latest.channelPointsBalance, kick: record },
          });
          if (earned > 0) {
            const identity = latest.sessions.kick?.channel;
            emit({
              category: "activity",
              code: "points_earned",
              level: "info",
              platform: "kick",
              data: {
                channelId: identity?.channelId ?? channel,
                channelLogin: channel,
                ...(identity?.displayName ? { channelDisplayName: identity.displayName } : {}),
                ...(identity?.profileImageUrl ? { channelImageUrl: identity.profileImageUrl } : {}),
                reason: "WATCH",
                amount: earned,
              },
            });
          }
        }, ["kick"]);
        await reportBestEffort(events);
      });
    } catch (error) {
      await reportBestEffort([
        {
          category: "diagnostic",
          platform: "kick",
          level: "debug",
          message: `Saldo de puntos: no se pudo guardar: ${errorMessage(error)}`,
        },
      ]);
    } finally {
      reading = false;
    }
  }

  return { ensureKickChannelPointsBalanceJob, runKickChannelPointsBalance };
}
