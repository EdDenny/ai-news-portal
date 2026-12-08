"""
Burmese Text Sanitizer, Microsoft edge-tts MP3 Generator & Cloudflare Pages Static Audio Saver.
Zero-credit-card alternative to R2: saves MP3 files to frontend/audio/ so GitHub Actions
commits them and Cloudflare Pages serves them publicly at <SITE_PUBLIC_URL>/audio/<filename>.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
from pathlib import Path

import edge_tts

logger = logging.getLogger(__name__)

DEFAULT_TTS_VOICE = "my-MM-NilarNeural"
REPO_ROOT = Path(__file__).resolve().parent.parent
AUDIO_OUTPUT_DIR = REPO_ROOT / "frontend" / "audio"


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
    Synthesizes Burmese MP3 audio with edge-tts and saves directly into frontend/audio/
    for automatic Cloudflare Pages static hosting (no credit card / R2 required).
    """

    def __init__(self) -> None:
        self.voice = os.getenv("TTS_VOICE", DEFAULT_TTS_VOICE).strip() or DEFAULT_TTS_VOICE
        self.public_url = (
            os.getenv("SITE_PUBLIC_URL") or os.getenv("R2_PUBLIC_URL") or ""
        ).strip().rstrip("/")

        if not self.public_url:
            raise ValueError(
                "Missing required SITE_PUBLIC_URL environment variable "
                "(e.g. https://your-site.pages.dev or https://yourdomain.com)."
            )

        AUDIO_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    def generate_and_upload(self, url_hash: str, title_mm: str, content_mm: str) -> str:
        """
        Generate MP3 audio into frontend/audio/news_<hash[:12]>.mp3
        and return its public Cloudflare Pages URL.
        """
        short_hash = url_hash[:12]
        filename = f"news_{short_hash}.mp3"
        output_path = AUDIO_OUTPUT_DIR / filename

        combined_text = f"{title_mm}\n\n{content_mm}"
        clean_text = sanitize_burmese_text(combined_text)
        if not clean_text:
            raise ValueError("Sanitized Burmese text is empty; cannot synthesize TTS audio.")

        logger.info("Synthesizing TTS audio (%s) for %s...", self.voice, filename)
        asyncio.run(_synthesize_mp3(clean_text, output_path, self.voice))

        if not output_path.exists() or output_path.stat().st_size == 0:
            raise RuntimeError(f"edge-tts failed to create non-empty MP3 at {output_path}")

        public_audio_url = f"{self.public_url}/audio/{filename}"
        logger.info(
            "Saved audio (%d bytes) to %s -> %s",
            output_path.stat().st_size,
            output_path,
            public_audio_url,
        )
        return public_audio_url