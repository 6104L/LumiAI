CREATE TABLE IF NOT EXISTS usage_context(
 event_key TEXT PRIMARY KEY,
 response_key TEXT UNIQUE,
 session_key TEXT,
 parent_key TEXT,
 region TEXT
);
CREATE INDEX IF NOT EXISTS usage_parent ON usage_context(parent_key,session_key);
