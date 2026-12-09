-- Update News Myanmar — D1 Migration v4
-- 1. Wipes all existing articles as requested
-- 2. Rebuilds articles table with view_count & no audio_url dependency
-- 3. Adds settings table (auto_approve toggle) and news_facts table (30-min live facts)

DROP TABLE IF EXISTS articles;
DROP TABLE IF EXISTS news_facts;

CREATE TABLE articles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT UNIQUE NOT NULL,
  url_hash TEXT UNIQUE NOT NULL,
  source_url TEXT NOT NULL,
  source_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  title_en TEXT NOT NULL,
  title_mm TEXT NOT NULL,
  summary_mm TEXT NOT NULL,
  content_mm TEXT NOT NULL,
  image_url TEXT,
  view_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  telegram_message_id INTEGER,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_articles_status_published ON articles (status, published_at DESC);
CREATE INDEX idx_articles_category_status ON articles (category, status, published_at DESC);
CREATE INDEX idx_articles_public_id ON articles (public_id);
CREATE INDEX idx_articles_views ON articles (status, view_count DESC);
CREATE INDEX idx_articles_created_at ON articles (created_at DESC);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('auto_approve', 'false');

CREATE TABLE news_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fact_mm TEXT NOT NULL,
  fact_en TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX idx_news_facts_created ON news_facts (created_at DESC);
