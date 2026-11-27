-- 0008: 扩展 Grok / 小米 MiMo / Mistral / 文心一言 默认模型单价（完全幂等）

INSERT OR IGNORE INTO model_pricing (model_id, display_name, provider, color, input_per_m, cache_read_per_m, cache_write_per_m, output_per_m) VALUES
  ('grok-4', 'Grok 4', 'grok', '#18181b', 3.00, 0.75, 0, 15.00),
  ('grok-3-mini', 'Grok 3 Mini', 'grok', '#52525b', 0.30, 0.08, 0, 0.50),
  ('mimo-v2-pro', 'MiMo V2.6 Pro', 'mimo', '#f97316', 0.40, 0.10, 0, 1.60),
  ('mimo-v2-flash', 'MiMo V2.6 Flash', 'mimo', '#fb923c', 0.10, 0.03, 0, 0.40),
  ('mistral-large', 'Mistral Large', 'mistral', '#ef4444', 2.00, 0.50, 0, 6.00),
  ('codestral', 'Codestral', 'mistral', '#f87171', 0.30, 0.08, 0, 0.90),
  ('ernie-4-5', '文心 4.5', 'ernie', '#2563eb', 0.55, 0.14, 0, 2.20),
  ('ernie-x1', '文心 X1', 'ernie', '#3b82f6', 0.30, 0.08, 0, 1.20);
