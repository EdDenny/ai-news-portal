"""
Main Automation Pipeline Orchestrator for AI News Portal.
Coordinates RSS fetching, D1 duplicate checks, Gemini translation, on-demand og:image scraping,
edge-tts audio upload, and Telegram draft submission with rate pacing.
"""

from __future__ import annotations

import logging
import os
import sys
import time
from pathlib import Path
from typing import Any

import requests

from gemini_processor import GeminiNewsProcessor
from rss_fetcher import fetch_recent_articles, scrape_og_image_for_url
from tts_uploader import TTSR2Uploader

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("pipeline")

RATE_PACE_SECONDS = 5


class WorkerClient:
    """HTTP client for authenticated internal Cloudflare Worker routes."""

    def __init__(self, base_url: str, api_secret: str) -> None:
        self.base_url = base_url.rstrip("/")
        self.session = requests.Session()
        self.session.headers.update(
            {
                "Content-Type": "application/json",
                "X-API-Secret": api_secret,
            }
        )

    def check_url(self, url_hash: str) -> dict[str, Any]:
        resp = self.session.post(
            f"{self.base_url}/api/check-url",
            json={"url_hash": url_hash},
            timeout=20,
        )
        resp.raise_for_status()
        return resp.json()

    def submit_draft(self, payload: dict[str, Any]) -> dict[str, Any]:
        resp = self.session.post(
            f"{self.base_url}/api/draft",
            json=payload,
            timeout=30,
        )
        resp.raise_for_status()
        return resp.json()


def run_pipeline() -> int:
    worker_base_url = os.getenv("WORKER_BASE_URL", "").strip()
    api_secret = os.getenv("API_SECRET", "").strip()
    max_articles_raw = os.getenv("MAX_ARTICLES_PER_RUN", "8").strip()

    if not worker_base_url or not api_secret:
        logger.error("WORKER_BASE_URL and API_SECRET environment variables are required.")
        return 1

    try:
        max_articles_per_run = max(1, int(max_articles_raw))
    except ValueError:
        max_articles_per_run = 8

    feeds_path = Path(__file__).resolve().parent / "feeds.json"

    try:
        worker = WorkerClient(worker_base_url, api_secret)
        gemini = GeminiNewsProcessor()
        tts_uploader = TTSR2Uploader()
    except Exception as exc:
        logger.error("Pipeline initialization failed: %s", exc)
        return 1

    articles = fetch_recent_articles(feeds_path, max_age_hours=12)
    if not articles:
        logger.info("No fresh articles found in the last 12 hours. Exiting cleanly.")
        return 0

    submitted_count = 0
    skipped_existing = 0
    skipped_irrelevant = 0
    skipped_duplicate_topic = 0
    failed_count = 0
    session_titles: list[str] = []

    for article in articles:
        if submitted_count >= max_articles_per_run:
            logger.info("Reached MAX_ARTICLES_PER_RUN (%d). Stopping run.", max_articles_per_run)
            break

        title_en = article["title_en"]
        url_hash = article["url_hash"]

        try:
            check_data = worker.check_url(url_hash)
            if check_data.get("exists"):
                skipped_existing += 1
                logger.debug("Skipping already-seen URL hash %s: %s", url_hash[:12], title_en)
                continue

            recent_titles = list(check_data.get("recent_titles") or []) + session_titles

            logger.info("Evaluating with Gemini: [%s] %s", article["source_name"], title_en)
            gemini_result = gemini.process_article(article, recent_titles)
            if not gemini_result:
                failed_count += 1
                logger.warning("Gemini processing failed for: %s", title_en)
                continue

            if not gemini_result["is_relevant"]:
                skipped_irrelevant += 1
                logger.info("Skipped (irrelevant): %s", title_en)
                continue

            if gemini_result["is_duplicate_topic"]:
                skipped_duplicate_topic += 1
                logger.info("Skipped (duplicate topic): %s", title_en)
                continue

            if not gemini_result["title_mm"] or not gemini_result["content_mm"]:
                failed_count += 1
                logger.warning("Gemini returned empty Burmese content for: %s", title_en)
                continue

            image_url = article.get("image_url")
            if not image_url:
                image_url = scrape_og_image_for_url(article["source_url"])

            audio_url = tts_uploader.generate_and_upload(
                url_hash=url_hash,
                title_mm=gemini_result["title_mm"],
                content_mm=gemini_result["content_mm"],
            )

            draft_payload = {
                "url_hash": url_hash,
                "source_url": article["source_url"],
                "source_name": article["source_name"],
                "category": gemini_result["category"],
                "title_en": title_en,
                "title_mm": gemini_result["title_mm"],
                "summary_mm": gemini_result["summary_mm"],
                "content_mm": gemini_result["content_mm"],
                "image_url": image_url,
                "audio_url": audio_url,
            }

            draft_resp = worker.submit_draft(draft_payload)
            submitted_count += 1
            session_titles.append(title_en)

            logger.info(
                "Draft #%s submitted to Telegram (%d/%d): [%s] %s",
                draft_resp.get("id"),
                submitted_count,
                max_articles_per_run,
                gemini_result["category"],
                gemini_result["title_mm"],
            )

            if submitted_count < max_articles_per_run:
                time.sleep(RATE_PACE_SECONDS)

        except Exception as exc:
            failed_count += 1
            logger.exception("Error processing article '%s': %s", title_en, exc)
            continue

    logger.info(
        "Pipeline run complete | submitted=%d | existing=%d | irrelevant=%d | dup_topic=%d | failed=%d",
        submitted_count,
        skipped_existing,
        skipped_irrelevant,
        skipped_duplicate_topic,
        failed_count,
    )
    return 0


if __name__ == "__main__":
    sys.exit(run_pipeline())