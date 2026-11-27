-- 0006: 新增 6 大主流国产大模型单价与配色（通义千问/Kimi/智谱GLM/豆包/MiniMax/混元）

INSERT OR REPLACE INTO model_pricing (model_id, display_name, provider, color, input_per_m, cache_read_per_m, cache_write_per_m, output_per_m) VALUES
  ('qwen-max', 'Qwen Max', 'qwen', '#6366f1', 0.35, 0.08, 0, 1.40),
  ('qwen-plus', 'Qwen Plus', 'qwen', '#818cf8', 0.12, 0.03, 0, 0.36),
  ('qwen-coder', 'Qwen Coder', 'qwen', '#4f46e5', 0.15, 0.04, 0, 0.45),
  ('kimi-k2', 'Kimi K2', 'kimi', '#0ea5e9', 0.55, 0.14, 0, 2.20),
  ('moonshot-v1', 'Moonshot v1', 'kimi', '#38bdf8', 0.80, 0.20, 0, 1.60),
  ('glm-4-5', 'GLM-4.5', 'zhipu', '#2563eb', 0.50, 0.10, 0, 2.00),
  ('glm-4-flash', 'GLM-4 Flash', 'zhipu', '#60a5fa', 0.05, 0.01, 0, 0.15),
  ('doubao-1-5-pro', 'Doubao 1.5 Pro', 'doubao', '#06b6d4', 0.12, 0.03, 0, 0.30),
  ('doubao-seed', 'Doubao Seed', 'doubao', '#22d3ee', 0.20, 0.05, 0, 0.80),
  ('minimax-m1', 'MiniMax M1', 'minimax', '#ec4899', 0.40, 0.10, 0, 1.60),
  ('hunyuan-t1', '混元 T1', 'hunyuan', '#14b8a6', 0.15, 0.04, 0, 0.60);
