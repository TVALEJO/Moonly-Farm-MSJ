import * as React from "react";
import { MOONLY_LOGO_URI } from "./moonlyLogo";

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
