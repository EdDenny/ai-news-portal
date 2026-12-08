"""
Burmese Text Sanitizer, Microsoft edge-tts MP3 Generator & GitHub API Audio Uploader.
Uploads generated MP3s directly to `frontend/audio/` in your GitHub repository via
GitHub REST API so Cloudflare Pages serves them publicly (100% Free, No Credit Card, No R2).
"""

from __future__ import annotations

import asyncio
import base64
import logging
import os
import re
import tempfile
from pathlib import Path

import edge_tts
import requests

logger = logging.getLogger(__name__)

DEFAULT_TTS_VOICE = "my-MM-NilarNeural"


def sanitize_burmese_text(raw_text: str) -> str:
    """
    Sanitize Burmese news text for smooth edge-tts pronunciation:
    - Removes HTML tags, URLs, hashtags, mentions, emojis, and stray symbols.
    - Preserves Myanmar script (U+1000-U+109F, U+AA60-U+AA7F, U+A9E0-U+A9FF),
      ASCII letters/digits for brand names, and standard punctuation.
    - Normalizes whitespace and paragraph pauses.
    """
    text = re.sub(r"<[^>]+>", " ", raw_text)
    text = re.sub(r"https?://\S+|www\.\S+", " ", text, flags=re.IGNORECASE)
    text = re.sub(r"[#@]\S+", " ", text)

    text = re.sub(
        r"[^\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FFA-Za-z0-9\s\.\,\!\?\:\;\-\(\)\'\"၊။]",
        " ",
        text,
    )

    paragraphs = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n+", text)]
    paragraphs = [p for p in paragraphs if p]
    return "\n\n".join(paragraphs)


async def _synthesize_mp3(clean_text: str, output_path: Path, voice: str) -> None:
    """Asynchronously synthesize Burmese MP3 using Microsoft Edge TTS."""
    communicate = edge_tts.Communicate(text=clean_text, voice=voice)
    await communicate.save(str(output_path))


class TTSR2Uploader:
    """
    Synthesizes Burmese MP3 audio with edge-tts and uploads directly to GitHub
    `frontend/audio/` via GitHub Contents API (triggers Cloudflare Pages deploy).
    """

    def __init__(self) -> None:
        self.voice = os.getenv("TTS_VOICE", DEFAULT_TTS_VOICE).strip() or DEFAULT_TTS_VOICE
        self.github_token = os.getenv("GITHUB_TOKEN", "").strip()
        self.github_repo = os.getenv("GITHUB_REPO", "").strip().strip("/")
        self.github_branch = os.getenv("GITHUB_BRANCH", "main").strip() or "main"
        self.public_url = (
            os.getenv("SITE_PUBLIC_URL") or os.getenv("R2_PUBLIC_URL") or ""
        ).strip().rstrip("/")

        missing = [
            name
            for name, val in (
                ("GITHUB_TOKEN", self.github_token),
                ("GITHUB_REPO", self.github_repo),
                ("SITE_PUBLIC_URL", self.public_url),
            )
            if not val
        ]
        if missing:
            raise ValueError(
                f"Missing required environment variables for audio upload: {', '.join(missing)}"
            )

        self.session = requests.Session()
        self.session.headers.update(
            {
                "Authorization": f"Bearer {self.github_token}",
                "Accept": "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
            }
        )

    def _upload_to_github(self, local_path: Path, repo_file_path: str) -> None:
        api_url = f"https://api.github.com/repos/{self.github_repo}/contents/{repo_file_path}"

        # Check if file already exists to include its SHA
        existing_sha = None
        get_resp = self.session.get(api_url, params={"ref": self.github_branch}, timeout=15)
        if get_resp.status_code == 200:
            existing_sha = get_resp.json().get("sha")

        encoded_content = base64.b64encode(local_path.read_bytes()).decode("ascii")
        payload: dict[str, str] = {
            "message": f"Add audio {local_path.name}",
            "content": encoded_content,
            "branch": self.github_branch,
        }
        if existing_sha:
            payload["sha"] = existing_sha

        put_resp = self.session.put(api_url, json=payload, timeout=30)
        if put_resp.status_code not in (200, 201):
            raise RuntimeError(
                f"GitHub audio upload failed ({put_resp.status_code}): {put_resp.text[:300]}"
            )

    def generate_and_upload(self, url_hash: str, title_mm: str, content_mm: str) -> str:
        """
        Generate MP3 audio for the Burmese article, upload to GitHub frontend/audio/,
        clean up temp file, and return the public Cloudflare Pages audio URL.
        """
        short_hash = url_hash[:12]
        filename = f"news_{short_hash}.mp3"
        local_path = Path(tempfile.gettempdir()) / filename
        repo_file_path = f"frontend/audio/{filename}"

        combined_text = f"{title_mm}\n\n{content_mm}"
        clean_text = sanitize_burmese_text(combined_text)
        if not clean_text:
            raise ValueError("Sanitized Burmese text is empty; cannot synthesize TTS audio.")

        try:
            logger.info("Synthesizing TTS audio (%s) for %s...", self.voice, filename)
            asyncio.run(_synthesize_mp3(clean_text, local_path, self.voice))

            if not local_path.exists() or local_path.stat().st_size == 0:
                raise RuntimeError(f"edge-tts failed to create non-empty MP3 at {local_path}")

            logger.info(
                "Uploading %s (%d bytes) to GitHub %s...",
                repo_file_path,
                local_path.stat().st_size,
                self.github_repo,
            )
            self._upload_to_github(local_path, repo_file_path)

            public_audio_url = f"{self.public_url}/audio/{filename}"
            logger.info("Audio uploaded successfully: %s", public_audio_url)
            return public_audio_url

        finally:
            if local_path.exists():
                try:
                    local_path.unlink()
                except OSError as exc:
                    logger.warning("Could not delete temp file %s: %s", local_path, exc)
