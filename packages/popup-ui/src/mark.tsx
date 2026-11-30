import * as React from "react";
import { MOONLY_LOGO_URI } from "./moonlyLogo";

/** Moonly Stream's mark: the extension icon itself — the progress ring and play glyph
 * on the Twitch-purple to Kick-green tile — drawn inline from
 * packages/extension/public/logo-ring.svg. Ids come from useId, so two popups —
 * or the site demo's shadow root beside the page — never resolve each other's
 * gradients. */
/** Moonly Stream: el logo original de Moonly en rosa (ver branding/moonly-farm-256.png). */
export function MoonlyFarmMark({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
}): React.ReactElement {
  return (
    <img
      src={MOONLY_LOGO_URI}
      width={size}
      height={size}
      alt=""
      aria-hidden
      draggable={false}
      className={className}
    />
  );
}
