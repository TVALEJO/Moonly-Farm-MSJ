#!/usr/bin/env python3
"""Servidor local (solo 127.0.0.1) para vigilar y controlar Kick AI Chat.

- POST /event   -> la extensión reporta lo que envía/descarta; se guarda en events.log (JSON por línea)
- GET  /control -> la extensión lee control.json (pausar/activar/recargar)

Comandos (escriben control.json):
  python3 control_server.py pause
  python3 control_server.py resume
  python3 control_server.py reload
"""
import json, sys, time, os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
EVENTS = os.path.join(HERE, "events.log")
CONTROL = os.path.join(HERE, "control.json")
DECISIONS = os.path.join(HERE, "decisions.json")
PORT = 8765


def read_control():
    try:
        with open(CONTROL) as f:
            return json.load(f)
    except Exception:
        return {}


def read_decisions():
    try:
        with open(DECISIONS) as f:
            return json.load(f)
    except Exception:
        return {}


def decide(i, v):
    d = read_decisions()
    d[str(i)] = v
    with open(DECISIONS, "w") as f:
        json.dump(d, f)


def write_control(**kw):
    c = read_control()
    c.update(kw)
    with open(CONTROL, "w") as f:
        json.dump(c, f)


class H(BaseHTTPRequestHandler):
    def _send(self, code, body=b"{}"):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/control"):
            return self._send(200, json.dumps(read_control()).encode())
        if self.path.startswith("/decision"):
            i = self.path.split("id=")[-1]
            return self._send(200, json.dumps({"decision": read_decisions().get(i)}).encode())
        self._send(404)

    def do_POST(self):
        if not self.path.startswith("/event"):
            return self._send(404)
        n = min(int(self.headers.get("Content-Length", 0)), 20000)
        try:
            ev = json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return self._send(400)
        ev["ts"] = time.strftime("%H:%M:%S")
        with open(EVENTS, "a") as f:
            f.write(json.dumps(ev, ensure_ascii=False) + "\n")
        self._send(200)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "serve"
    now = int(time.time() * 1000)
    if cmd == "pause":
        write_control(enabledCmd={"id": now, "value": False}); print("pausa enviada")
    elif cmd == "resume":
        write_control(enabledCmd={"id": now, "value": True}); print("activar enviado")
    elif cmd in ("ok", "no"):
        decide(sys.argv[2], cmd); print(f"{cmd} -> {sys.argv[2]}")
    elif cmd == "edit":
        decide(sys.argv[2], {"edit": " ".join(sys.argv[3:])}); print(f"edit -> {sys.argv[2]}")
    elif cmd == "mode":
        write_control(settingsCmd={"id": now, "patch": {"mode": sys.argv[2]}}); print(f"modo -> {sys.argv[2]}")
    elif cmd == "reload":
        write_control(reloadId=now); print("recarga enviada")
    else:
        if not os.path.exists(CONTROL):
            write_control()
        print(f"Kick AI Chat monitor en http://127.0.0.1:{PORT}", flush=True)
        ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
