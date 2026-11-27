-- 0007: 平台标签自定义配置、通用 API 余额连接器池、共享组预警配置（完全幂等）

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS api_connectors (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL, -- 'deepseek' | 'kimi' | 'zhipu' | 'openrouter' | 'oneapi' | 'qwen' | 'minimax'
  label TEXT NOT NULL,
  member_id TEXT NOT NULL DEFAULT 'owner',
  api_key TEXT NOT NULL,
  base_url TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_balance REAL,
  last_currency TEXT NOT NULL DEFAULT 'CNY',
  last_sync_ms INTEGER,
  last_error TEXT NOT NULL DEFAULT '',
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_connectors_platform ON api_connectors(platform, enabled);
