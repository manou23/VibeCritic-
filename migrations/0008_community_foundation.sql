-- VibeCritic community foundation. Apply only after review on the preview D1 database.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS community_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','moderator','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','deleted')),
  avatar_url TEXT,
  bio TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_community_users_status_role ON community_users(status, role);

CREATE TABLE IF NOT EXISTS community_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES community_users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  ip_hash TEXT,
  user_agent_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_community_sessions_user ON community_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_community_sessions_expiry ON community_sessions(expires_at);

CREATE TABLE IF NOT EXISTS community_rate_limits (
  bucket TEXT NOT NULL,
  subject_hash TEXT NOT NULL,
  window_started_at TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(bucket, subject_hash, window_started_at)
);

CREATE TABLE IF NOT EXISTS community_comments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES community_users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK(target_type IN ('review','catalog')),
  target_id TEXT NOT NULL,
  parent_id TEXT REFERENCES community_comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL CHECK(length(body) BETWEEN 2 AND 3000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','removed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  moderated_by TEXT REFERENCES community_users(id),
  moderated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_community_comments_target ON community_comments(target_type,target_id,status,created_at);
CREATE INDEX IF NOT EXISTS idx_community_comments_parent ON community_comments(parent_id,created_at);
CREATE INDEX IF NOT EXISTS idx_community_comments_user ON community_comments(user_id,created_at);

CREATE TABLE IF NOT EXISTS community_comment_reports (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL REFERENCES community_comments(id) ON DELETE CASCADE,
  reporter_user_id TEXT NOT NULL REFERENCES community_users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK(length(reason) BETWEEN 3 AND 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewed','dismissed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_by TEXT REFERENCES community_users(id),
  reviewed_at TEXT,
  UNIQUE(comment_id, reporter_user_id)
);
CREATE INDEX IF NOT EXISTS idx_community_reports_status ON community_comment_reports(status,created_at);

CREATE TABLE IF NOT EXISTS community_saved_items (
  user_id TEXT NOT NULL REFERENCES community_users(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK(item_type IN ('game','movie','series','review')),
  item_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(user_id,item_type,item_id)
);

CREATE TABLE IF NOT EXISTS community_audit_log (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES community_users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_community_audit_created ON community_audit_log(created_at);
