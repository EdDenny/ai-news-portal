"""
HTTP Trigger Server for Render.com Free Web Service.
- GET/POST /run?secret=...        : Runs the fast news draft pipeline.
- POST /generate-audio            : Generates MP3 audio for an approved article and attaches it via Worker API.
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

import requests

from main import run_pipeline
from tts_uploader import TTSR2Uploader

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("render_server")

_pipeline_lock = threading.Lock()
_audio_lock = threading.Lock()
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


def _generate_audio_for_article(article_id: int) -> None:
    worker_base_url = os.getenv("WORKER_BASE_URL", "").strip().rstrip("/")
    api_secret = os.getenv("API_SECRET", "").strip()
    if not worker_base_url or not api_secret:
        logger.error("Missing WORKER_BASE_URL or API_SECRET for audio generation.")
        return

    with _audio_lock:
        try:
            logger.info("Fetching approved article #%d for TTS audio generation...", article_id)
            get_resp = requests.get(f"{worker_base_url}/api/news/{article_id}", timeout=20)
            get_resp.raise_for_status()
            article = get_resp.json()

            if article.get("audio_url"):
                logger.info("Article #%d already has audio_url; skipping.", article_id)
                return

            url_hash = article.get("url_hash") or f"id_{article_id}"
            title_mm = article.get("title_mm") or ""
            content_mm = article.get("content_mm") or article.get("summary_mm") or ""

            uploader = TTSR2Uploader()
            audio_url = uploader.generate_and_upload(
                url_hash=url_hash,
                title_mm=title_mm,
                content_mm=content_mm,
            )

            patch_resp = requests.post(
                f"{worker_base_url}/api/article/{article_id}/audio",
                headers={
                    "Content-Type": "application/json",
                    "X-API-Secret": api_secret,
                },
                json={"audio_url": audio_url},
                timeout=20,
            )
            patch_resp.raise_for_status()
            logger.info("Successfully attached audio to article #%d: %s", article_id, audio_url)
        except Exception as exc:
            logger.exception("Failed to generate/attach audio for article #%d: %s", article_id, exc)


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
            self._send_json(200, {"status": "ok", **_state})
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

        if path == "/generate-audio" and self.command == "POST":
            if not self._is_authorized(query_params):
                self._send_json(401, {"error": "Unauthorized"})
                return

            try:
                content_len = int(self.headers.get("Content-Length", "0"))
                raw_body = self.rfile.read(content_len) if content_len > 0 else b"{}"
                data = json.loads(raw_body.decode("utf-8"))
                article_id = int(data["article_id"])
            except Exception:
                self._send_json(400, {"error": "Invalid JSON or missing integer article_id"})
                return

            thread = threading.Thread(target=_generate_audio_for_article, args=(article_id,), daemon=True)
            thread.start()
            self._send_json(202, {"status": "audio_generation_started", "article_id": article_id})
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
    logger.info("AI News Pipeline Trigger Server listening on 0.0.0.0:%d", port)
    server.serve_forever()


if __name__ == "__main__":
    main()
