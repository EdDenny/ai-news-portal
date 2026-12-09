"""
Main Automation Pipeline Orchestrator for Update News Myanmar (v4):
- Audio/TTS completely removed for fast execution
- Guarantees high-res images (RSS + og:image + JSON-LD + related-source fallback; skips imageless stories)
- Spotless Burmese spelling & multi-source synthesis
- Generates 30-minute Live News Facts tied to latest breaking news & publishes to Worker /api/facts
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
from rss_fetcher import fetch_recent_articles, find_related_articles, scrape_article_details

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("pipeline")

RATE_PACE_SECONDS = 2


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

    def save_facts(self, facts: list[dict[str, str]]) -> dict[str, Any]:
        resp = self.session.post(
            f"{self.base_url}/api/facts",
            json={"facts": facts},
            timeout=20,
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
    except Exception as exc:
        logger.error("Pipeline initialization failed: %s", exc)
        return 1

    articles = fetch_recent_articles(feeds_path, max_age_hours=12)
    if not articles:
        logger.info("No fresh articles found in the last 12 hours. Exiting cleanly.")
        return 0

    submitted_count = 0
    skipped_existing = 0
    skipped_no_image = 0
    skipped_irrelevant = 0
    skipped_duplicate_topic = 0
    failed_count = 0
    session_titles: list[str] = []
    consumed_hashes: set[str] = set()
    latest_for_facts: list[dict[str, str]] = []

    for article in articles:
        if submitted_count >= max_articles_per_run:
            logger.info("Reached MAX_ARTICLES_PER_RUN (%d). Stopping article loop.", max_articles_per_run)
            break

        title_en = article["title_en"]
        url_hash = article["url_hash"]
        if url_hash in consumed_hashes:
            continue

        try:
            check_data = worker.check_url(url_hash)
            if check_data.get("exists"):
                skipped_existing += 1
                continue

            recent_titles = list(check_data.get("recent_titles") or []) + session_titles

            # Scrape full article text & high-res image from primary source
            scraped_img, full_body_en = scrape_article_details(article["source_url"], timeout=7)
            # Prefer high-res scraped og:image/JSON-LD over small RSS thumbnails
            image_url = scraped_img or article.get("image_url")

            # Find related articles from other outlets covering the same story
            related = find_related_articles(article, articles, max_related=2)
            enriched_related: list[dict[str, Any]] = []
            for rel in related:
                rel_img, rel_body = scrape_article_details(rel["source_url"], timeout=6)
                if not image_url:
                    image_url = rel_img or rel.get("image_url")
                enriched_related.append(
                    {
                        "title_en": rel["title_en"],
                        "excerpt_en": rel.get("excerpt_en", ""),
                        "full_body_en": rel_body,
                    }
                )
                consumed_hashes.add(rel["url_hash"])

            # Ensure every published story has a real, valid image
            if not image_url:
                skipped_no_image += 1
                logger.info("Skipped (no valid image found): %s", title_en)
                continue

            logger.info("Synthesizing (%d source(s)): %s", 1 + len(enriched_related), title_en)
            gemini_result = gemini.process_article(
                article,
                recent_titles,
                full_body_en=full_body_en,
                related_articles=enriched_related,
            )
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
            }

            draft_resp = worker.submit_draft(draft_payload)
            submitted_count += 1
            session_titles.append(title_en)
            consumed_hashes.add(url_hash)
            latest_for_facts.append(
                {
                    "category": gemini_result["category"],
                    "title": title_en,
                    "summary": gemini_result["summary_mm"],
                }
            )

            mode_str = "AUTO-PUBLISHED" if draft_resp.get("auto_approved") else "DRAFT"
            logger.info(
                "%s #%s (ID: %s) sent to Telegram (%d/%d): [%s] %s",
                mode_str,
                draft_resp.get("id"),
                draft_resp.get("public_id"),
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

    # Generate 30-minute Live News Facts tied to the latest breaking stories
    try:
        fact_sources = latest_for_facts or [
            {"category": "World", "title": a["title_en"], "summary": a.get("excerpt_en", "")[:300]}
            for a in articles[:8]
        ]
        facts = gemini.generate_news_facts(fact_sources)
        if facts:
            facts_resp = worker.save_facts(facts)
            logger.info("Updated %d live news facts on Home Page.", facts_resp.get("count", len(facts)))
    except Exception as exc:
        logger.warning("Live news facts update skipped due to error: %s", exc)

    logger.info(
        "Pipeline complete | submitted=%d | existing=%d | no_img=%d | irrelevant=%d | dup=%d | failed=%d",
        submitted_count,
        skipped_existing,
        skipped_no_image,
        skipped_irrelevant,
        skipped_duplicate_topic,
        failed_count,
    )
    return 0


if __name__ == "__main__":
    sys.exit(run_pipeline())
