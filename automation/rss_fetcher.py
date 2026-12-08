"""
RSS Feed Fetcher, 12-Hour UTC Freshness Filter, og:image Scraper & SHA-256 Hasher.
"""

from __future__ import annotations

import calendar
import hashlib
import json
import logging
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


def scrape_og_image(session: requests.Session, article_url: str, timeout: int = 8) -> str | None:
    """Scrape og:image or twitter:image meta tag from the target article page."""
    try:
        resp = session.get(article_url, timeout=timeout, allow_redirects=True)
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


def fetch_recent_articles(
    feeds_path: str | Path,
    max_age_hours: int = 12,
    feed_timeout: int = 15,
) -> list[dict[str, Any]]:
    """
    Fetch all configured RSS feeds and return normalized articles published within `max_age_hours`.
    """
    feeds_file = Path(feeds_path)
    with feeds_file.open("r", encoding="utf-8") as f:
        feeds: list[dict[str, str]] = json.load(f)

    now_utc = datetime.now(timezone.utc)
    cutoff_utc = now_utc - timedelta(hours=max_age_hours)

    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": USER_AGENT,
            "Accept": "application/rss+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8",
        }
    )

    articles_by_hash: dict[str, dict[str, Any]] = {}

    for feed_cfg in feeds:
        source_name = feed_cfg["name"]
        feed_url = feed_cfg["url"]
        logger.info("Fetching RSS feed: %s (%s)", source_name, feed_url)

        try:
            response = session.get(feed_url, timeout=feed_timeout)
            response.raise_for_status()
            parsed_feed = feedparser.parse(response.content)
        except requests.RequestException as exc:
            logger.warning("Failed to fetch feed %s: %s", source_name, exc)
            continue
        except Exception as exc:
            logger.warning("Failed to parse feed %s: %s", source_name, exc)
            continue

        kept_from_feed = 0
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
            if url_digest in articles_by_hash:
                continue

            image_url = extract_rss_image(entry)
            if not image_url:
                image_url = scrape_og_image(session, normalized, timeout=8)

            articles_by_hash[url_digest] = {
                "url_hash": url_digest,
                "source_url": normalized,
                "source_name": source_name,
                "title_en": title_en,
                "excerpt_en": extract_entry_body(entry),
                "image_url": image_url,
                "published_at_utc": published_dt.isoformat(),
            }
            kept_from_feed += 1

        logger.info("Kept %d fresh articles (<%dh) from %s", kept_from_feed, max_age_hours, source_name)

    articles = sorted(
        articles_by_hash.values(),
        key=lambda item: item["published_at_utc"],
        reverse=True,
    )
    logger.info("Total unique fresh articles collected: %d", len(articles))
    return articles
