-- 0002: 增加多平台支持 (antigravity / gemini / ai_studio) 与细分模型单价

ALTER TABLE usage_events ADD COLUMN platform TEXT NOT NULL DEFAULT 'antigravity';
CREATE INDEX IF NOT EXISTS idx_usage_platform_date ON usage_events(platform, local_date);

INSERT OR REPLACE INTO model_pricing (model_id, display_name, provider, color, input_per_m, cache_read_per_m, cache_write_per_m, output_per_m) VALUES
  ('gemini-4-neon', 'Gemini 4 Neon', 'gemini', '#e87979', 1.25, 0.125, 0.3125, 10.0),
  ('gemini-4-argon', 'Gemini 4 Argon', 'gemini', '#38bdf8', 0.80, 0.08, 0.20, 6.0),
  ('gemini-4-carbon', 'Gemini 4 Carbon', 'gemini', '#a78bfa', 1.50, 0.15, 0.375, 12.0),
  ('gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'gemini', '#4ade80', 0.30, 0.03, 0.075, 2.50),
  ('gemini-3-1-pro', 'Gemini 3.1 Pro', 'gemini', '#60a5fa', 1.25, 0.125, 0.3125, 10.0),
  ('gemini-3-pro', 'Gemini 3 Pro', 'gemini', '#22d3ee', 1.25, 0.125, 0.3125, 10.0),
  ('gemini-3-flash', 'Gemini 3 Flash', 'gemini', '#34d399', 0.15, 0.015, 0.0375, 0.60),
  ('gemini-2-5-pro', 'Gemini 2.5 Pro', 'gemini', '#818cf8', 1.25, 0.125, 0.3125, 10.0),
  ('gemini-2-5-flash', 'Gemini 2.5 Flash', 'gemini', '#2dd4bf', 0.15, 0.015, 0.0375, 0.60),
  ('claude-opus-5-5', 'Claude Opus 5.5', 'claude', '#f59e0b', 15.0, 1.50, 18.75, 75.0),
  ('claude-opus-4-6', 'Claude Opus 4.6', 'claude', '#fb923c', 15.0, 1.50, 18.75, 75.0),
  ('claude-sonnet-4-6', 'Claude Sonnet 4.6', 'claude', '#f97316', 3.0, 0.30, 3.75, 15.0),
  ('claude-haiku-4-5', 'Claude Haiku 4.5', 'claude', '#fdba74', 0.80, 0.08, 1.0, 4.0);
