-- 0003: 增加套餐档位 (auto / free / pro / ultra) 字段，无损兼容已有数据

ALTER TABLE members ADD COLUMN plan_tier TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE devices ADD COLUMN detected_tier TEXT DEFAULT NULL;
