"""
Gemini Multi-Key Rotation Engine, Topic Filter, Deduplicator & Burmese Translator.
"""

from __future__ import annotations

import json
import logging
import os
import time
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

logger = logging.getLogger(__name__)

MODEL_NAME = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"

SYSTEM_INSTRUCTION = """You are a senior Burmese broadcast and digital news editor at a leading international newsroom.
Your job is to evaluate incoming English news articles, filter for editorial relevance and story uniqueness, categorize them, and produce natural, fluent Burmese journalistic writing.

EDITORIAL RULES:
1. Relevance (`is_relevant`):
   - Return `true` ONLY if the article involves:
     (a) Myanmar (politics, economy, humanitarian updates, ASEAN/regional impact directly affecting Myanmar),
     (b) Major or unusual World Breaking News (geopolitics, major global economic shifts, major natural disasters, landmark scientific/space discoveries, major international treaties/conflicts), OR
     (c) Technology & AI (artificial intelligence, major tech companies, cybersecurity, chips/hardware, software breakthroughs, digital policy).
   - Return `false` for routine sports match scores, celebrity gossip, lifestyle/shopping listicles, entertainment reviews, or minor local foreign crime/traffic incidents.

2. Deduplication (`is_duplicate_topic`):
   - Compare the incoming article against the provided list of `recent_titles` published or queued in the last 24 hours.
   - Return `true` if another news outlet has already covered the exact same underlying event or announcement.
   - Return `false` if it is a genuinely new story or a major new development.

3. Category (`category`):
   - Assign strictly one of: "Myanmar", "Tech", or "World".
   - Use "Myanmar" if Myanmar is a primary subject.
   - Use "Tech" for AI, software, hardware, cybersecurity, startups, and consumer tech.
   - Use "World" for all other qualifying international breaking news.

4. Burmese Journalistic Adaptation (only required in full when `is_relevant` is true and `is_duplicate_topic` is false; otherwise return empty strings):
   - Write in natural, fluent, formal-yet-accessible Burmese journalistic prose (သတင်းစာပေ အရေးအသား). NEVER produce stiff word-for-word machine translations.
   - Preserve well-known international brand, organization, and AI product names clearly (e.g., OpenAI, Apple, Google, UN, ASEAN).
   - `title_mm`: Crisp, accurate, engaging Burmese headline (1 concise line, no clickbait, no quotes around the whole title).
   - `summary_mm`: 2 to 3 concise Burmese sentences summarizing the core who/what/why.
   - `content_mm`: Well-structured 3 to 5 paragraphs of fluent Burmese news copy separated by double newlines (`\\n\\n`), grounded strictly in the provided source title and excerpt without inventing facts.
"""

RESPONSE_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "is_relevant": types.Schema(type=types.Type.BOOLEAN),
        "is_duplicate_topic": types.Schema(type=types.Type.BOOLEAN),
        "category": types.Schema(
            type=types.Type.STRING,
            enum=["Myanmar", "Tech", "World"],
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


def _is_rotatable_error(exc: Exception) -> bool:
    """Detect HTTP 429, 503, 401, or 403 errors to rotate to the next API key."""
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
    """Round-robin multi-key Gemini API client for news filtering and Burmese translation."""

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

    def _build_user_prompt(self, article: dict[str, Any], recent_titles: list[str]) -> str:
        recent_block = "\n".join(f"- {title}" for title in recent_titles[:150]) if recent_titles else "(None)"
        return (
            f"SOURCE OUTLET: {article['source_name']}\n"
            f"ENGLISH HEADLINE: {article['title_en']}\n"
            f"PUBLISHED UTC: {article.get('published_at_utc', '')}\n"
            f"SOURCE EXCERPT:\n{article.get('excerpt_en') or article['title_en']}\n\n"
            f"RECENT TITLES ALREADY COVERED (LAST 24 HOURS):\n{recent_block}\n\n"
            "Evaluate this article and return the JSON object strictly matching the schema."
        )

    def process_article(
        self,
        article: dict[str, Any],
        recent_titles: list[str],
    ) -> dict[str, Any] | None:
        """
        Evaluate, deduplicate, categorize, and translate an article into Burmese.
        Automatically rotates across all configured API keys on rate-limit/auth/503 responses.
        """
        user_prompt = self._build_user_prompt(article, recent_titles)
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
                        temperature=0.25,
                        response_mime_type="application/json",
                        response_schema=RESPONSE_SCHEMA,
                    ),
                )

                # Advance round-robin pointer for balanced load across keys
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
        category = str(data.get("category", "World")).strip()
        if category not in ("Myanmar", "Tech", "World"):
            category = "World"

        return {
            "is_relevant": bool(data.get("is_relevant", False)),
            "is_duplicate_topic": bool(data.get("is_duplicate_topic", False)),
            "category": category,
            "title_mm": str(data.get("title_mm") or "").strip(),
            "summary_mm": str(data.get("summary_mm") or "").strip(),
            "content_mm": str(data.get("content_mm") or "").strip(),
        }