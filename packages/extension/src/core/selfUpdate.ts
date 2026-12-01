// Moonly Stream: auto-actualización sin tienda.
// El instalador de Mac reemplaza los archivos de la carpeta cuando sale una release nueva.
// Cada 5 min la extensión lee su manifest del disco y, si la versión cambió, se recarga sola
// (misma carpeta = mismo id, así que los ajustes se conservan).
import { browser } from "wxt/browser";

const ALARM = "moonly-self-update";

async function checkForNewFiles(): Promise<void> {
  try {
    const self = await browser.management.getSelf();
    if (self.installType !== "development") return;
    const r = await fetch(new URL("/manifest.json", location.origin), { cache: "no-store" });
    const onDisk = ((await r.json()) as { version?: string }).version;
    if (onDisk && onDisk !== browser.runtime.getManifest().version) browser.runtime.reload();
  } catch {
    // Archivos a medio copiar: se reintenta en la próxima vuelta.
  }
}

export function installSelfUpdate(): void {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void checkForNewFiles();
  });
  void browser.alarms.get(ALARM).then((a) => {
    if (!a) void browser.alarms.create(ALARM, { periodInMinutes: 5 });
  });
}
