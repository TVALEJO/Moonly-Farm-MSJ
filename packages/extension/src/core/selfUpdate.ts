import { browser } from "wxt/browser";

// Moonly Stream: actualización sin tienda.
// Al arrancar Chrome (y cada 30 min) la extensión pregunta a GitHub si hay una
// versión nueva. Si la hay, le pide al ayudante que dejó el instalador
// (com.tvalejo.moonly_stream, por native messaging) que baje la release y
// reemplace los archivos; después se recarga sola. Si no hay versión nueva, sigue.
// Además, cada 5 min mira si sus archivos en disco ya son de otra versión
// (por ejemplo, los actualizó la tarea programada) y se recarga.
const CHECK_ALARM = "moonly-update-check";
const DISK_ALARM = "moonly-self-update";
const HOST = "com.tvalejo.moonly_stream";
const LATEST = "https://api.github.com/repos/TVALEJO/Moonly-Stream/releases/latest";

export function isNewer(remote: string, local: string): boolean {
  const a = remote
    .replace(/^v/, "")
    .split(".")
    .map((x) => Number.parseInt(x, 10) || 0);
  const b = local
    .replace(/^v/, "")
    .split(".")
    .map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

async function isUnpacked(): Promise<boolean> {
  try {
    return (await browser.management.getSelf()).installType === "development";
  } catch {
    return false;
  }
}

async function reloadIfFilesChanged(): Promise<void> {
  try {
    if (!(await isUnpacked())) return;
    const r = await fetch(new URL("/manifest.json", location.origin), { cache: "no-store" });
    const onDisk = ((await r.json()) as { version?: string }).version;
    if (onDisk && onDisk !== browser.runtime.getManifest().version) browser.runtime.reload();
  } catch {
    // Archivos a medio copiar: se reintenta en la próxima vuelta.
  }
}

export async function checkForUpdate(): Promise<void> {
  try {
    if (!(await isUnpacked())) return;
    const r = await fetch(LATEST, {
      cache: "no-store",
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!r.ok) return;
    const tag = String(((await r.json()) as { tag_name?: string }).tag_name ?? "");
    if (!tag || !isNewer(tag, browser.runtime.getManifest().version)) return;
    const reply = (await browser.runtime.sendNativeMessage(HOST, { cmd: "update" })) as
      | { ok?: boolean }
      | undefined;
    if (reply?.ok) await reloadIfFilesChanged();
  } catch {
    // Sin ayudante instalado o sin conexión: la tarea programada lo hará más tarde.
  }
}

export function installSelfUpdate(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === DISK_ALARM) void reloadIfFilesChanged();
    if (alarm.name === CHECK_ALARM) void checkForUpdate();
  });
  void browser.alarms.get(DISK_ALARM).then((a) => {
    if (!a) void browser.alarms.create(DISK_ALARM, { periodInMinutes: 5 });
  });
  void browser.alarms.get(CHECK_ALARM).then((a) => {
    if (!a) void browser.alarms.create(CHECK_ALARM, { periodInMinutes: 30 });
  });
  // Cada vez que se activa la extensión (al abrir Chrome, al instalarse o al despertar).
  browser.runtime.onStartup.addListener(() => void checkForUpdate());
  browser.runtime.onInstalled.addListener(() => void checkForUpdate());
}
