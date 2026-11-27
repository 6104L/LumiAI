-- 0005: 官方 API 余额快照表（支持 DeepSeek 官方余额定时同步与差值自动记账）

CREATE TABLE IF NOT EXISTS api_balances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL, -- 'deepseek'
  currency TEXT NOT NULL DEFAULT 'CNY',
  total_balance REAL NOT NULL,
  granted_balance REAL NOT NULL DEFAULT 0,
  topped_up_balance REAL NOT NULL DEFAULT 0,
  is_available INTEGER NOT NULL DEFAULT 1,
  observed_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_api_balances_prov_obs ON api_balances(provider, observed_at_ms DESC);
