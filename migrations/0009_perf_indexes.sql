-- 0009: D1 高性能复合索引（彻底消除全表扫描，大幅降低每日 D1 读取行数）

CREATE INDEX IF NOT EXISTS idx_usage_plat_date ON usage_events(platform, local_date);
CREATE INDEX IF NOT EXISTS idx_usage_plat_prov_ts ON usage_events(platform, provider, occurred_at_ms);
CREATE INDEX IF NOT EXISTS idx_usage_member_plat_date ON usage_events(member_id, platform, local_date);
CREATE INDEX IF NOT EXISTS idx_devices_member_active ON devices(member_id, is_active);
