import type { Platform } from "@moonly-farm/shared/models";

export const ALARM_NAME = "moonly-farm.tick";
export const TWITCH_ALARM_NAME = "moonly-farm.tick.twitch";
export const KICK_ALARM_NAME = "moonly-farm.tick.kick";
// A separate alarm drives tabless watch heartbeats independently of the
// (heavier, configurable) discovery tick. It runs every minute, the health
// commit cadence (#336). While a watcher polls between commits (Twitch HLS) it
// runs every 30 seconds instead, so a suspended service worker still requests
// new segments; a wake that is not due for the health commit runs one poll.
// Chrome 120+ allows the 30-second period; older Chrome clamps it to a minute.
export const WATCH_ALARM_NAME = "moonly-farm.watch";
export const WATCH_ALARM_PERIOD_MINUTES = 1;
export const WATCH_ALARM_SUSTAIN_PERIOD_MINUTES = 0.5;
export const TWITCH_CHANNEL_POINTS_ALARM_NAME = "moonly-farm.twitch-channel-points";
export const TWITCH_DROP_CLAIMS_ALARM_NAME = "moonly-farm.twitch-drop-claims";
export const KICK_DROP_CLAIMS_ALARM_NAME = "moonly-farm.kick-drop-claims";
export const KICK_CHALLENGES_ALARM_NAME = "moonly-farm.kick-challenges";
export const ACCOUNT_PROGRESS_ALARM_NAME = "moonly-farm.account-progress";
// Moonly Stream: canales de Kick que se ven además del farmeo (kickExtraChannels.ts).
export const KICK_EXTRA_CHANNELS_ALARM_NAME = "moonly-farm.kick-extra-channels";
// Moonly Stream: saldo de puntos del canal de Kick que se ve (kickChannelPointsBalance.ts).
export const KICK_CHANNEL_POINTS_BALANCE_ALARM_NAME = "moonly-farm.kick-channel-points-balance";
export const TWITCH_INTEGRITY_ALARM_NAME = "moonly-farm.twitch-integrity";
export const TWITCH_INTEGRITY_REFRESH_LEAD_MS = 120_000;
export const TWITCH_INTEGRITY_REFRESH_JITTER_MAX_MS = 30_000;

export const PLATFORMS: Platform[] = ["twitch", "kick"];
export const PLATFORM_NAMES: Record<Platform, string> = { twitch: "Twitch", kick: "Kick" };
