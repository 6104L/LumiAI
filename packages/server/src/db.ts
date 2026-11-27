export interface DbAdapter {
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
}

/** Cloudflare D1 适配器 */
export function createD1Adapter(d1: any): DbAdapter {
  return {
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = d1.prepare(sql).bind(...params);
      const res = await stmt.all();
      return (res.results ?? []) as T[];
    },
    async first<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const stmt = d1.prepare(sql).bind(...params);
      const row = await stmt.first();
      return (row ?? null) as T | null;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const stmt = d1.prepare(sql).bind(...params);
      const res = await stmt.run();
      return { changes: Number(res?.meta?.changes ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      await d1.exec(sql);
    },
  };
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function randomToken(prefix = 'agy'): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex}`;
}

export async function ensureDefaultSeed(db: DbAdapter, defaultDeviceToken?: string): Promise<{ createdToken?: string }> {
  const existing = await db.first<{ cnt: number }>('SELECT COUNT(*) as cnt FROM members');
  if (existing && Number(existing.cnt) > 0) {
    return {};
  }
  const now = Date.now();
  await db.run(
    `INSERT OR IGNORE INTO members (id, name, role, color, is_active, created_at_ms)
     VALUES ('owner', '我（管理员）', 'admin', '#4ade80', 1, ?)`,
    [now]
  );

  const rawToken = defaultDeviceToken || 'agy_local_default_dev_token';
  const tokenHash = await sha256Hex(rawToken);
  await db.run(
    `INSERT OR IGNORE INTO devices (id, member_id, device_name, token_hash, last_seen_at_ms, agent_version, is_active, created_at_ms)
     VALUES ('dev_owner_pc', 'owner', '本机 PC', ?, ?, '1.0.0', 1, ?)`,
    [tokenHash, now, now]
  );

  // 初始化默认配额锚点（待自动/手动校准）
  const sevenDaysLater = now + 7 * 24 * 3600 * 1000;
  await db.run(
    `INSERT INTO quota_snapshots (pool, source, remaining_pct, weekly_budget_usd, reset_at_ms, observed_at_ms, note)
     VALUES ('gemini', 'manual', 100, 250, ?, ?, '初始默认基准')`,
    [sevenDaysLater, now]
  );
  await db.run(
    `INSERT INTO quota_snapshots (pool, source, remaining_pct, weekly_budget_usd, reset_at_ms, observed_at_ms, note)
     VALUES ('claude', 'manual', 100, 100, NULL, ?, '初始默认基准')`,
    [now]
  );
  return { createdToken: rawToken };
}
