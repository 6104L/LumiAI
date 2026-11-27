-- 0004: 新增 OpenAI / Codex / DeepSeek 模型单价与配色

INSERT OR REPLACE INTO model_pricing (model_id, display_name, provider, color, input_per_m, cache_read_per_m, cache_write_per_m, output_per_m) VALUES
  ('gpt-6-2-sol', 'GPT-6.2 Sol', 'openai', '#10b981', 2.50, 0.25, 0, 15.0),
  ('gpt-5-codex', 'GPT-5 Codex', 'openai', '#14b8a6', 2.00, 0.20, 0, 10.0),
  ('gpt-5', 'GPT-5', 'openai', '#059669', 1.25, 0.125, 0, 10.0),
  ('gpt-4o', 'GPT-4o', 'openai', '#34d399', 2.50, 1.25, 0, 10.0),
  ('o3', 'OpenAI o3', 'openai', '#06b6d4', 2.00, 0.50, 0, 8.0),
  ('o4-mini', 'OpenAI o4-mini', 'openai', '#22d3ee', 1.10, 0.275, 0, 4.4),
  ('openai-other', 'OpenAI 其他', 'openai', '#10b981', 2.00, 0.25, 0, 10.0),
  ('deepseek-r1', 'DeepSeek R1', 'deepseek', '#3b82f6', 0.55, 0.14, 0, 2.19),
  ('deepseek-v3', 'DeepSeek V3', 'deepseek', '#6366f1', 0.27, 0.07, 0, 1.10);
