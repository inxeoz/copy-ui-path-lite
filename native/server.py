#!/usr/bin/env python3
"""Local sidecar for copy-ui-path-lite image paths.

Listens only on 127.0.0.1 and writes images with native/host.py's save_image().
"""

import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

from host import save_image


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        payload = json.dumps(value).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_OPTIONS(self):
        self.reply(204, {})

    def do_POST(self):
        if urlparse(self.path).path != "/save":
            self.reply(404, {"error": "not found"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            message = json.loads(self.rfile.read(size).decode("utf-8"))
            path = save_image(message.get("dataUrl"))
        except Exception as error:
            self.reply(400, {"error": str(error)})
            return
        self.reply(200, {"path": path})

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 18765
    print("Listening on http://127.0.0.1:" + str(port) + "/save", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
