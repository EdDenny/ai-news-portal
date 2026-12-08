-- Cloudflare D1 (SQLite) Schema for AI News Portal
-- Run locally:  wrangler d1 execute ai-news-portal-db --local --file=./schema.sql
-- Run remotely: wrangler d1 execute ai-news-portal-db --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url_hash TEXT UNIQUE NOT NULL,
    source_url TEXT NOT NULL,
    source_name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('Myanmar', 'Tech', 'World')),
    title_en TEXT NOT NULL,
    title_mm TEXT NOT NULL,
    summary_mm TEXT NOT NULL,
    content_mm TEXT NOT NULL,
    image_url TEXT,
    audio_url TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TEXT NOT NULL,
    published_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_articles_status_published
    ON articles (status, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_articles_category
    ON articles (category);

CREATE INDEX IF NOT EXISTS idx_articles_created_at
    ON articles (created_at DESC);
