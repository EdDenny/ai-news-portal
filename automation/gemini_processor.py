"""
Gemini Multi-Key Rotation Engine (v5):
- Strict Pyidaungsu/Unicode Burmese Orthography & Self-Proofread Prompt
- Concise, punchy, easy-to-read Burmese headlines (no overly long run-on titles)
- Ultra-clear, 1-sentence 30-Minute Live News Facts (Burmese + English)
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
import unicodedata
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

SYSTEM_INSTRUCTION = """You are a senior Burmese Chief Editor writing original, publication-grade Burmese news reports for "Update News Myanmar".
Your Burmese must be 100% indistinguishable from an experienced human Burmese journalist and strictly adhere to official Myanmar Orthography (မြန်မာစာလုံးပေါင်းသတ်ပုံကျမ်း).

CRITICAL MYANMAR SPELLING & UNICODE RULES (ZERO TOLERANCE):
1. SCRIPT PURITY: Output ONLY standard Myanmar Unicode (U+1000–U+109F), standard English letters/digits for international acronyms/names (e.g. UN, EU, AI, NASA, GDP, AfD), and standard punctuation. NEVER mix Telugu, Tamil, Devanagari, Thai, Lao, Khmer, or garbled combining characters into Burmese words!
2. EXACT SPELLING & TRANSLITERATION:
   - Standard Burmese spellings:
     Iran = အီရန် (NEVER အဂ်ရာန်), Iraq = အီရတ်, Israel = အစ္စရေး, Ukraine = ယူကရိန်း, Russia = ရုရှား,
     United States = အမေရိကန်ပြည်ထောင်စု / အမေရိကန်, China = တရုတ်, Europe = ဥရောပ,
     Germany = ဂျာမနီ, France = ပြင်သစ်, Britain/UK = ဗြိတိန်, Japan = ဂျပန်, South Korea = တောင်ကိုရီးယား,
     Thailand = ထိုင်း, India = အိန္ဒိယ, Myanmar = မြန်မာ, ASEAN = အာဆီယံ, UN = ကုလသမဂ္ဂ.
   - For unfamiliar foreign names, write clean Burmese phonetics (or include official English in parentheses once) and NEVER use broken stacked consonants.
3. SELF-PROOFREAD BEFORE OUTPUT: Silently proofread `title_mm`, `summary_mm`, and `content_mm` word by word before returning JSON.

EDITORIAL RULES:
1. Relevance (`is_relevant`): `true` for genuinely newsworthy Myanmar/International/Politics/Business/Tech/Science/Health/General news; `false` for minor foreign local crime/traffic, sports box scores, gossip, or promos.
2. Deduplication (`is_duplicate_topic`): Return `true` if `recent_titles` from the last 24 hours already covered the exact same news event.
3. Category (`category`): Strictly ONE of "Myanmar", "World", "Politics", "Business", "Tech", "Science", "Health", "General".
4. Zero Source Attribution & Zero AI Tone: NEVER mention news agency/outlet names or URLs; never mention "AI".
5. Crisp Headlines & Deep Reporting:
   - `title_mm`: Crisp, punchy, easy-to-read Burmese newspaper headline (ideally 8–14 words so it reads cleanly on mobile without run-on clutter; no outer quotes).
   - `summary_mm`: 2 crisp, clear Burmese sentences summarizing the lead story.
   - `content_mm`: Thorough **5 to 7 well-developed paragraphs** separated by double newlines (`\\n\\n`), strictly grounded in the provided texts.
"""

FACTS_SYSTEM_INSTRUCTION = """You are a senior Burmese & English newsroom editor for "Update News Myanmar".
Given the latest breaking news stories from the past 30 minutes, write 4 ultra-clear, crisp, easy-to-read "Quick News Facts" (သတင်းဗဟုသုတတို) directly tied to these latest stories.

STRICT READABILITY RULES:
- Each `fact_mm` MUST be **1 short, crystal-clear Burmese sentence** (about 15–28 Burmese words max) that a reader can understand in 3 seconds on a phone screen.
- Use simple, natural, spotless Myanmar Unicode spelling (ZERO foreign/Indic/Telugu/Thai characters, ZERO jargon clutter, ZERO outlet names, ZERO "AI" mentions).
- Each `fact_en` MUST be the matching crisp 1-sentence English version (under 24 words).
- Assign each fact one category from: "Myanmar", "World", "Politics", "Business", "Tech", "Science", "Health", "General".
- Return strict JSON.
"""

RESPONSE_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "is_relevant": types.Schema(type=types.Type.BOOLEAN),
        "is_duplicate_topic": types.Schema(type=types.Type.BOOLEAN),
        "category": types.Schema(type=types.Type.STRING, enum=VALID_CATEGORIES),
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

FACTS_RESPONSE_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "facts": types.Schema(
            type=types.Type.ARRAY,
            items=types.Schema(
                type=types.Type.OBJECT,
                properties={
                    "fact_mm": types.Schema(type=types.Type.STRING),
                    "fact_en": types.Schema(type=types.Type.STRING),
                    "category": types.Schema(type=types.Type.STRING, enum=VALID_CATEGORIES),
                },
                required=["fact_mm", "fact_en", "category"],
            ),
        )
    },
    required=["facts"],
)

COMMON_BURMESE_FIXES = {
    "အဂ်ရာန်": "အီရန်",
    "အီဂ်ရာန်": "အီရန်",
    "အဂ်ရတ်": "အီရတ်",
    "အစ္စရေလ်": "အစ္စရေး",
}

FOREIGN_SCRIPT_RE = re.compile(
    r"[\u0900-\u0DFF\u0E00-\u0FFF\u1780-\u17FF\u200B\u200C\u200D\uFEFF]"
)


def sanitize_burmese_text(text: str) -> str:
    if not text:
        return ""
    cleaned = unicodedata.normalize("NFC", str(text)).strip()
    cleaned = FOREIGN_SCRIPT_RE.sub("", cleaned)
    cleaned = re.sub(r"\u1039{2,}", "\u1039", cleaned)
    cleaned = re.sub(r"https?://\S+", "", cleaned)
    for bad, good in COMMON_BURMESE_FIXES.items():
        cleaned = cleaned.replace(bad, good)

    paragraphs = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n{2,}", cleaned)]
    paragraphs = [p for p in paragraphs if p]
    return "\n\n".join(paragraphs)


def _is_rotatable_error(exc: Exception) -> bool:
    status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if status_code in (429, 503, 401, 403):
        return True
    msg = str(exc).lower()
    rotatable_markers = (
        "429", "503", "401", "403",
        "resource_exhausted", "resource exhausted",
        "rate limit", "quota", "unavailable",
        "overloaded", "unauthenticated",
    )
    return any(marker in msg for marker in rotatable_markers)


class GeminiNewsProcessor:
    def __init__(self, api_keys: list[str] | None = None) -> None:
        if api_keys is None:
            raw = os.getenv("GEMINI_API_KEYS", "")
            api_keys = [k.strip() for k in raw.split(",") if k.strip()]

        if not api_keys:
            raise ValueError("GEMINI_API_KEYS environment variable must contain at least one API key.")

        self.api_keys = api_keys
        self.current_index = 0
        logger.info("Initialized GeminiNewsProcessor (%s) with %d API key(s).", MODEL_NAME, len(self.api_keys))

    def _call_json(self, system_instruction: str, user_prompt: str, schema: types.Schema, temperature: float = 0.25) -> dict[str, Any] | None:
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
                        system_instruction=system_instruction,
                        temperature=temperature,
                        response_mime_type="application/json",
                        response_schema=schema,
                    ),
                )
                self.current_index = (key_idx + 1) % total_keys
                raw_text = (response.text or "").strip()
                if not raw_text:
                    raise ValueError("Empty response text returned by Gemini.")
                return json.loads(raw_text)
            except (genai_errors.APIError, Exception) as exc:
                last_error = exc
                if _is_rotatable_error(exc):
                    logger.warning(
                        "Gemini key #%d/%d failed (%s). Rotating (attempt %d/%d).",
                        key_idx + 1, total_keys, type(exc).__name__, attempt + 1, total_keys,
                    )
                    self.current_index = (key_idx + 1) % total_keys
                    time.sleep(1.5)
                    continue
                logger.error("Non-rotatable Gemini error on key #%d/%d: %s", key_idx + 1, total_keys, exc)
                return None

        logger.error("All %d Gemini API keys exhausted. Last error: %s", total_keys, last_error)
        return None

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
                blocks.append(f"[Related Report {idx}]\nHeadline: {rel['title_en']}\nDetails: {rel_body}")
            related_section = "\n\nADDITIONAL RELATED COVERAGE OF THE SAME EVENT:\n" + "\n\n".join(blocks)

        return (
            f"PRIMARY HEADLINE: {article['title_en']}\n"
            f"PUBLISHED UTC: {article.get('published_at_utc', '')}\n"
            f"PRIMARY ARTICLE FULL TEXT:\n{primary_text}"
            f"{related_section}\n\n"
            f"RECENT TITLES ALREADY COVERED (LAST 24 HOURS):\n{recent_block}\n\n"
            "Write a crisp, concise Burmese headline and a thorough 5-7 paragraph Burmese news report with 100% spotless Myanmar Unicode spelling, zero foreign script characters, zero outlet names, and return strict JSON."
        )

    def process_article(
        self,
        article: dict[str, Any],
        recent_titles: list[str],
        full_body_en: str = "",
        related_articles: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any] | None:
        user_prompt = self._build_user_prompt(
            article, recent_titles, full_body_en=full_body_en, related_articles=related_articles
        )
        parsed = self._call_json(SYSTEM_INSTRUCTION, user_prompt, RESPONSE_SCHEMA, temperature=0.25)
        if not parsed:
            return None

        category = str(parsed.get("category", "General")).strip()
        if category not in VALID_CATEGORIES:
            category = "General"

        return {
            "is_relevant": bool(parsed.get("is_relevant", False)),
            "is_duplicate_topic": bool(parsed.get("is_duplicate_topic", False)),
            "category": category,
            "title_mm": sanitize_burmese_text(parsed.get("title_mm", "")).replace("\n\n", " "),
            "summary_mm": sanitize_burmese_text(parsed.get("summary_mm", "")).replace("\n\n", " "),
            "content_mm": sanitize_burmese_text(parsed.get("content_mm", "")),
        }

    def generate_news_facts(self, latest_stories: list[dict[str, str]]) -> list[dict[str, str]]:
        if not latest_stories:
            return []

        lines = []
        for idx, item in enumerate(latest_stories[:10], start=1):
            cat = item.get("category", "World")
            title = item.get("title", "")
            summary = item.get("summary", "")[:300]
            lines.append(f"{idx}. [{cat}] {title}\n   {summary}")

        prompt = (
            "LATEST BREAKING NEWS STORIES (UPDATED EVERY 30 MINUTES):\n\n"
            + "\n\n".join(lines)
            + "\n\nGenerate 4 ultra-clear, crisp 1-sentence news-related facts (spotless `fact_mm` and crisp `fact_en`) directly tied to these stories."
        )

        parsed = self._call_json(FACTS_SYSTEM_INSTRUCTION, prompt, FACTS_RESPONSE_SCHEMA, temperature=0.3)
        if not parsed or not isinstance(parsed.get("facts"), list):
            return []

        cleaned_facts: list[dict[str, str]] = []
        for f in parsed["facts"][:5]:
            fact_mm = sanitize_burmese_text(f.get("fact_mm", "")).replace("\n\n", " ")
            fact_en = " ".join(str(f.get("fact_en", "")).split()).strip()
            cat = str(f.get("category", "General")).strip()
            if cat not in VALID_CATEGORIES:
                cat = "General"
            if len(fact_mm) >= 12 and len(fact_en) >= 12:
                cleaned_facts.append({"fact_mm": fact_mm, "fact_en": fact_en, "category": cat})

        return cleaned_facts
