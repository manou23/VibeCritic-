-- Moderated article comments. Only approved comments are returned by the public API.
CREATE TABLE IF NOT EXISTS article_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_slug TEXT NOT NULL,
  parent_id INTEGER REFERENCES article_comments(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_article_comments_public
  ON article_comments(article_slug, status, parent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_article_comments_parent
  ON article_comments(parent_id, status, created_at ASC);
CREATE TABLE IF NOT EXISTS article_comment_requests (
  ip_hash TEXT NOT NULL,
  requested_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_article_comment_requests_ip_time
  ON article_comment_requests(ip_hash, requested_at);
