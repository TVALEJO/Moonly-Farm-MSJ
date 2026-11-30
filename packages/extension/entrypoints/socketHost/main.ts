import { browser } from "wxt/browser";
import { bridgeSocketHost, type SocketHostPort } from "../../src/core/socketHost";

// The offscreen socket host's document: relays between the service worker
// and the Worker that owns the sockets (#792).
// Moonly Stream: este documento también aloja el audio del Chat IA, así que el
// service worker puede pedir que se rehaga el Worker sin cerrar el documento.
function startSocketWorker(): Worker {
  const worker = new Worker(new URL("../../src/core/socketHostWorker.ts", import.meta.url), {
    type: "module",
  });
  bridgeSocketHost({
    connect: (name) => browser.runtime.connect({ name }) as unknown as SocketHostPort,
    worker,
  });
  return worker;
}
let worker = startSocketWorker();
browser.runtime.onMessage.addListener((message: unknown) => {
  const m = message as { ns?: string; type?: string } | undefined;
  if (m?.ns === "kac-host" && m.type === "reconnectSocketHost") {
    worker.terminate();
    worker = startSocketWorker();
  }
});
