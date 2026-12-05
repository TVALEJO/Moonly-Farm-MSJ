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

// Por qué una versión nueva no se pudo instalar sola. El popup lo muestra con
// los pasos para arreglarlo; se borra en cuanto la extensión está al día.
export const UPDATE_STATUS_KEY = "moonly.updateStatus";
export type UpdateProblem = "no-helper" | "wrong-folder" | "helper-failed";
export interface UpdateStatus {
  latest: string;
  current: string;
  problem: UpdateProblem;
  at: string;
}

/**
 * El problema según lo que respondió el ayudante. `filesChanged` dice si los
 * archivos de la carpeta que Chrome carga cambiaron tras la actualización.
 */
export function diagnoseUpdate(input: {
  latest: string;
  current: string;
  helperError?: string;
  reply?: { ok?: boolean; version?: string };
  filesChanged: boolean;
}): UpdateProblem | undefined {
  if (input.helperError !== undefined) {
    // Chrome no encuentra el ayudante: la extensión no se instaló con el instalador.
    return /not found|forbidden|not allowed|access/i.test(input.helperError)
      ? "no-helper"
      : "helper-failed";
  }
  if (!input.reply?.ok) return "helper-failed";
  if (input.filesChanged) return undefined;
  // El ayudante dejó la versión nueva en su carpeta, pero Chrome carga otra.
  if (input.reply.version && isNewer(input.reply.version, input.current)) return "wrong-folder";
  return "helper-failed";
}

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

/** Recarga si los archivos en disco son de otra versión. Devuelve si lo hizo. */
async function reloadIfFilesChanged(): Promise<boolean> {
  try {
    if (!(await isUnpacked())) return false;
    const r = await fetch(new URL("/manifest.json", location.origin), { cache: "no-store" });
    const onDisk = ((await r.json()) as { version?: string }).version;
    if (onDisk && onDisk !== browser.runtime.getManifest().version) {
      browser.runtime.reload();
      return true;
    }
  } catch {
    // Archivos a medio copiar: se reintenta en la próxima vuelta.
  }
  return false;
}

async function recordProblem(status: UpdateStatus | undefined): Promise<void> {
  if (!status) {
    await browser.storage.local.remove(UPDATE_STATUS_KEY);
    return;
  }
  const previous = (await browser.storage.local.get(UPDATE_STATUS_KEY))[UPDATE_STATUS_KEY] as
    | UpdateStatus
    | undefined;
  await browser.storage.local.set({ [UPDATE_STATUS_KEY]: status });
  // Un aviso del sistema por versión y problema; el popup lo sigue mostrando.
  if (previous?.latest === status.latest && previous.problem === status.problem) return;
  await browser.notifications
    .create("moonly-update-problem", {
      type: "basic",
      iconUrl: browser.runtime.getURL("/icon/128.png"),
      title: `Moonly Stream ${status.latest} no se pudo instalar sola`,
      message: "Abre la extensión: te digo qué hacer (es un paso, una sola vez).",
    })
    .catch(() => undefined);
}

export async function checkForUpdate(): Promise<void> {
  try {
    if (!(await isUnpacked())) return;
    const r = await fetch(LATEST, {
      cache: "no-store",
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!r.ok) return;
    const latest = String(((await r.json()) as { tag_name?: string }).tag_name ?? "").replace(
      /^v/,
      "",
    );
    const current = browser.runtime.getManifest().version;
    if (!latest || !isNewer(latest, current)) {
      await recordProblem(undefined);
      return;
    }
    let reply: { ok?: boolean; version?: string } | undefined;
    let helperError: string | undefined;
    try {
      reply = (await browser.runtime.sendNativeMessage(HOST, { cmd: "update" })) as typeof reply;
    } catch (error) {
      helperError = error instanceof Error ? error.message : String(error);
    }
    const filesChanged = reply?.ok ? await reloadIfFilesChanged() : false;
    const problem = diagnoseUpdate({ latest, current, helperError, reply, filesChanged });
    await recordProblem(
      problem ? { latest, current, problem, at: new Date().toISOString() } : undefined,
    );
  } catch {
    // Sin conexión con GitHub: se reintenta en la próxima vuelta.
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
