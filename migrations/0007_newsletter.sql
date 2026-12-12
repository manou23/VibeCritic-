-- Double opt-in newsletter subscriptions and abuse-control counters.
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL CHECK (status IN ('pending','active','unsubscribed')),
  confirmation_token_hash TEXT,
  confirmation_expires_at TEXT,
  ip_hash TEXT,
  subscribed_at TEXT,
  confirmed_at TEXT,
  unsubscribed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_newsletter_status ON newsletter_subscribers(status, confirmed_at);
CREATE INDEX IF NOT EXISTS idx_newsletter_confirmation ON newsletter_subscribers(confirmation_token_hash, confirmation_expires_at);
CREATE TABLE IF NOT EXISTS newsletter_requests (
  ip_hash TEXT NOT NULL,
  requested_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_newsletter_requests_ip_time ON newsletter_requests(ip_hash, requested_at);
