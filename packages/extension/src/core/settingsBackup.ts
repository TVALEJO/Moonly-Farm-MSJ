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
] as const;
const META = "backup:meta";
const CHUNK = "backup:";
const CHUNK_CHARS = 7000; // chrome.storage.sync admite ~8 KB por elemento
const DEBOUNCE_MS = 10_000;

let timer: ReturnType<typeof setTimeout> | undefined;
let lastJson = "";

async function snapshot(): Promise<string> {
  const data = await browser.storage.local.get([...BACKED_UP_KEYS]);
  return JSON.stringify(data);
}

export async function writeBackup(): Promise<void> {
  const json = await snapshot();
  if (json === lastJson || json === "{}") return;
  const chunks: Record<string, string> = {};
  const n = Math.ceil(json.length / CHUNK_CHARS);
  for (let i = 0; i < n; i++)
    chunks[CHUNK + i] = json.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
  const old = ((await browser.storage.sync.get(META))[META] as { n?: number } | undefined)?.n ?? 0;
  await browser.storage.sync.set({ ...chunks, [META]: { n, t: Date.now() } });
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

export function installSettingsBackup(): void {
  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === "install") void restoreIfFresh().catch(() => undefined);
    // Al actualizarse, respaldar los ajustes que ya tenía (versiones de antes no respaldaban).
    if (details.reason === "update")
      setTimeout(() => void writeBackup().catch(() => undefined), 5_000);
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (!Object.keys(changes).some((k) => (BACKED_UP_KEYS as readonly string[]).includes(k)))
      return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void writeBackup().catch(() => undefined);
    }, DEBOUNCE_MS);
  });
}
