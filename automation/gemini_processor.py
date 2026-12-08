"""
Gemini Multi-Key Rotation Engine, Multi-Source Synthesizer & Human-Grade Burmese Journalist Writer.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

logger = logging.getLogger(__name__)

MODEL_NAME = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"

VALID_CATEGORIES = [
    "Myanmar",
    "World",
    "Politics",
    "Business",
    "Tech",
    "Science",
    "Health",
    "General",
]

SYSTEM_INSTRUCTION = """You are a veteran Burmese Managing Editor writing original, in-depth Burmese news articles for "Update News Myanmar".
Your writing must read 100% like a seasoned human Burmese journalist — never robotic, never translated word-for-word, and completely free of Myanmar Unicode spelling errors.

STRICT EDITORIAL RULES:
1. Relevance (`is_relevant`):
   - Return `true` for genuinely newsworthy stories across Myanmar, International/World breaking news, Politics, Business/Economy, Technology/AI, Science/Space, Health, or major General interest events.
   - Return `false` for minor local foreign crime/traffic accidents, routine sports box scores, celebrity tabloid gossip, or shopping/coupon promos.

2. Deduplication (`is_duplicate_topic`):
   - Compare against `recent_titles` from the last 24 hours. Return `true` if the exact same news event was already covered.

3. Category (`category`):
   - Assign strictly ONE of:
     "Myanmar", "World", "Politics", "Business", "Tech", "Science", "Health", "General".

4. Multi-Source Synthesis & Full-Length Reporting (when `is_relevant` is true and `is_duplicate_topic` is false):
   - Synthesize ALL facts, quotes, figures, dates, names, and background from the PRIMARY ARTICLE plus any RELATED COVERAGE provided.
   - **NEVER mention original news outlet names** (do NOT write "CNBC သတင်းအရ", "BBC ၏ ဖော်ပြချက်အရ", "Fox News", "New York Times", etc.) and **NEVER include URLs or links** in the text. Write as an independent newsroom report using neutral journalistic attribution like "နိုင်ငံတကာ သတင်းအရင်းအမြစ်များအရ" or directly quoting the named official/organization (e.g., "အမေရိကန် ဘဏ္ဍာရေးဝန်ကြီး စကော့ဘက်ဆင့်က ... ဟု ပြောကြားခဲ့သည်").
   - **NEVER sound like AI**: Avoid repetitive robotic transitions, avoid generic placeholders like "တာဝန်ရှိသူတစ်ဦး" when the person's real name is in the source, and never say "AI" or "အနှစ်ချုပ်".
   - **PERFECT MYANMAR UNICODE SPELLING (CRITICAL)**:
     - Always use standard, modern Pyidaungsu/Unicode Burmese spelling.
     - NEVER produce garbled stacked consonants or broken transliterations!
     - Use exact standard Burmese country & proper noun spellings:
       Iran = အီရန် (NEVER အဂ်ရာန်), Iraq = အီရတ်, Israel = အစ္စရေး, Ukraine = ယူကရိန်း, Russia = ရုရှား,
       United States = အမေရိကန်ပြည်ထောင်စု / အမေရိကန်, China = တရုတ်, Europe = ဥရောပ,
       Germany = ဂျာမနီ, France = ပြင်သစ်, Britain/UK = ဗြိတိန်, Japan = ဂျပန်, South Korea = တောင်ကိုရီးယား,
       Thailand = ထိုင်း, India = အိန္ဒိယ, ASEAN = အာဆီယံ, UN = ကုလသမဂ္ဂ.
     - Double-check every Burmese word for proper medial/vowel order and natural grammar.
   - **LENGTH & DEPTH**:
     - `title_mm`: Crisp, compelling, natural Burmese newspaper headline (1 line, no quotation marks around the whole headline).
     - `summary_mm`: 2 to 3 clear, engaging Burmese sentences summarizing the lead story.
     - `content_mm`: Comprehensive, thorough **5 to 7 well-developed paragraphs** separated by double newlines (`\\n\\n`), covering the core event, key quotes/statements, economic/political/social context, and implications—strictly grounded in the provided source texts without fabricating facts.
"""

RESPONSE_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "is_relevant": types.Schema(type=types.Type.BOOLEAN),
        "is_duplicate_topic": types.Schema(type=types.Type.BOOLEAN),
        "category": types.Schema(
            type=types.Type.STRING,
            enum=VALID_CATEGORIES,
        ),
        "title_mm": types.Schema(type=types.Type.STRING),
        "summary_mm": types.Schema(type=types.Type.STRING),
        "content_mm": types.Schema(type=types.Type.STRING),
    },
    required=[
        "is_relevant",
        "is_duplicate_topic",
        "category",
        "title_mm",
        "summary_mm",
        "content_mm",
    ],
)

COMMON_BURMESE_FIXES = {
    "အဂ်ရာန်": "အီရန်",
    "အီဂ်ရာန်": "အီရန်",
    "အဂ်ရတ်": "အီရတ်",
}


def clean_burmese_output(text: str) -> str:
    """Fix known garbled transliterations and normalize whitespace."""
    if not text:
        return ""
    cleaned = text.strip()
    for bad, good in COMMON_BURMESE_FIXES.items():
        cleaned = cleaned.replace(bad, good)
    # Remove any accidental URLs
    cleaned = re.sub(r"https?://\S+", "", cleaned)
    # Normalize excessive spaces while keeping paragraph breaks
    paragraphs = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n{2,}", cleaned)]
    paragraphs = [p for p in paragraphs if p]
    return "\n\n".join(paragraphs)


def _is_rotatable_error(exc: Exception) -> bool:
    status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if status_code in (429, 503, 401, 403):
        return True
    msg = str(exc).lower()
    rotatable_markers = (
        "429",
        "503",
        "401",
        "403",
        "resource_exhausted",
        "resource exhausted",
        "rate limit",
        "quota",
        "unavailable",
        "overloaded",
        "unauthenticated",
    )
    return any(marker in msg for marker in rotatable_markers)


class GeminiNewsProcessor:
    """Round-robin multi-key Gemini API client for comprehensive Burmese news synthesis."""

    def __init__(self, api_keys: list[str] | None = None) -> None:
        if api_keys is None:
            raw = os.getenv("GEMINI_API_KEYS", "")
            api_keys = [k.strip() for k in raw.split(",") if k.strip()]

        if not api_keys:
            raise ValueError("GEMINI_API_KEYS environment variable must contain at least one API key.")

        self.api_keys = api_keys
        self.current_index = 0
        logger.info(
            "Initialized GeminiNewsProcessor (%s) with %d API key(s).",
            MODEL_NAME,
            len(self.api_keys),
        )

    def _build_user_prompt(
        self,
        article: dict[str, Any],
        recent_titles: list[str],
        full_body_en: str = "",
        related_articles: list[dict[str, Any]] | None = None,
    ) -> str:
        recent_block = "\n".join(f"- {title}" for title in recent_titles[:150]) if recent_titles else "(None)"
        primary_text = full_body_en.strip() or article.get("excerpt_en") or article["title_en"]

        related_section = ""
        if related_articles:
            blocks = []
            for idx, rel in enumerate(related_articles, start=1):
                rel_body = (rel.get("full_body_en") or rel.get("excerpt_en") or "").strip()[:2500]
                blocks.append(
                    f"[Related Report {idx}]\nHeadline: {rel['title_en']}\nDetails: {rel_body}"
                )
            related_section = "\n\nADDITIONAL RELATED COVERAGE OF THE SAME EVENT (cross-check and merge details):\n" + "\n\n".join(blocks)

        return (
            f"PRIMARY HEADLINE: {article['title_en']}\n"
            f"PUBLISHED UTC: {article.get('published_at_utc', '')}\n"
            f"PRIMARY ARTICLE FULL TEXT:\n{primary_text}"
            f"{related_section}\n\n"
            f"RECENT TITLES ALREADY COVERED (LAST 24 HOURS):\n{recent_block}\n\n"
            "Evaluate this story, synthesize all factual details into a rich 5-7 paragraph Burmese news report with perfect Myanmar Unicode spelling and zero source/outlet names, and return strict JSON."
        )

    def process_article(
        self,
        article: dict[str, Any],
        recent_titles: list[str],
        full_body_en: str = "",
        related_articles: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        user_prompt = self._build_user_prompt(
            article,
            recent_titles,
            full_body_en=full_body_en,
            related_articles=related_articles,
        )
        total_keys = len(self.api_keys)
        last_error: Exception | None = None

        for attempt in range(total_keys):
            key_idx = self.current_index
            api_key = self.api_keys[key_idx]

            try:
                client = genai.Client(api_key=api_key)
                response = client.models.generate_content(
                    model=MODEL_NAME,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=SYSTEM_INSTRUCTION,
                        temperature=0.35,
                        response_mime_type="application/json",
                        response_schema=RESPONSE_SCHEMA,
                    ),
                )

                self.current_index = (key_idx + 1) % total_keys

                raw_text = (response.text or "").strip()
                if not raw_text:
                    raise ValueError("Empty response text returned by Gemini.")

                parsed = json.loads(raw_text)
                return self._validate_output(parsed)

            except (genai_errors.APIError, Exception) as exc:
                last_error = exc
                if _is_rotatable_error(exc):
                    logger.warning(
                        "Gemini key #%d/%d failed (%s). Rotating to next key (attempt %d/%d).",
                        key_idx + 1,
                        total_keys,
                        type(exc).__name__,
                        attempt + 1,
                        total_keys,
                    )
                    self.current_index = (key_idx + 1) % total_keys
                    time.sleep(1.5)
                    continue

                logger.error(
                    "Non-rotatable Gemini error on key #%d/%d: %s",
                    key_idx + 1,
                    total_keys,
                    exc,
                )
                return None

        logger.error(
            "All %d Gemini API keys exhausted or unavailable. Last error: %s",
            total_keys,
            last_error,
        )
        return None

    @staticmethod
    def _validate_output(data: dict[str, Any]) -> dict[str, Any]:
        category = str(data.get("category", "General")).strip()
        if category not in VALID_CATEGORIES:
            category = "General"

        return {
            "is_relevant": bool(data.get("is_relevant", False)),
            "is_duplicate_topic": bool(data.get("is_duplicate_topic", False)),
            "category": category,
            "title_mm": clean_burmese_output(str(data.get("title_mm") or "")).replace("\n\n", " "),
            "summary_mm": clean_burmese_output(str(data.get("summary_mm") or "")).replace("\n\n", " "),
            "content_mm": clean_burmese_output(str(data.get("content_mm") or "")),
        }
