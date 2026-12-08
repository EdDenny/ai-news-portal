"""
Fast Concurrent RSS Feed Fetcher with Hard 25s Global Deadline & Per-Feed Size/Time Caps.
Prevents slow or hanging RSS servers from ever stalling the pipeline.
"""

from __future__ import annotations

import calendar
import hashlib
import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

import feedparser
import requests
from bs4 import BeautifulSoup

logger = logging.getLogger(__name__)

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

TRACKING_PARAM_PREFIXES = ("utm_", "at_", "fbclid", "gclid", "mc_", "ocid", "ref", "s_cid", "ns_")
MAX_FEED_BYTES = 2 * 1024 * 1024  # 2 MB cap per RSS feed


def normalize_url(raw_url: str) -> str:
    """Normalize a URL by removing tracking parameters, fragments, and trailing slashes."""
    parsed = urlsplit(raw_url.strip())
    scheme = (parsed.scheme or "https").lower()
    netloc = parsed.netloc.lower()
    path = parsed.path.rstrip("/") or "/"

    filtered_params = [
        (k, v)
        for k, v in parse_qsl(parsed.query, keep_blank_values=False)
        if not any(k.lower().startswith(prefix) for prefix in TRACKING_PARAM_PREFIXES)
    ]
    filtered_params.sort(key=lambda pair: pair[0])
    query = urlencode(filtered_params)

    return urlunsplit((scheme, netloc, path, query, ""))


def hash_url(normalized_url: str) -> str:
    """Return SHA-256 hex digest of a normalized URL."""
    return hashlib.sha256(normalized_url.encode("utf-8")).hexdigest()


def parse_entry_published_utc(entry: Any) -> datetime | None:
    """Parse feedparser entry timestamp into a timezone-aware UTC datetime."""
    time_struct = entry.get("published_parsed") or entry.get("updated_parsed")
    if not time_struct:
        return None
    try:
        epoch_seconds = calendar.timegm(time_struct)
        return datetime.fromtimestamp(epoch_seconds, tz=timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return None


def strip_html(html_text: str) -> str:
    """Convert HTML snippet into clean plain text."""
    if not html_text:
        return ""
    soup = BeautifulSoup(html_text, "html.parser")
    text = soup.get_text(separator=" ", strip=True)
    return " ".join(text.split())


def extract_rss_image(entry: Any) -> str | None:
    """Attempt to extract a high-resolution image URL directly from RSS entry fields."""
    media_content = entry.get("media_content") or []
    if isinstance(media_content, list) and media_content:
        candidates = []
        for item in media_content:
            url = item.get("url")
            medium = (item.get("medium") or "").lower()
            mime = (item.get("type") or "").lower()
            if url and (not medium or medium == "image" or mime.startswith("image/")):
                try:
                    width = int(item.get("width") or 0)
                except (TypeError, ValueError):
                    width = 0
                candidates.append((width, url))
        if candidates:
            candidates.sort(key=lambda x: x[0], reverse=True)
            return candidates[0][1]

    media_thumbnails = entry.get("media_thumbnail") or []
    if isinstance(media_thumbnails, list) and media_thumbnails:
        url = media_thumbnails[0].get("url")
        if url:
            return url

    enclosures = entry.get("enclosures") or []
    if isinstance(enclosures, list):
        for enc in enclosures:
            href = enc.get("href") or enc.get("url")
            mime = (enc.get("type") or "").lower()
            if href and mime.startswith("image/"):
                return href

    return None


def scrape_og_image_for_url(article_url: str, timeout: int = 6) -> str | None:
    """Scrape og:image or twitter:image meta tag on demand for a single selected article."""
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
    }
    try:
        resp = requests.get(article_url, headers=headers, timeout=timeout, allow_redirects=True)
        resp.raise_for_status()
        content_type = (resp.headers.get("Content-Type") or "").lower()
        if "text/html" not in content_type and "application/xhtml" not in content_type:
            return None

        soup = BeautifulSoup(resp.text[:150000], "html.parser")
        for attr_name, attr_val in (
            ("property", "og:image"),
            ("property", "og:image:secure_url"),
            ("name", "twitter:image"),
            ("name", "twitter:image:src"),
        ):
            tag = soup.find("meta", attrs={attr_name: attr_val})
            if tag and tag.get("content"):
                return urljoin(resp.url, tag["content"].strip())
    except requests.RequestException as exc:
        logger.debug("og:image scrape failed for %s: %s", article_url, exc)
    except Exception as exc:
        logger.debug("Unexpected error scraping og:image for %s: %s", article_url, exc)
    return None


def extract_entry_body(entry: Any) -> str:
    """Extract the best available plain-text body/summary from an RSS entry."""
    parts: list[str] = []
    if entry.get("content"):
        for block in entry["content"]:
            val = block.get("value")
            if val:
                parts.append(strip_html(val))
    if not parts and entry.get("summary"):
        parts.append(strip_html(entry["summary"]))
    if not parts and entry.get("description"):
        parts.append(strip_html(entry["description"]))
    combined = "\n".join(p for p in parts if p).strip()
    return combined[:4000]


def _download_feed_bytes(feed_url: str, headers: dict[str, str], wall_timeout: float = 10.0) -> bytes:
    """Stream-download an RSS feed with strict connect/read/wall-clock and byte-size caps."""
    start = time.monotonic()
    chunks: list[bytes] = []
    total_bytes = 0

    with requests.get(feed_url, headers=headers, timeout=(4, 6), stream=True) as resp:
        resp.raise_for_status()
        for chunk in resp.iter_content(chunk_size=32768):
            if chunk:
                chunks.append(chunk)
                total_bytes += len(chunk)
            if total_bytes >= MAX_FEED_BYTES or (time.monotonic() - start) > wall_timeout:
                break

    return b"".join(chunks)


def _fetch_single_feed(
    feed_cfg: dict[str, str],
    cutoff_utc: datetime,
) -> list[dict[str, Any]]:
    source_name = feed_cfg["name"]
    feed_url = feed_cfg["url"]
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
    }

    try:
        raw_bytes = _download_feed_bytes(feed_url, headers, wall_timeout=10.0)
        parsed_feed = feedparser.parse(raw_bytes)
    except requests.RequestException as exc:
        logger.warning("Failed to fetch feed %s: %s", source_name, exc)
        return []
    except Exception as exc:
        logger.warning("Failed to parse feed %s: %s", source_name, exc)
        return []

    results: list[dict[str, Any]] = []
    for entry in parsed_feed.entries:
        raw_link = (entry.get("link") or "").strip()
        title_en = strip_html(entry.get("title") or "").strip()
        if not raw_link or not title_en:
            continue

        published_dt = parse_entry_published_utc(entry)
        if published_dt is None or published_dt < cutoff_utc:
            continue

        normalized = normalize_url(raw_link)
        url_digest = hash_url(normalized)

        results.append(
            {
                "url_hash": url_digest,
                "source_url": normalized,
                "source_name": source_name,
                "title_en": title_en,
                "excerpt_en": extract_entry_body(entry),
                "image_url": extract_rss_image(entry),
                "published_at_utc": published_dt.isoformat(),
            }
        )

    logger.info("Fetched %s: %d fresh articles", source_name, len(results))
    return results


def fetch_recent_articles(
    feeds_path: str | Path,
    max_age_hours: int = 12,
    global_timeout: int = 25,
    max_workers: int = 12,
) -> list[dict[str, Any]]:
    """
    Concurrently fetch all configured RSS feeds with a hard global deadline
    so slow/tarpit feeds never block the pipeline.
    """
    feeds_file = Path(feeds_path)
    with feeds_file.open("r", encoding="utf-8") as f:
        feeds: list[dict[str, str]] = json.load(f)

    cutoff_utc = datetime.now(timezone.utc) - timedelta(hours=max_age_hours)
    articles_by_hash: dict[str, dict[str, Any]] = {}

    logger.info("Fetching %d RSS feeds concurrently (max %ds)...", len(feeds), global_timeout)
    executor = ThreadPoolExecutor(max_workers=max_workers)
    future_to_name = {
        executor.submit(_fetch_single_feed, feed_cfg, cutoff_utc): feed_cfg["name"]
        for feed_cfg in feeds
    }

    try:
        for future in as_completed(future_to_name, timeout=global_timeout):
            name = future_to_name[future]
            try:
                for item in future.result():
                    articles_by_hash.setdefault(item["url_hash"], item)
            except Exception as exc:
                logger.warning("Feed worker error (%s): %s", name, exc)
    except FuturesTimeoutError:
        unfinished = [name for fut, name in future_to_name.items() if not fut.done()]
        logger.warning(
            "Global %ds RSS timeout reached; skipping %d slow feed(s): %s",
            global_timeout,
            len(unfinished),
            ", ".join(unfinished[:10]),
        )
    finally:
        executor.shutdown(wait=False, cancel_futures=True)

    articles = sorted(
        articles_by_hash.values(),
        key=lambda item: item["published_at_utc"],
        reverse=True,
    )
    logger.info("Total unique fresh articles collected: %d", len(articles))
    return articles