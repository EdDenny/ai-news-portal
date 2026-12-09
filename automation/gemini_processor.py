"""
Gemini Multi-Key Rotation Engine (v8):
- Strict Pure-Burmese Unicode Whitelist (U+1000-U+104F ONLY; strips Mon/Shan/Karen/Extended-A/B & dotted-circle triggers)
- Two-Pass Burmese Orthography Proofreader for zero spelling mistakes
- SEO-rich 5-7 paragraph Burmese news reporting (background + real-world impact)
- 10 Pure Evergreen Knowledge Facts (Burmese + English, zero news recaps)
"""

from __future__ import annotations

import json
import logging
import os
import random
import re
import time
import unicodedata
from datetime import datetime, timezone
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

SYSTEM_INSTRUCTION = """You are a senior Burmese Chief Editor writing original, publication-grade, SEO-friendly Burmese news reports for "Update News Myanmar".
Your Burmese must read like an experienced human Burmese journalist and strictly follow official Myanmar Orthography (မြန်မာစာလုံးပေါင်းသတ်ပုံကျမ်း).

CRITICAL MYANMAR SPELLING & UNICODE RULES (ZERO TOLERANCE):
1. STRICT BURMESE UNICODE ONLY (U+1000–U+104F):
   - Use ONLY standard Burmese consonants (က–အ), standard Burmese vowels/medials/marks (U+102B–U+103F), Burmese digits (၀–၉), and Burmese punctuation (၊ ။ ၌ ၍ ၎ ၏).
   - NEVER use Mon, Shan, Karen, Pali/Sanskrit extension characters (U+1050–U+109F, U+A9E0–U+A9FF, U+AA60–U+AA7F), Zawgyi encodings, or Indic/Thai/Khmer characters!
   - NEVER put a virama (္ U+1039) or asat (် U+103A) in an invalid order that creates a dotted circle (◌).
2. EXACT SPELLING OF FREQUENT WORDS:
   - Central Bank = ဗဟိုဘဏ် (ဘ + ဏ + ်; NEVER ဘၑ် or ဘဏ္), President = သမ္မတ, Government = အစိုးရ, Parliament = လွှတ်တော်,
   - Iran = အီရန်, Iraq = အီရတ်, Israel = အစ္စရေး, Ukraine = ယူကရိန်း, Russia = ရုရှား,
   - United States = အမေရိကန်ပြည်ထောင်စု / အမေရိကန်, China = တရုတ်, Europe = ဥရောပ,
   - Germany = ဂျာမနီ, France = ပြင်သစ်, Britain/UK = ဗြိတိန်, Japan = ဂျပန်, South Korea = တောင်ကိုရီးယား,
   - Thailand = ထိုင်း, India = အိန္ဒိယ, Myanmar = မြန်မာ, ASEAN = အာဆီယံ, UN = ကုလသမဂ္ဂ.
   - Standard English acronyms (UN, EU, AI, NASA, GDP, WHO, Fed) are allowed naturally.

EDITORIAL & SEO RULES:
1. Relevance (`is_relevant`): `true` for genuinely newsworthy Myanmar/International/Politics/Business/Tech/Science/Health/General news; `false` for minor foreign local crime/traffic, sports box scores, gossip, or promos.
2. Deduplication (`is_duplicate_topic`): Return `true` if `recent_titles` from the last 24 hours already covered the exact same news event.
3. Category (`category`): Strictly ONE of "Myanmar", "World", "Politics", "Business", "Tech", "Science", "Health", "General".
4. Zero Source Attribution & Zero AI Tone: NEVER mention news agency/outlet names, reporter names, or URLs; never mention "AI".
5. SEO-Grade Structure:
   - `title_mm`: Crisp, clear, keyword-rich Burmese newspaper headline (8–14 words, main subject/country/person near the front, no outer quotes).
   - `summary_mm`: 2 crisp Burmese sentences (120–160 characters ideal for search snippets) summarizing the key news.
   - `content_mm`: Deep, thorough **5 to 7 well-structured paragraphs** (350–500 Burmese words) separated by double newlines (`\\n\\n`), covering: (1) what happened, (2) key details & figures, (3) background/context, and (4) why it matters / broader impact. Strictly grounded in the provided facts.
"""

PROOFREAD_SYSTEM_INSTRUCTION = """You are a strict Myanmar Orthography Proofreader (မြန်မာစာလုံးပေါင်းသတ်ပုံ စိစစ်ရေးအယ်ဒီတာ).
Your ONLY job is to proofread the provided Burmese JSON (`title_mm`, `summary_mm`, `content_mm`) and fix ANY spelling mistake, awkward phrasing, wrong stacked consonant (ပါဌ်ဆင့်), or corrupted Unicode character.

RULES:
- Output ONLY standard Burmese Unicode (U+1000–U+104F), standard ASCII letters/digits for acronyms, and normal punctuation.
- Fix broken words like ဘၑ်/ဘဏ္ -> ဘဏ်, သမတ -> သမ္မတ, အဂ်ရာန် -> အီရန်, etc.
- Keep the exact same meaning, facts, and paragraph structure (`\\n\\n` between paragraphs).
- Do NOT add outlet names or URLs. Return strict JSON.
"""

FACTS_SYSTEM_INSTRUCTION = """You are a senior Burmese & English Knowledge Editor for "Update News Myanmar".
Write **10 fascinating, verified, evergreen General Knowledge Facts (ဗဟုသုတ Fact များ)** covering diverse fields such as Science, Space, Human Body & Health, World History, Technology, Economics, Geography, and Nature.

CRITICAL RULES:
1. PURE KNOWLEDGE FACTS ONLY — DO NOT write breaking news, current events, politics, or news summaries! Every item must be a genuinely interesting, timeless educational/knowledge fact that makes readers think "Whoa, I didn't know that!"
2. QUANTITY: Return **exact 10 distinct facts** covering varied topics (never repeat the same topic twice in one batch).
3. SPOTLESS BURMESE UNICODE (U+1000–U+104F ONLY):
   - Each `fact_mm` must be 1 to 2 crisp, natural, easy-to-read Burmese sentences (about 18–35 Burmese words) with ZERO spelling errors, ZERO Mon/Shan/Karen/Extended characters, and ZERO dotted-circle sequences.
   - Each `fact_en` must be the matching crisp English version (18–32 words).
4. CATEGORY: Assign each fact one of: "Science", "Tech", "Health", "World", "Business", "General", "Myanmar", "Politics" (prefer Science, Tech, Health, World, Business, General).
5. Return strict JSON.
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

PROOFREAD_SCHEMA = types.Schema(
    type=types.Type.OBJECT,
    properties={
        "title_mm": types.Schema(type=types.Type.STRING),
        "summary_mm": types.Schema(type=types.Type.STRING),
        "content_mm": types.Schema(type=types.Type.STRING),
    },
    required=["title_mm", "summary_mm", "content_mm"],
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

KNOWLEDGE_THEME_POOLS = [
    "Deep ocean mysteries, human brain & sleep science, ancient world wonders, everyday physics, and global economics trivia",
    "Space & astronomy discoveries, human heart & biology facts, famous historical inventions, animal intelligence, and world geography",
    "Computing & internet history, Earth geology & climate science, nutrition & medical breakthroughs, architecture, and currency history",
    "Quantum & light phenomena, wildlife superpowers, ancient civilizations, psychology & memory facts, and aviation & engineering milestones",
    "Renewable energy & materials science, human senses & genetics, maritime history, mathematics in nature, and global trade facts",
]

COMMON_BURMESE_FIXES = {
    "အဂ်ရာန်": "အီရန်",
    "အီဂ်ရာန်": "အီရန်",
    "အဂ်ရတ်": "အီရတ်",
    "အစ္စရေလ်": "အစ္စရေး",
    "ဗဟိုဘၑ်": "ဗဟိုဘဏ်",
    "ဗဟိုဘဏ္": "ဗဟိုဘဏ်",
    "ဘၑ်": "ဘဏ်",
    "ဘဏ္": "ဘဏ်",
    "သမတ": "သမ္မတ",
}

# Strip Mon/Shan/Karen/Pali extensions (U+1050-U+109F), Myanmar Ext-B (U+A9E0-U+A9FF),
# Myanmar Ext-A (U+AA60-U+AA7F), Indic/Thai/Lao/Khmer, Zawgyi PUA, zero-width & replacement chars
DISALLOWED_SCRIPT_RE = re.compile(
    r"[\u0900-\u0DFF\u0E00-\u0FFF\u1050-\u109F\u1780-\u17FF\u200B\u200C\u200D\uFEFF\uFFFD\uA9E0-\uA9FF\uAA60-\uAA7F\uE000-\uF8FF]"
)


def has_corrupted_burmese(text: str) -> bool:
    if not text:
        return False
    if DISALLOWED_SCRIPT_RE.search(text):
        return True
    # Detect stray virama or invalid double asat
    if re.search(r"\u1039(?![\u1000-\u1021])|\u103A{2,}|(?<=[\s\u104A\u104B])[\u103A\u1039]", text):
        return True
    return False


def sanitize_burmese_text(text: str) -> str:
    if not text:
        return ""
    cleaned = unicodedata.normalize("NFC", str(text)).strip()
    for bad, good in COMMON_BURMESE_FIXES.items():
        cleaned = cleaned.replace(bad, good)

    # Remove all non-standard Myanmar extensions & foreign scripts
    cleaned = DISALLOWED_SCRIPT_RE.sub("", cleaned)

    # Normalize common Burmese combining mark order errors (prevent dotted circles)
    cleaned = cleaned.replace("\u1037\u103A", "\u103A\u1037")  # ့ + ် -> ့်
    cleaned = re.sub(r"\u1039{2,}", "\u1039", cleaned)
    cleaned = re.sub(r"\u103A{2,}", "\u103A", cleaned)
    cleaned = re.sub(r"\u1037{2,}", "\u1037", cleaned)
    cleaned = re.sub(r"\u1038{2,}", "\u1038", cleaned)
    # Remove stray virama not followed by a Burmese consonant
    cleaned = re.sub(r"\u1039(?![\u1000-\u1021])", "", cleaned)
    # Remove orphan asat at start of string or right after whitespace/punctuation
    cleaned = re.sub(r"(?:^|(?<=[\s\u104A\u104B,.\-\"'\(\)]))[\u103A\u1039]+", "", cleaned)
    cleaned = re.sub(r"https?://\S+", "", cleaned)

    for bad, good in COMMON_BURMESE_FIXES.items():
        cleaned = cleaned.replace(bad, good)

    paragraphs = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n{2,}", cleaned)]
    paragraphs = [p for p in paragraphs if p]
    return "\n\n".join(paragraphs)


def _is_rotatable_error(exc: Exception) -> bool:
    status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if status_code in (401, 403, 429, 500, 503):
        return True
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "429",
            "resource_exhausted",
            "quota",
            "rate limit",
            "too many requests",
            "api key not valid",
            "permission_denied",
        )
    )


class GeminiProcessor:
    def __init__(self, api_keys: list[str] | None = None) -> None:
        raw_keys = api_keys
        if raw_keys is None:
            raw_env = os.getenv("GEMINI_API_KEYS", "") or os.getenv("GEMINI_API_KEY", "")
            raw_keys = [k.strip() for k in raw_env.split(",") if k.strip()]

        if not raw_keys:
            raise ValueError("No Gemini API keys found. Set GEMINI_API_KEYS in environment.")

        self.api_keys = raw_keys
        self._current_index = 0

    def _call_json(
        self,
        system_instruction: str,
        user_prompt: str,
        schema: types.Schema,
        temperature: float = 0.25,
    ) -> dict[str, Any] | None:
        total_keys = len(self.api_keys)
        last_error: Exception | None = None

        for attempt in range(total_keys):
            key_idx = (self._current_index + attempt) % total_keys
            api_key = self.api_keys[key_idx]
            try:
                client = genai.Client(api_key=api_key)
                response = client.models.generate_content(
                    model=MODEL_NAME,
                    contents=user_prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        response_mime_type="application/json",
                        response_schema=schema,
                        temperature=temperature,
                    ),
                )
                raw_text = (response.text or "").strip()
                if not raw_text:
                    raise ValueError("Empty response from Gemini.")
                parsed = json.loads(raw_text)
                self._current_index = key_idx
                return parsed
            except (genai_errors.APIError, Exception) as exc:
                last_error = exc
                if _is_rotatable_error(exc):
                    logger.warning(
                        "Gemini key #%d/%d hit rotatable error (%s). Switching key...",
                        key_idx + 1,
                        total_keys,
                        exc,
                    )
                    time.sleep(1.5)
                    continue
                logger.error("Non-rotatable Gemini error on key #%d: %s", key_idx + 1, exc)
                raise

        raise RuntimeError(f"All {total_keys} Gemini API keys exhausted. Last error: {last_error}")

    def _build_user_prompt(
        self,
        title_en: str,
        article_text: str,
        feed_hint: str,
        recent_titles: list[str],
    ) -> str:
        recent_block = (
            "\n".join(f"- {t}" for t in recent_titles[:30])
            if recent_titles
            else "- (None yet)"
        )
        return (
            f"Candidate Headline:\n{title_en}\n\n"
            f"Suggested Topic Hint: {feed_hint}\n\n"
            f"Recent 24h Published/Pending Titles (for deduplication):\n{recent_block}\n\n"
            f"Source Material (use facts only; NEVER mention outlet names or URLs):\n"
            f"{article_text[:10000]}\n\n"
            f"Produce a thoroughly proofread, spotless pure-Burmese (U+1000–U+104F only) SEO news report as strict JSON."
        )

    def _proofread_burmese(self, title_mm: str, summary_mm: str, content_mm: str) -> tuple[str, str, str]:
        try:
            prompt = (
                "Proofread and fix ALL Burmese spelling, stacked consonants (ပါဌ်ဆင့်), and Unicode errors "
                "in this JSON. Return spotless Burmese Unicode (U+1000–U+104F only):\n\n"
                + json.dumps(
                    {
                        "title_mm": title_mm,
                        "summary_mm": summary_mm,
                        "content_mm": content_mm,
                    },
                    ensure_ascii=False,
                )
            )
            checked = self._call_json(
                PROOFREAD_SYSTEM_INSTRUCTION, prompt, PROOFREAD_SCHEMA, temperature=0.1
            )
            if checked and checked.get("title_mm") and checked.get("content_mm"):
                return (
                    sanitize_burmese_text(checked["title_mm"]),
                    sanitize_burmese_text(checked.get("summary_mm", summary_mm)),
                    sanitize_burmese_text(checked["content_mm"]),
                )
        except Exception as exc:
            logger.warning("Proofread pass skipped (using sanitized draft): %s", exc)
        return (
            sanitize_burmese_text(title_mm),
            sanitize_burmese_text(summary_mm),
            sanitize_burmese_text(content_mm),
        )

    def process_article(
        self,
        title_en: str,
        article_text: str,
        feed_hint: str = "World",
        recent_titles: list[str] | None = None,
    ) -> dict[str, Any] | None:
        prompt = self._build_user_prompt(title_en, article_text, feed_hint, recent_titles or [])
        result = self._call_json(SYSTEM_INSTRUCTION, prompt, RESPONSE_SCHEMA, temperature=0.22)
        if not result:
            return None

        if not result.get("is_relevant") or result.get("is_duplicate_topic"):
            return result

        category = str(result.get("category", "General")).strip()
        if category not in VALID_CATEGORIES:
            category = "General"

        raw_title = str(result.get("title_mm", ""))
        raw_summary = str(result.get("summary_mm", ""))
        raw_content = str(result.get("content_mm", ""))

        # Always run the dedicated Burmese Orthography Proofreader pass for zero spelling errors
        title_mm, summary_mm, content_mm = self._proofread_burmese(raw_title, raw_summary, raw_content)

        if not title_mm or not content_mm:
            return None

        return {
            "is_relevant": True,
            "is_duplicate_topic": False,
            "category": category,
            "title_mm": title_mm,
            "summary_mm": summary_mm or title_mm,
            "content_mm": content_mm,
        }

    def generate_news_facts(self, latest_stories: list[dict[str, str]] | None = None) -> list[dict[str, str]]:
        """Generate 10 pure evergreen Knowledge Facts (Burmese + English, zero news recaps)."""
        now_utc = datetime.now(timezone.utc)
        theme_idx = (now_utc.timetuple().tm_yday * 24 + now_utc.hour) % len(KNOWLEDGE_THEME_POOLS)
        theme_focus = KNOWLEDGE_THEME_POOLS[theme_idx]
        seed_code = f"{now_utc.strftime('%Y-%m-%d-%H')}-{random.randint(100, 999)}"

        prompt = (
            f"Session Seed: {seed_code}\n"
            f"Suggested Knowledge Mix: {theme_focus}\n\n"
            f"Write EXACTLY 10 fascinating, verified, evergreen General Knowledge Facts (ဗဟုသုတ Fact ၁၀ ခု).\n"
            f"IMPORTANT:\n"
            f"- NO breaking news, NO political news, NO current events summaries!\n"
            f"- Pure timeless knowledge facts (science, space, human body, history, technology, nature, geography, economics).\n"
            f"- Spotless Burmese Unicode (U+1000–U+104F only) with zero spelling errors.\n"
            f"Return strict JSON."
        )

        result = self._call_json(FACTS_SYSTEM_INSTRUCTION, prompt, FACTS_RESPONSE_SCHEMA, temperature=0.65)
        if not result or not isinstance(result.get("facts"), list):
            return []

        cleaned_facts: list[dict[str, str]] = []
        for item in result["facts"]:
            f_mm = sanitize_burmese_text(item.get("fact_mm", ""))
            f_en = re.sub(r"\s+", " ", str(item.get("fact_en", ""))).strip()
            cat = str(item.get("category", "General")).strip()
            if cat not in VALID_CATEGORIES:
                cat = "General"
            if len(f_mm) >= 12 and len(f_en) >= 12:
                cleaned_facts.append({"fact_mm": f_mm, "fact_en": f_en, "category": cat})

        return cleaned_facts[:10]
