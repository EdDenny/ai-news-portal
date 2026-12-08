-- Cloudflare D1 (SQLite) Schema v2 for Update News Myanmar
-- Supports 7-digit public_id and 8 news categories.

CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    public_id TEXT UNIQUE NOT NULL,
    url_hash TEXT UNIQUE NOT NULL,
    source_url TEXT NOT NULL,
    source_name TEXT NOT NULL,
    category TEXT NOT NULL CHECK (
        category IN ('Myanmar', 'World', 'Politics', 'Business', 'Tech', 'Science', 'Health', 'General')
    ),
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

CREATE UNIQUE INDEX IF NOT EXISTS idx_articles_public_id
    ON articles (public_id);
