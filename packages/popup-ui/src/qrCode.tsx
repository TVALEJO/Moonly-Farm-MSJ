import type React from "react";
import { useMemo } from "react";
import { encode } from "uqr";

/**
 * Código QR dibujado como SVG con elementos de React (sin innerHTML). Un solo
 * <path> con un cuadrado por módulo oscuro, para que se vea nítido a cualquier
 * tamaño. Siempre en negro sobre blanco: los lectores fallan con colores invertidos.
 */
export function QrCode({
  value,
  size = 148,
  label,
}: {
  value: string;
  size?: number;
  label: string;
}): React.ReactElement {
  const { path, modules } = useMemo(() => {
    const result = encode(value, { ecc: "M", border: 2 });
    let d = "";
    result.data.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) d += `M${x} ${y}h1v1h-1z`;
      });
    });
    return { path: d, modules: result.size };
  }, [value]);
  return (
    <svg
      data-qr-code
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      shapeRendering="crispEdges"
      className="rounded-lg bg-white"
    >
      <rect width={modules} height={modules} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
