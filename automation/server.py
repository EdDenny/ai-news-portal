"""
HTTP Trigger Server for Render.com Free Web Service (v4).
Audio/TTS completely removed — ultra-lightweight, fast news & live-facts trigger server.
- GET/POST /health            : Status check
- GET/POST /run?secret=...    : Triggers the 30-minute news + live-facts pipeline
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import threading
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

from main import run_pipeline

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("render_server")

_pipeline_lock = threading.Lock()
_state = {
    "running": False,
    "last_started_at": None,
    "last_finished_at": None,
    "last_exit_code": None,
}


def _run_in_background() -> None:
    try:
        exit_code = run_pipeline()
        _state["last_exit_code"] = exit_code
    except Exception as exc:
        logger.exception("Background pipeline crashed: %s", exc)
        _state["last_exit_code"] = 1
    finally:
        _state["last_finished_at"] = datetime.now(timezone.utc).isoformat()
        _state["running"] = False
        _pipeline_lock.release()


class TriggerHandler(BaseHTTPRequestHandler):
    def _send_json(self, status_code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _is_authorized(self, query_params: dict[str, list[str]]) -> bool:
        expected = os.getenv("API_SECRET", "").strip()
        if not expected:
            return False
        header_secret = (self.headers.get("X-API-Secret") or "").strip()
        query_secret = (query_params.get("secret", [""])[0] or "").strip()
        provided = header_secret or query_secret
        return hmac.compare_digest(provided, expected)

    def _handle_request(self) -> None:
        parsed = urlsplit(self.path)
        path = parsed.path.rstrip("/") or "/"
        query_params = parse_qs(parsed.query)

        if path in ("/", "/health"):
            self._send_json(200, {"status": "ok", "version": "v4", **_state})
            return

        if path == "/run":
            if not self._is_authorized(query_params):
                self._send_json(401, {"error": "Unauthorized"})
                return

            if not _pipeline_lock.acquire(blocking=False):
                self._send_json(200, {"status": "already_running", **_state})
                return

            _state["running"] = True
            _state["last_started_at"] = datetime.now(timezone.utc).isoformat()
            thread = threading.Thread(target=_run_in_background, daemon=True)
            thread.start()

            self._send_json(202, {"status": "started", "started_at": _state["last_started_at"]})
            return

        self._send_json(404, {"error": "Not Found"})

    def do_GET(self) -> None:
        self._handle_request()

    def do_POST(self) -> None:
        self._handle_request()

    def log_message(self, format: str, *args) -> None:
        logger.info("%s - %s", self.address_string(), format % args)


def main() -> None:
    port = int(os.getenv("PORT", "10000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), TriggerHandler)
    logger.info("Update News Myanmar Trigger Server (v4) listening on 0.0.0.0:%d", port)
    server.serve_forever()


if __name__ == "__main__":
    main()
