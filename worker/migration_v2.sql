-- Safe D1 Migration v1 -> v2 (preserves existing articles, adds 7-digit public_id & 8 categories)
-- Run remotely: wrangler d1 execute ai-news-portal-db --remote --yes --file=./migration_v2.sql

CREATE TABLE IF NOT EXISTS articles_v2 (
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

INSERT OR IGNORE INTO articles_v2 (
    id, public_id, url_hash, source_url, source_name, category,
    title_en, title_mm, summary_mm, content_mm, image_url, audio_url,
    status, created_at, published_at
)
SELECT
    id,
    CAST(1000000 + ((id * 7919 + 104729) % 8999999) AS TEXT),
    url_hash,
    source_url,
    source_name,
    CASE
        WHEN category IN ('Myanmar', 'World', 'Politics', 'Business', 'Tech', 'Science', 'Health', 'General')
        THEN category
        ELSE 'World'
    END,
    title_en,
    title_mm,
    summary_mm,
    content_mm,
    image_url,
    audio_url,
    status,
    created_at,
    published_at
FROM articles;

DROP TABLE articles;
ALTER TABLE articles_v2 RENAME TO articles;

CREATE INDEX IF NOT EXISTS idx_articles_status_published
    ON articles (status, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_articles_category
    ON articles (category);

CREATE INDEX IF NOT EXISTS idx_articles_created_at
    ON articles (created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_articles_public_id
    ON articles (public_id);
