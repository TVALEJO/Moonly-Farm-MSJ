import { browser } from "wxt/browser";

// Moonly Stream: respaldo de los ajustes en la cuenta de Google (chrome.storage.sync).
// Juegos, plataformas, keys de Groq, streamers y ajustes del bot se copian ahí cada
// vez que cambian. Si la extensión se instala de cero (otra PC, otra carpeta o una
// reinstalación), se restauran solos. Con la firma fija el id es siempre el mismo,
// así que el respaldo siempre se encuentra.
const BACKED_UP_KEYS = [
  "settings",
  "kac.channels",
  "kac.enabled",
  "kac.mode",
  "kac.groqKey",
  "kac.groqModel",
  "kac.minInterval",
  "kac.maxInterval",
  "kac.audioSeconds",
  "kac.maxLatency",
  "kac.persona",
  "kac.language",
  "kac.banned",
  "kac.record",
  "kac.pauseLowViewers",
  "kac.minViewers",
  // Moonly Stream · meta de puntos (Actividad).
  "moonly.pointsGoal",
] as const;
const META = "backup:meta";
const CHUNK = "backup:";
// Límites de chrome.storage.sync. Chrome mide cada elemento como los bytes UTF-8 de
// su clave más JSON.stringify(valor): las comillas del JSON se escapan (" → \")
// y los acentos ocupan 2 bytes, así que contar caracteres no basta.
export const SYNC_ITEM_BYTES = 8192;
export const SYNC_TOTAL_BYTES = 102_400;
const KEY_RESERVE_BYTES = 32; // "backup:NN" con margen
const DEBOUNCE_MS = 10_000;

const encoder = new TextEncoder();
const utf8Bytes = (s: string): number => encoder.encode(s).length;

/** Bytes que ocupa un carácter (punto de código) dentro de JSON.stringify(trozo). */
function escapedBytes(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0x20 && c < 0x80) return ch === '"' || ch === "\\" ? 2 : 1;
  return utf8Bytes(JSON.stringify(ch)) - 2;
}

/**
 * Parte el texto en trozos cuyo JSON.stringify no pase de `maxValueBytes`.
 * Nunca corta un par sustituto (emojis), así que unir los trozos da el texto exacto.
 */
export function splitForSync(text: string, maxValueBytes: number): string[] {
  const chunks: string[] = [];
  let current = "";
  let size = 2; // las comillas del JSON
  for (const ch of text) {
    const cost = escapedBytes(ch);
    if (size + cost > maxValueBytes && current) {
      chunks.push(current);
      current = "";
      size = 2;
    }
    current += ch;
    size += cost;
  }
  if (current) chunks.push(current);
  return chunks;
}

const itemBytes = (key: string, value: unknown): number =>
  utf8Bytes(key) + utf8Bytes(JSON.stringify(value));

let timer: ReturnType<typeof setTimeout> | undefined;
let lastJson = "";

async function snapshot(): Promise<string> {
  const data = await browser.storage.local.get([...BACKED_UP_KEYS]);
  return JSON.stringify(data);
}

export async function writeBackup(): Promise<void> {
  const json = await snapshot();
  if (json === lastJson || json === "{}") return;
  const parts = splitForSync(json, SYNC_ITEM_BYTES - KEY_RESERVE_BYTES);
  const n = parts.length;
  const items: Record<string, unknown> = { [META]: { n, t: Date.now() } };
  parts.forEach((part, i) => {
    items[CHUNK + i] = part;
  });
  const total = Object.entries(items).reduce((sum, [k, v]) => sum + itemBytes(k, v), 0);
  if (total > SYNC_TOTAL_BYTES) {
    // Escribirlo fallaría entero; se conserva el respaldo anterior.
    console.warn(`Moonly: el respaldo de ajustes (${total} B) supera la cuota de sincronización`);
    return;
  }
  const old = ((await browser.storage.sync.get(META))[META] as { n?: number } | undefined)?.n ?? 0;
  await browser.storage.sync.set(items);
  const stale = [];
  for (let i = n; i < old; i++) stale.push(CHUNK + i);
  if (stale.length) await browser.storage.sync.remove(stale);
  lastJson = json;
}

export async function readBackup(): Promise<Record<string, unknown> | null> {
  const meta = (await browser.storage.sync.get(META))[META] as { n?: number } | undefined;
  if (!meta?.n) return null;
  const keys = Array.from({ length: meta.n }, (_, i) => CHUNK + i);
  const parts = await browser.storage.sync.get(keys);
  try {
    return JSON.parse(keys.map((k) => String(parts[k] ?? "")).join("")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Instalación nueva: si hay respaldo y esta copia no tiene ajustes, restaurarlos y recargar. */
async function restoreIfFresh(): Promise<void> {
  // Una instalación nueva empieza vacía (la extensión puede haber escrito ya sus
  // ajustes por defecto), así que solo se respeta una key de Groq puesta a mano.
  const local = await browser.storage.local.get("kac.groqKey");
  if (local["kac.groqKey"]) return;
  const backup = await readBackup();
  if (!backup || !Object.keys(backup).length) return;
  await browser.storage.local.set(backup);
  lastJson = JSON.stringify(backup);
  browser.runtime.reload();
}

function logBackupError(error: unknown): void {
  console.warn("Moonly: no se pudo respaldar los ajustes", error);
}

export function installSettingsBackup(): void {
  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === "install") void restoreIfFresh().catch(() => undefined);
    // Al actualizarse, respaldar los ajustes que ya tenía (versiones de antes no respaldaban).
    if (details.reason === "update")
      setTimeout(() => void writeBackup().catch(logBackupError), 5_000);
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (!Object.keys(changes).some((k) => (BACKED_UP_KEYS as readonly string[]).includes(k)))
      return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void writeBackup().catch(logBackupError);
    }, DEBOUNCE_MS);
  });
}
