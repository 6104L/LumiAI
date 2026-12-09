import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { normalizeModel, toLocalDateString, type IngestUsageEvent } from '@agy-monitor/shared';

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function getWindStateDbPaths(): string[] {
  const home = os.homedir();
  const candidates = [
    process.env.AGY_WIND_STATE_DIR && path.join(process.env.AGY_WIND_STATE_DIR, 'statev2.sqlite'),
    'D:\\WindData\\userdata\\statev2.sqlite',
    path.join(home, '.t3', 'userdata', 'statev2.sqlite'),
  ].filter((v): v is string => Boolean(v && v.trim()));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of candidates) {
    const key = path.resolve(p).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs.existsSync(p)) out.push(p);
  }
  return out;
}

/**
 * 只读扫描电脑端 Wind (statev2.sqlite) 中 DeepSeek / Wind API 已完成的 turn 用量。
 * 绝不写入 statev2.sqlite，绝不读取对话正文。
 */
export function scanWindApiTurns(
  tzOffsetMin: number,
  state: Record<string, number>,
): IngestUsageEvent[] {
  const dbPaths = getWindStateDbPaths();
  const collected: IngestUsageEvent[] = [];

  for (const dbPath of dbPaths) {
    const dbHash = sha256(path.resolve(dbPath).toLowerCase()).slice(0, 12);
    const stateKey = `wind_api:${dbHash}:max_rowid`;
    const prevRowId = state[stateKey] ?? 0;

    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const hasTable = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='orchestration_v2_projection_provider_turns'",
        )
        .get();
      if (!hasTable) continue;

      const rows = db
        .prepare(
          `SELECT rowid, provider_turn_id, status, started_at, completed_at, payload_json
             FROM orchestration_v2_projection_provider_turns
            WHERE rowid > ? AND status = 'completed'
            ORDER BY rowid ASC`,
        )
        .all(prevRowId) as Array<{
        rowid: number;
        provider_turn_id: string;
        status: string;
        started_at: string | null;
        completed_at: string | null;
        payload_json: string;
      }>;

      let maxRowId = prevRowId;
      for (const row of rows) {
        if (row.rowid > maxRowId) maxRowId = row.rowid;
        let payload: any;
        try {
          payload = JSON.parse(row.payload_json);
        } catch {
          continue;
        }
        const driver = String(payload?.nativeTurnRef?.driver || '');
        const turnId = String(row.provider_turn_id || '');
        const rawModel = String(
          payload?.model || payload?.turnTokenUsage?.models?.[0] || '',
        ).trim();
        const isWindApiTurn =
          driver === 'windApi' ||
          turnId.startsWith('wind_turn_') ||
          /deepseek/i.test(rawModel);
        if (!isWindApiTurn) continue;

        const u = payload?.turnTokenUsage || payload?.tokenUsage;
        if (!u || typeof u !== 'object') continue;

        const totalInput = Math.max(0, Math.floor(Number(u.inputTokens ?? u.input_tokens ?? 0)));
        const cacheRead = Math.max(
          0,
          Math.floor(Number(u.cachedInputTokens ?? u.cacheReadTokens ?? u.cache_read_tokens ?? 0)),
        );
        const cacheWrite = Math.max(
          0,
          Math.floor(Number(u.cacheCreationTokens ?? u.cacheWriteTokens ?? 0)),
        );
        const output = Math.max(0, Math.floor(Number(u.outputTokens ?? u.output_tokens ?? 0)));
        const thinking = Math.max(
          0,
          Math.floor(Number(u.reasoningTokens ?? u.thinkingTokens ?? 0)),
        );
        const uncachedInput = Math.max(0, totalInput - cacheRead);
        if (uncachedInput + cacheRead + cacheWrite + output <= 0) continue;

        const tsStr = row.completed_at || u.updatedAt || row.started_at;
        const parsedMs = tsStr ? Date.parse(tsStr) : NaN;
        const occurredAtMs = Number.isFinite(parsedMs) && parsedMs > 1577836800_000 ? parsedMs : Date.now();
        const modelName = rawModel || 'deepseek-chat';
        const norm = normalizeModel(modelName, modelName);

        collected.push({
          event_key: sha256(`wind_api:${dbHash}:${turnId}`).slice(0, 32),
          occurred_at_ms: occurredAtMs,
          local_date: toLocalDateString(occurredAtMs, tzOffsetMin),
          platform: 'deepseek',
          model_id: norm.model_id,
          model_display: norm.display_name,
          provider: 'deepseek',
          input_tokens: uncachedInput,
          cache_read_tokens: cacheRead,
          cache_write_tokens: cacheWrite,
          output_tokens: output,
          thinking_tokens: thinking,
          source: 'wind_pc_deepseek',
        });
      }

      if (maxRowId > prevRowId) {
        state[stateKey] = maxRowId;
      }
    } catch {
      // Locked or unavailable SQLite DB — retry next cycle
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  return collected;
}
