"""Standard-library server for dev, tests and the demo: the API plus the static app.

python server/devserver.py [--host 127.0.0.1] [--port 8800] [--data server/data] [--config file] [--no-ai]
Model and speech settings: server/config.json (see config.py).
Logs only method, path and status. Never bodies.
"""
import argparse
import json
import mimetypes
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from api import Api  # noqa: E402
import config  # noqa: E402
from llm import make_llm  # noqa: E402
from store import Store  # noqa: E402
from stt import make_stt  # noqa: E402

API_PATHS = {"/health", "/advocate-key", "/reports", "/extract", "/transcribe"}
APP_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "app"))
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("application/json", ".json")


def make_handler(api):
    class Handler(BaseHTTPRequestHandler):
        server_version = "constancia"
        sys_version = ""

        def log_message(self, fmt, *args):  # path + status only
            sys.stderr.write(f"{self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}\n")

        def _cors(self):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _send(self, status, data, ctype="application/json"):
            body = data if isinstance(data, bytes) else json.dumps(data).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.end_headers()
            self.wfile.write(body)

        def _api(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length > 10 * 1024 * 1024:
                return self._send(413, {"error": "too large"})
            body = self.rfile.read(length) if length else b""
            status, data = api.handle(self.command, self.path, body, self.client_address[0])
            self._send(status, data)

        def _static(self):
            rel = self.path.split("?")[0].split("#")[0].lstrip("/") or "index.html"
            full = os.path.abspath(os.path.join(APP_DIR, rel))
            if not full.startswith(APP_DIR + os.sep) or not os.path.isfile(full):
                return self._send(404, {"error": "not found"})
            with open(full, "rb") as f:
                data = f.read()
            self._send(200, data, mimetypes.guess_type(full)[0] or "application/octet-stream")

        def _dispatch(self):
            if self.path.split("?")[0].rstrip("/") in API_PATHS:
                self._api()
            elif self.command == "GET":
                self._static()
            else:
                self._send(404, {"error": "not found"})

        do_GET = do_POST = do_PUT = _dispatch

        def do_OPTIONS(self):
            self.send_response(204)
            self._cors()
            self.end_headers()

    return Handler


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8800)
    p.add_argument("--data", default=os.path.join(os.path.dirname(__file__), "data"))
    p.add_argument("--config", help="settings file (default server/config.json)")
    p.add_argument("--no-ai", action="store_true", help="no AI and no speech, whatever the config says")
    a = p.parse_args()
    cfg = config.load(a.config)
    api = Api(Store(a.data), None if a.no_ai else make_llm(cfg["ai"]), None if a.no_ai else make_stt(cfg["speech"]))
    srv = ThreadingHTTPServer((a.host, a.port), make_handler(api))
    ai = "off" if a.no_ai else f'{cfg["ai"]["provider"]} {cfg["ai"]["model"]}'
    print(f"Constancia dev server on http://{a.host}:{a.port} (AI: {ai})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
