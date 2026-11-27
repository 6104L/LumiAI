-- AGY Monitor 通用数据库迁移（兼容本地 Node SQLite 与 Cloudflare D1）

CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member', -- 'admin' | 'member'
  color TEXT NOT NULL DEFAULT '#4ade80',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_seen_at_ms INTEGER,
  agent_version TEXT DEFAULT '1.0.0',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at_ms INTEGER NOT NULL,
  FOREIGN KEY (member_id) REFERENCES members(id)
);

CREATE TABLE IF NOT EXISTS usage_events (
  event_key TEXT PRIMARY KEY,
  member_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  occurred_at_ms INTEGER NOT NULL,
  local_date TEXT NOT NULL, -- YYYY-MM-DD (用户本地时区)
  model_id TEXT NOT NULL,
  model_display TEXT NOT NULL,
  provider TEXT NOT NULL, -- 'gemini' | 'claude' | 'other'
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  thinking_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'core',
  FOREIGN KEY (member_id) REFERENCES members(id)
);

CREATE INDEX IF NOT EXISTS idx_usage_local_date ON usage_events(local_date);
CREATE INDEX IF NOT EXISTS idx_usage_occurred ON usage_events(occurred_at_ms);
CREATE INDEX IF NOT EXISTS idx_usage_member_date ON usage_events(member_id, local_date);

CREATE TABLE IF NOT EXISTS quota_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pool TEXT NOT NULL, -- 'gemini' | 'claude'
  source TEXT NOT NULL DEFAULT 'manual', -- 'auto' | 'manual'
  remaining_pct REAL NOT NULL, -- 0..100
  weekly_budget_usd REAL NOT NULL DEFAULT 250.0,
  reset_at_ms INTEGER,
  observed_at_ms INTEGER NOT NULL,
  note TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_quota_pool_obs ON quota_snapshots(pool, observed_at_ms DESC);

CREATE TABLE IF NOT EXISTS model_pricing (
  model_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  provider TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#60a5fa',
  input_per_m REAL NOT NULL,
  cache_read_per_m REAL NOT NULL,
  cache_write_per_m REAL NOT NULL DEFAULT 0,
  output_per_m REAL NOT NULL
);

-- 默认内置模型单价（USD / 1M Tokens，可根据实际在管理面板随时调整）
INSERT OR IGNORE INTO model_pricing (model_id, display_name, provider, color, input_per_m, cache_read_per_m, cache_write_per_m, output_per_m) VALUES
  ('gemini-4-neon', 'Gemini 4 Neon', 'gemini', '#e87979', 1.25, 0.125, 0.3125, 10.0),
  ('gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'gemini', '#4ade80', 0.30, 0.03, 0.075, 2.50),
  ('gemini-3-pro', 'Gemini 3 Pro', 'gemini', '#38bdf8', 1.25, 0.125, 0.3125, 10.0),
  ('gemini-3-flash', 'Gemini 3 Flash', 'gemini', '#34d399', 0.15, 0.015, 0.0375, 0.60),
  ('claude-opus-4', 'Claude Opus 4', 'claude', '#f59e0b', 15.0, 1.50, 18.75, 75.0),
  ('claude-sonnet-4', 'Claude Sonnet 4', 'claude', '#fb923c', 3.0, 0.30, 3.75, 15.0),
  ('claude-haiku-4', 'Claude Haiku 4', 'claude', '#fdba74', 0.80, 0.08, 1.0, 4.0),
  ('claude-series', 'Claude 系列', 'claude', '#fb923c', 3.0, 0.30, 3.75, 15.0),
  ('gemini-other', 'Gemini 其他', 'gemini', '#60a5fa', 0.50, 0.05, 0.125, 3.0);
