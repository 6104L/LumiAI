import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { normalizeModel, toLocalDateString, type IngestUsageEvent } from '@agy-monitor/shared';

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function walkJsonl(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkJsonl(full, out);
    else if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(full);
  }
  return out;
}

/**
 * 扫描本机 ~/.codex/sessions 与 archived_sessions 的 JSONL 会话日志
 * 仅提取 turn_context.model 与 token_count 纯数值字段，绝不读取对话正文
 */
export function scanCodexSessions(
  tzOffsetMin: number,
  state: Record<string, number>
): IngestUsageEvent[] {
  const codexHome = path.join(os.homedir(), '.codex');
  const roots = [path.join(codexHome, 'sessions'), path.join(codexHome, 'archived_sessions')];
  const files = roots.flatMap((r) => walkJsonl(r));
  const collected: IngestUsageEvent[] = [];

  for (const filePath of files) {
    const relKey = `codex:${path.relative(codexHome, filePath).replace(/\\/g, '/')}`;
    const prevLine = state[relKey] ?? -1;

    let content = '';
    try {
      content = fs.readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    if (lines.length - 1 <= prevLine) continue;

    let currentModel = 'gpt-5-codex';
    let lastTotalSeen = -1;
    const fileHash = sha256(path.basename(filePath)).slice(0, 16);

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw) continue;
      let obj: any;
      try {
        obj = JSON.parse(raw);
      } catch {
        continue;
      }

      const t = obj?.type;
      const p = obj?.payload;
      if ((t === 'turn_context' || t === 'session_meta') && p?.model) {
        currentModel = String(p.model);
      }

      if (t === 'event_msg' && p?.type === 'token_count' && p?.info?.last_token_usage) {
        const totalAll = Number(p?.info?.total_token_usage?.total_tokens ?? -1);
        // Codex 有时会重复输出相同累计值的 token_count 事件，按累计值去重
        if (totalAll >= 0 && totalAll === lastTotalSeen) continue;
        if (totalAll >= 0) lastTotalSeen = totalAll;

        // 仅上报上次断点之后的新行
        if (i <= prevLine) continue;

        const u = p.info.last_token_usage;
        const rawInput = Math.max(0, Math.floor(Number(u.input_tokens || 0)));
        const cachedInput = Math.max(0, Math.floor(Number(u.cached_input_tokens || 0)));
        const cacheWrite = Math.max(0, Math.floor(Number(u.cache_write_input_tokens || 0)));
        const output = Math.max(0, Math.floor(Number(u.output_tokens || 0)));
        const reasoning = Math.max(0, Math.floor(Number(u.reasoning_output_tokens || 0)));
        const nonCachedInput = Math.max(0, rawInput - cachedInput);

        if (nonCachedInput + cachedInput + cacheWrite + output <= 0) continue;

        const tsMs = obj.timestamp ? Date.parse(obj.timestamp) : Date.now();
        const occurredAtMs = Number.isFinite(tsMs) ? tsMs : Date.now();
        const norm = normalizeModel(currentModel, currentModel);

        collected.push({
          event_key: sha256(`codex:${fileHash}:${i}:${totalAll}`).slice(0, 32),
          occurred_at_ms: occurredAtMs,
          local_date: toLocalDateString(occurredAtMs, tzOffsetMin),
          platform: 'codex',
          model_id: norm.model_id,
          model_display: norm.display_name,
          provider: norm.provider,
          input_tokens: nonCachedInput,
          cache_read_tokens: cachedInput,
          cache_write_tokens: cacheWrite,
          output_tokens: output,
          thinking_tokens: reasoning,
          source: 'codex_local',
        });
      }
    }

    state[relKey] = lines.length - 1;
  }

  return collected;
}
