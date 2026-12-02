import type { EventEmitter } from "@moonly-farm/shared/events";
import type { PageFetcher } from "../adapter";

// Moonly Stream · saldo de puntos de canal de Kick.
//
// Endpoint interno de la web de Kick, leído con la sesión del navegador (igual
// que el resto del adaptador). Es el que usa el proyecto de referencia
// (Kick_Channel_Points_Miner); NO está confirmado contra una respuesta real de
// esta extensión, por eso el parser acepta las formas probables y, si no hay un
// número legible, devuelve undefined (se registra en diagnóstico, nada se rompe).
export const kickChannelPointsUrl = (slug: string): string =>
  `https://kick.com/api/v2/channels/${encodeURIComponent(slug)}/points`;

function amount(value: unknown): number | undefined {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number >= 0
    ? Math.floor(number)
    : undefined;
}

/** { data: { points } }, { points }, { data: { balance } } o { balance }. */
export function parseKickChannelPoints(response: unknown): number | undefined {
  if (!response || typeof response !== "object") return undefined;
  const data = (response as { data?: unknown }).data;
  for (const source of [data, response]) {
    if (!source || typeof source !== "object") continue;
    const record = source as Record<string, unknown>;
    const value = amount(record.points) ?? amount(record.balance) ?? amount(record.amount);
    if (value !== undefined) return value;
  }
  return amount(data);
}

export async function fetchKickChannelPoints(
  fetcher: PageFetcher,
  slug: string,
  { signal, emit }: { signal?: AbortSignal; emit: EventEmitter },
): Promise<number | undefined> {
  return parseKickChannelPoints(
    await fetcher.fetchJson<unknown>(kickChannelPointsUrl(slug), { signal }, emit),
  );
}
