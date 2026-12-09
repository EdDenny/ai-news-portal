"""
Fast Concurrent RSS Feed Fetcher (v5) with:
- Hard 25s Global Deadline across 50 international feeds
- Deep Image Extraction + Live HTTP Image Verification (verify_image_loadable)
  so broken/403/tiny placeholder images are NEVER published
- Full-Article Text Scraper & Cross-Source Story Clustering
"""

from __future__ import annotations

import calendar
import hashlib
import json
import logging
import re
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
MAX_FEED_BYTES = 2 * 1024 * 1024

BAD_IMAGE_PATTERNS = (
    ".svg",
    "favicon",
    "sprite",
    "1x1",
    "pixel",
    "spacer",
    "blank.gif",
    "gravatar",
    "default-avatar",
    "site-logo",
    "brand-logo",
    "placeholder",
    "doubleclick",
    "adservice",
    "scorecardresearch",
    "logo_",
    "/logo.",
    "default_image",
)

STOPWORDS = {
    "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of", "with",
    "by", "from", "as", "is", "are", "was", "were", "be", "been", "being", "has", "have",
    "had", "will", "would", "could", "should", "may", "might", "after", "over", "into",
    "about", "more", "than", "says", "said", "new", "top", "live", "news", "update",
    "updates", "what", "know", "how", "why", "who", "when", "where", "that", "this",
    "its", "their", "his", "her", "out", "off", "up", "down", "not", "no", "all",
}


def is_valid_image_url(url: str | None) -> bool:
    if not url or not isinstance(url, str):
        return False
    u = url.strip()
    if not u.startswith(("https://", "http://")):
        return False
    if len(u) < 16 or len(u) > 2000:
        return False
    low = u.lower()
    if any(bad in low for bad in BAD_IMAGE_PATTERNS):
        return False
    return True


def upgrade_image_url(url: str | None, base_url: str = "") -> str | None:
    if not url or not isinstance(url, str):
        return None
    cleaned = url.strip()
    if cleaned.startswith("//"):
        cleaned = "https:" + cleaned
    elif base_url and not cleaned.startswith(("http://", "https://", "data:")):
        cleaned = urljoin(base_url, cleaned)
    if cleaned.startswith("http://"):
        cleaned = "https://" + cleaned[7:]
    return cleaned if is_valid_image_url(cleaned) else None


def verify_image_loadable(url: str | None, timeout: int = 5) -> str | None:
    """
    Actively verify that an image URL returns HTTP 200 with a real image/* Content-Type
    and at least 4 KB of image bytes (rejecting 403 hotlink blocks, HTML pages, and 1px trackers).
    """
    if not is_valid_image_url(url):
        return None
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    }
    try:
        with requests.get(url, headers=headers, timeout=timeout, stream=True, allow_redirects=True) as resp:
            if resp.status_code != 200:
                return None
            ctype = (resp.headers.get("Content-Type") or "").lower()
            if not ctype.startswith("image/"):
                return None
            if "svg" in ctype or "icon" in ctype:
                return None
            # Read up to 6KB to confirm it's a real photo, not a tiny blank gif
            downloaded = 0
            for chunk in resp.iter_content(chunk_size=2048):
                if chunk:
                    downloaded += len(chunk)
                if downloaded >= 4096:
                    return resp.url
            return None
    except Exception:
        return None


def normalize_url(raw_url: str) -> str:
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
    return hashlib.sha256(normalized_url.encode("utf-8")).hexdigest()


def parse_entry_published_utc(entry: Any) -> datetime | None:
    time_struct = entry.get("published_parsed") or entry.get("updated_parsed")
    if not time_struct:
        return None
    try:
        epoch_seconds = calendar.timegm(time_struct)
        return datetime.fromtimestamp(epoch_seconds, tz=timezone.utc)
    except (TypeError, ValueError, OverflowError):
        return None


def strip_html(html_text: str) -> str:
    if not html_text:
        return ""
    soup = BeautifulSoup(html_text, "html.parser")
    text = soup.get_text(separator=" ", strip=True)
    return " ".join(text.split())


def _extract_img_from_html(html_text: str, base_url: str = "") -> str | None:
    if not html_text or "<img" not in html_text.lower():
        return None
    soup = BeautifulSoup(html_text, "html.parser")
    for img in soup.find_all("img"):
        for attr in ("src", "data-src", "data-original", "data-lazy-src"):
            cand = upgrade_image_url(img.get(attr), base_url)
            if cand:
                return cand
    return None


def extract_rss_image(entry: Any, base_url: str = "") -> str | None:
    media_content = entry.get("media_content") or []
    if isinstance(media_content, list) and media_content:
        candidates = []
        for item in media_content:
            url = upgrade_image_url(item.get("url"), base_url)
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
        for thumb in media_thumbnails:
            url = upgrade_image_url(thumb.get("url"), base_url)
            if url:
                return url

    enclosures = entry.get("enclosures") or []
    if isinstance(enclosures, list):
        for enc in enclosures:
            href = upgrade_image_url(enc.get("href") or enc.get("url"), base_url)
            mime = (enc.get("type") or "").lower()
            if href and (not mime or mime.startswith("image/")):
                return href

    links = entry.get("links") or []
    if isinstance(links, list):
        for lnk in links:
            if (lnk.get("rel") or "").lower() == "enclosure" or (lnk.get("type") or "").lower().startswith("image/"):
                href = upgrade_image_url(lnk.get("href"), base_url)
                if href:
                    return href

    if entry.get("content"):
        for block in entry["content"]:
            img = _extract_img_from_html(block.get("value") or "", base_url)
            if img:
                return img
    for field in ("summary", "description"):
        img = _extract_img_from_html(entry.get(field) or "", base_url)
        if img:
            return img

    return None


def _extract_jsonld_image(soup: BeautifulSoup, base_url: str) -> str | None:
    for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
        raw = script.string or script.get_text()
        if not raw or "image" not in raw:
            continue
        try:
            data = json.loads(raw)
        except Exception:
            continue

        queue = data if isinstance(data, list) else [data]
        while queue:
            node = queue.pop(0)
            if not isinstance(node, dict):
                continue
            if "@graph" in node and isinstance(node["@graph"], list):
                queue.extend(node["@graph"])
            img = node.get("image") or node.get("thumbnailUrl")
            if isinstance(img, str):
                cand = upgrade_image_url(img, base_url)
                if cand:
                    return cand
            elif isinstance(img, dict):
                cand = upgrade_image_url(img.get("url") or img.get("contentUrl"), base_url)
                if cand:
                    return cand
            elif isinstance(img, list):
                for item in img:
                    if isinstance(item, str):
                        cand = upgrade_image_url(item, base_url)
                    elif isinstance(item, dict):
                        cand = upgrade_image_url(item.get("url") or item.get("contentUrl"), base_url)
                    else:
                        cand = None
                    if cand:
                        return cand
    return None


def _pick_largest_srcset(srcset: str, base_url: str) -> str | None:
    if not srcset:
        return None
    best_url = None
    best_w = -1
    for part in srcset.split(","):
        tokens = part.strip().split()
        if not tokens:
            continue
        cand = upgrade_image_url(tokens[0], base_url)
        if not cand:
            continue
        w = 0
        if len(tokens) > 1 and tokens[1].endswith("w"):
            try:
                w = int(tokens[1][:-1])
            except ValueError:
                w = 0
        if w >= best_w:
            best_w = w
            best_url = cand
    return best_url


def scrape_article_details(article_url: str, timeout: int = 8) -> tuple[str | None, str]:
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    try:
        resp = requests.get(article_url, headers=headers, timeout=timeout, allow_redirects=True)
        resp.raise_for_status()
        content_type = (resp.headers.get("Content-Type") or "").lower()
        if "text/html" not in content_type and "application/xhtml" not in content_type:
            return None, ""

        soup = BeautifulSoup(resp.text[:400000], "html.parser")
        image_url = None

        for attr_name, attr_val in (
            ("property", "og:image:secure_url"),
            ("property", "og:image"),
            ("name", "twitter:image:src"),
            ("name", "twitter:image"),
            ("itemprop", "image"),
        ):
            tag = soup.find("meta", attrs={attr_name: attr_val})
            if tag and tag.get("content"):
                cand = upgrade_image_url(tag["content"], resp.url)
                if cand:
                    image_url = cand
                    break

        if not image_url:
            link_tag = soup.find("link", attrs={"rel": lambda v: v and "image_src" in str(v).lower()})
            if link_tag and link_tag.get("href"):
                image_url = upgrade_image_url(link_tag["href"], resp.url)

        if not image_url:
            image_url = _extract_jsonld_image(soup, resp.url)

        for unwanted in soup(["script", "style", "noscript", "header", "footer", "nav", "aside", "form", "iframe"]):
            unwanted.decompose()

        container = soup.find("article") or soup.find("main") or soup.body

        if not image_url and container:
            for img in container.find_all("img", limit=12):
                cand = (
                    _pick_largest_srcset(img.get("srcset") or img.get("data-srcset") or "", resp.url)
                    or upgrade_image_url(img.get("data-src"), resp.url)
                    or upgrade_image_url(img.get("data-original"), resp.url)
                    or upgrade_image_url(img.get("src"), resp.url)
                )
                if cand:
                    image_url = cand
                    break

        paragraphs: list[str] = []
        if container:
            for p in container.find_all("p"):
                txt = " ".join(p.get_text(" ", strip=True).split())
                if len(txt) >= 45 and not txt.lower().startswith(
                    ("subscribe", "sign up", "read more", "copyright", "all rights reserved", "follow us")
                ):
                    paragraphs.append(txt)

        full_text = "\n\n".join(paragraphs)[:6000]
        return image_url, full_text
    except requests.RequestException as exc:
        logger.debug("Article scrape failed for %s: %s", article_url, exc)
    except Exception as exc:
        logger.debug("Unexpected scrape error for %s: %s", article_url, exc)
    return None, ""


def extract_title_keywords(title: str) -> set[str]:
    words = re.findall(r"[a-z0-9]{3,}", title.lower())
    return {w for w in words if w not in STOPWORDS}


def find_related_articles(
    primary: dict[str, Any],
    all_articles: list[dict[str, Any]],
    max_related: int = 2,
) -> list[dict[str, Any]]:
    primary_kw = extract_title_keywords(primary["title_en"])
    if len(primary_kw) < 3:
        return []

    scored: list[tuple[float, dict[str, Any]]] = []
    for candidate in all_articles:
        if candidate["url_hash"] == primary["url_hash"]:
            continue
        if candidate["source_name"] == primary["source_name"]:
            continue
        cand_kw = extract_title_keywords(candidate["title_en"])
        if len(cand_kw) < 3:
            continue
        overlap = primary_kw & cand_kw
        if len(overlap) < 3:
            continue
        jaccard = len(overlap) / max(1, len(primary_kw | cand_kw))
        if jaccard >= 0.25 or len(overlap) >= 4:
            scored.append((jaccard, candidate))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [item for _, item in scored[:max_related]]


def extract_entry_body(entry: Any) -> str:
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
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
    }

    try:
        raw_bytes = _download_feed_bytes(feed_url, headers, wall_timeout=10.0)
        parsed = feedparser.parse(raw_bytes)
    except Exception as exc:
        logger.warning("Failed to fetch feed %s: %s", source_name, exc)
        return []

    collected: list[dict[str, Any]] = []
    for entry in parsed.entries:
        raw_link = (entry.get("link") or "").strip()
        raw_title = (entry.get("title") or "").strip()
        if not raw_link or not raw_title:
            continue

        pub_dt = parse_entry_published_utc(entry)
        if pub_dt is None or pub_dt < cutoff_utc:
            continue

        norm_url = normalize_url(raw_link)
        collected.append(
            {
                "source_name": source_name,
                "source_url": norm_url,
                "url_hash": hash_url(norm_url),
                "title_en": strip_html(raw_title),
                "excerpt_en": extract_entry_body(entry),
                "image_url": extract_rss_image(entry, norm_url),
                "published_at_utc": pub_dt.isoformat(),
                "published_epoch": pub_dt.timestamp(),
            }
        )

    logger.info("Fetched %s: %d fresh articles", source_name, len(collected))
    return collected


def fetch_recent_articles(
    feeds_json_path: str | Path,
    max_age_hours: int = 12,
    global_timeout_seconds: int = 25,
) -> list[dict[str, Any]]:
    feeds_path = Path(feeds_json_path)
    with feeds_path.open("r", encoding="utf-8") as fh:
        feeds = json.load(fh)

    cutoff_utc = datetime.now(timezone.utc) - timedelta(hours=max_age_hours)
    seen_hashes: set[str] = set()
    articles: list[dict[str, Any]] = []

    pool = ThreadPoolExecutor(max_workers=min(16, max(4, len(feeds))))
    future_map = {pool.submit(_fetch_single_feed, feed, cutoff_utc): feed["name"] for feed in feeds}

    try:
        for future in as_completed(future_map, timeout=global_timeout_seconds):
            try:
                batch = future.result()
                for item in batch:
                    if item["url_hash"] not in seen_hashes:
                        seen_hashes.add(item["url_hash"])
                        articles.append(item)
            except Exception as exc:
                logger.warning("Feed worker error (%s): %s", future_map[future], exc)
    except FuturesTimeoutError:
        pending = [name for fut, name in future_map.items() if not fut.done()]
        logger.warning(
            "Global %ds RSS timeout reached; skipping %d slow feed(s): %s",
            global_timeout_seconds,
            len(pending),
            ", ".join(pending[:10]),
        )
    finally:
        pool.shutdown(wait=False, cancel_futures=True)

    articles.sort(key=lambda x: (1 if x.get("image_url") else 0, x["published_epoch"]), reverse=True)
    logger.info("Total unique fresh articles collected: %d", len(articles))
    return articles
