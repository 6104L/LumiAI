import type { DbAdapter } from './db.js';

/** 本地 Node v22+/v26 原生 node:sqlite 适配器（仅本地模式加载，不进入 Cloudflare Worker 包） */
export async function createLocalSqliteAdapter(dbPath: string): Promise<DbAdapter> {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');

  return {
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      const stmt = db.prepare(sql);
      return stmt.all(...(params as any[])) as T[];
    },
    async first<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const stmt = db.prepare(sql);
      const row = stmt.get(...(params as any[]));
      return (row ?? null) as T | null;
    },
    async run(sql: string, params: unknown[] = []): Promise<{ changes: number }> {
      const stmt = db.prepare(sql);
      const res = stmt.run(...(params as any[]));
      return { changes: Number(res.changes ?? 0) };
    },
    async exec(sql: string): Promise<void> {
      db.exec(sql);
    },
  };
}
