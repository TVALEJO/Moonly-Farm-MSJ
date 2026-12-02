import type React from "react";
import { Coins } from "lucide-react";
import type { ChannelPointsBalance } from "@moonly-farm/shared/models";

// Moonly Stream · saldo de puntos del canal que ve el farmeo de Kick, con lo
// ganado en esta sesión. Va junto al interruptor de la plataforma.

const format = (value: number) => value.toLocaleString("es");

export function channelPointsGain(balance: ChannelPointsBalance | undefined): number | undefined {
  if (balance?.balance === undefined || balance.sessionStart === undefined) return undefined;
  return balance.balance - balance.sessionStart;
}

export function ChannelPointsBadge({
  balance,
  signedIn,
}: {
  balance?: ChannelPointsBalance;
  signedIn: boolean;
}): React.ReactElement | null {
  if (!signedIn || balance?.balance === undefined) return null;
  const gain = channelPointsGain(balance) ?? 0;
  const label = `${format(balance.balance)} puntos en ${balance.channel}${
    gain > 0 ? `, +${format(gain)} en esta sesión` : ""
  }`;
  return (
    <span
      data-channel-points
      title={label}
      aria-label={label}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--accent-text)]"
    >
      <Coins size={11} aria-hidden />
      {format(balance.balance)}
      {gain > 0 ? (
        <span className="text-emerald-600 dark:text-emerald-400">+{format(gain)}</span>
      ) : null}
    </span>
  );
}
