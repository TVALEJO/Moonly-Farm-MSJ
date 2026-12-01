// Moonly Stream: auto-actualización sin tienda.
// El instalador de Mac reemplaza los archivos de la carpeta cuando sale una release nueva.
// Cada 5 min la extensión lee su manifest del disco y, si la versión cambió, se recarga sola
// (misma carpeta = mismo id, así que los ajustes se conservan).
const ALARM = "moonly-self-update";

async function checkForNewFiles(): Promise<void> {
  try {
    const self = await chrome.management.getSelf();
    if (self.installType !== "development") return;
    const r = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
    const onDisk = ((await r.json()) as { version?: string }).version;
    if (onDisk && onDisk !== chrome.runtime.getManifest().version) chrome.runtime.reload();
  } catch {
    // Archivos a medio copiar: se reintenta en la próxima vuelta.
  }
}

export function installSelfUpdate(): void {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void checkForNewFiles();
  });
  void chrome.alarms.get(ALARM).then((a) => {
    if (!a) void chrome.alarms.create(ALARM, { periodInMinutes: 5 });
  });
}
