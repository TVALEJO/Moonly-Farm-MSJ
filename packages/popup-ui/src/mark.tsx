import * as React from "react";

/** Lurkloot's mark: the extension icon itself — the progress ring and play glyph
 * on the Twitch-purple to Kick-green tile — drawn inline from
 * packages/extension/public/logo-ring.svg. Ids come from useId, so two popups —
 * or the site demo's shadow root beside the page — never resolve each other's
 * gradients. */
/** Moonly Farm: la luna original de Moonly en tono rosa.
 * Fuente: branding/moonly-farm.svg. Ids con useId para no chocar entre popups. */
export function LurklootMark({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
}): React.ReactElement {
  const id = React.useId().replace(/:/g, "");
  const sphere = `${id}-sphere`;
  const ring = `${id}-ring`;
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" fill="none" aria-hidden className={className}>
      <defs>
        <radialGradient id={sphere} cx="40%" cy="34%" r="70%">
          <stop offset="0" stopColor="#ff9ccc" />
          <stop offset="0.55" stopColor="#e8467f" />
          <stop offset="1" stopColor="#a3123f" />
        </radialGradient>
        <linearGradient id={ring} x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ff6fa8" />
          <stop offset="1" stopColor="#d4134a" />
        </linearGradient>
      </defs>
      <circle cx="64" cy="64" r="60" fill="#050409" />
      <circle cx="64" cy="64" r="56" stroke={`url(#${ring})`} strokeWidth="7" />
      <circle cx="64" cy="68" r="31" fill={`url(#${sphere})`} />
      <path d="M71 47 A22 22 0 1 0 82 84 A17 17 0 1 1 71 47 Z" fill="#ffffff" opacity="0.95" />
    </svg>
  );
}
