import type { ChannelCandidate, EngineSettings, SchedulerState } from "@moonly-farm/shared/models";
import { errorMessage } from "@moonly-farm/shared/errors";
import { kickConcurrentChannels } from "@moonly-farm/shared/settings";
import type { EventEmitter } from "@moonly-farm/shared/events";
import type { TablessWatchController } from "../core/tablessWatch";
import { KICK_EXTRA_CHANNELS_ALARM_NAME } from "./constants";
import { type ControllerSlices, lateBound } from "./context";
import type { BackgroundHostPorts } from "./hostPorts";
import type { BackgroundJob } from "./jobs";
import type { ControllerCalls } from "./types";

// Moonly Stream · varios canales de Kick a la vez.
//
// El farmeo normal ve un solo canal por plataforma. Con
// `platform.kick.concurrentChannels` > 1, este servicio ve además hasta N-1
// canales de la lista de canales de Kick (en su orden, que es la prioridad),
// sin pestaña, con el mismo WebSocket de espectador que usa el farmeo. Así
// esos canales también suman puntos de canal.
//
// Va en su propio trabajo, nunca dentro de un tick: un canal lento o caído no
// frena el farmeo principal, y el principal nunca se ve dos veces (se excluye
// el canal que ya está viendo).

export const KICK_EXTRA_CHANNELS_JOB_PERIOD_MINUTES = 1;
// Lecturas fallidas seguidas antes de soltar un canal.
export const KICK_EXTRA_CHANNEL_MAX_FAILURES = 3;
// Un canal que falló o se apagó no se vuelve a probar hasta pasado este tiempo.
export const KICK_EXTRA_CHANNEL_COOLDOWN_MS = 5 * 60 * 1000;
// Comprobaciones de "¿está en vivo?" como máximo por vuelta, para no martillar a Kick.
export const KICK_EXTRA_CHANNEL_CHECKS_PER_RUN = 8;

export const KICK_EXTRA_CHANNELS_JOBS: Readonly<Record<string, BackgroundJob>> = {
  [KICK_EXTRA_CHANNELS_ALARM_NAME]: {
    run: (runner) => runner.runKickExtraChannels(),
    requires: "kickExtras",
  },
};

/** Cuántos canales extra se quieren ahora: 0 si Kick está apagado o sin sesión. */
export function kickExtraChannelSlots(settings: EngineSettings, state: SchedulerState): number {
  if (!settings.platform.kick.enabled) return 0;
  if (state.authHealth.kick.status !== "healthy") return 0;
  return Math.max(0, kickConcurrentChannels(settings) - 1);
}

/** Canales de la lista, en orden de prioridad, sin excluidos ni el que ya ve el farmeo. */
export function kickExtraChannelCandidates(
  settings: EngineSettings,
  state: SchedulerState,
): string[] {
  const kick = settings.platform.kick;
  const excluded = new Set((kick.excludedChannels ?? []).map((c) => c.trim().toLowerCase()));
  const primary = state.sessions.kick?.channel?.username?.trim().toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of kick.watchlistChannels) {
    const slug = raw.trim().toLowerCase();
    if (!slug || seen.has(slug) || excluded.has(slug) || slug === primary) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

function kickChannel(username: string): ChannelCandidate {
  return { platform: "kick", username, displayName: username, url: `https://kick.com/${username}` };
}

interface ExtraWatch {
  watcher: TablessWatchController;
  failures: number;
}

export function createKickExtraChannels<S extends EngineSettings>(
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
): Pick<
  ControllerCalls<S>,
  "ensureKickExtraChannelsJob" | "runKickExtraChannels" | "stopKickExtraChannelsInBackground"
> {
  const {
    createAdapter,
    persistPlatformState,
    reportBestEffort,
    withEventCollector,
    withStateLock,
  } = lateBound(calls);
  const watches = new Map<string, ExtraWatch>();
  const cooldownUntil = new Map<string, number>();
  let running = false;

  async function ensureKickExtraChannelsJob(): Promise<void> {
    await ports.jobs.ensure(KICK_EXTRA_CHANNELS_ALARM_NAME, {
      periodInMinutes: KICK_EXTRA_CHANNELS_JOB_PERIOD_MINUTES,
    });
  }

  async function stopWatch(
    slug: string,
    emit: EventEmitter | undefined,
    why: string,
  ): Promise<void> {
    const entry = watches.get(slug);
    if (!entry) return;
    watches.delete(slug);
    try {
      await entry.watcher.stop();
    } catch {
      // Soltar el canal es lo importante; el socket se cierra de todas formas.
    }
    emit?.({
      category: "diagnostic",
      platform: "kick",
      level: "info",
      message: `Varios canales: deja de ver ${slug} (${why})`,
    });
  }

  function stopKickExtraChannelsInBackground(reason: string): void {
    for (const slug of [...watches.keys()]) void stopWatch(slug, undefined, reason);
  }

  async function publish(channels: string[]): Promise<void> {
    await withStateLock(async () => {
      const latest = await ports.storage.loadState();
      const previous = latest.extraChannels?.kick?.channels ?? [];
      if (previous.length === channels.length && previous.every((c, i) => c === channels[i]))
        return;
      await persistPlatformState("kick", {
        ...latest,
        extraChannels: {
          ...latest.extraChannels,
          kick: { channels, updatedAt: new Date().toISOString() },
        },
      });
    }, ["kick"]);
  }

  async function runKickExtraChannels(): Promise<void> {
    if (lifecycleSlice.controllerShutdown || running) return;
    running = true;
    try {
      const [settings, state] = await Promise.all([
        ports.storage.loadSettings(),
        ports.storage.loadState(),
      ]);
      const slots = kickExtraChannelSlots(settings, state);
      const candidates = kickExtraChannelCandidates(settings, state);
      await withEventCollector(async (emit, events) => {
        const wanted = new Set(candidates);
        // 1. Los que ya se ven: siguen si continúan en la lista y en vivo.
        for (const [slug, entry] of [...watches]) {
          if (slots === 0 || !wanted.has(slug)) {
            await stopWatch(slug, emit, slots === 0 ? "desactivado" : "ya no corresponde");
            continue;
          }
          try {
            const result = await entry.watcher.tick({});
            for (const event of entry.watcher.drainEvents()) emit(event);
            entry.failures = result.ok ? 0 : entry.failures + 1;
            if (result.live === false || entry.failures >= KICK_EXTRA_CHANNEL_MAX_FAILURES) {
              cooldownUntil.set(slug, Date.now() + KICK_EXTRA_CHANNEL_COOLDOWN_MS);
              await stopWatch(slug, emit, result.live === false ? "terminó el directo" : "falla");
            }
          } catch (error) {
            entry.failures += 1;
            if (entry.failures >= KICK_EXTRA_CHANNEL_MAX_FAILURES) {
              cooldownUntil.set(slug, Date.now() + KICK_EXTRA_CHANNEL_COOLDOWN_MS);
              await stopWatch(slug, emit, errorMessage(error));
            }
          }
        }
        // 2. Si sobran (bajaste el número), suelta los de menor prioridad.
        const byPriority = candidates.filter((slug) => watches.has(slug));
        for (const slug of byPriority.slice(slots)) await stopWatch(slug, emit, "límite");

        // 3. Rellena los huecos con los siguientes canales en vivo de la lista.
        if (slots > 0 && watches.size < slots) {
          const adapter = createAdapter("kick", settings, emit);
          if (adapter.createTablessWatcher) {
            let checks = 0;
            const now = Date.now();
            for (const slug of candidates) {
              if (watches.size >= slots || checks >= KICK_EXTRA_CHANNEL_CHECKS_PER_RUN) break;
              if (watches.has(slug) || (cooldownUntil.get(slug) ?? 0) > now) continue;
              checks += 1;
              try {
                const check = await adapter.checkChannel(kickChannel(slug));
                if (!check.live) continue;
                const watcher = adapter.createTablessWatcher();
                await watcher.start({ ...kickChannel(slug), ...check.candidate, live: true }, {});
                for (const event of watcher.drainEvents()) emit(event);
                watches.set(slug, { watcher, failures: 0 });
                emit({
                  category: "diagnostic",
                  platform: "kick",
                  level: "info",
                  message: `Varios canales: viendo también ${slug}`,
                });
              } catch (error) {
                cooldownUntil.set(slug, Date.now() + KICK_EXTRA_CHANNEL_COOLDOWN_MS);
                emit({
                  category: "diagnostic",
                  platform: "kick",
                  level: "warn",
                  message: `Varios canales: no se pudo ver ${slug}: ${errorMessage(error)}`,
                });
              }
            }
          }
        }
        if (!lifecycleSlice.controllerShutdown)
          await publish(candidates.filter((slug) => watches.has(slug)));
        await reportBestEffort(events);
      });
    } catch (error) {
      await reportBestEffort([
        {
          category: "diagnostic",
          platform: "kick",
          level: "warn",
          message: `Varios canales: ${errorMessage(error)}`,
        },
      ]);
    } finally {
      running = false;
    }
  }

  return { ensureKickExtraChannelsJob, runKickExtraChannels, stopKickExtraChannelsInBackground };
}
