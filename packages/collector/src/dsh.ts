import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { normalizeModel, toLocalDateString, type IngestUsageEvent } from '@agy-monitor/shared';

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function walkZstd(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkZstd(full, out);
    else if (ent.isFile() && ent.name.endsWith('.zstd')) out.push(full);
  }
  return out;
}

/**
 * 扫描本机 ~/.dsh/sessions 下 DeepSeek Harness 的 session.v4.jsonl.zstd 会话文件
 * 仅提取 request/header.model 与 assistant/message.usage 纯数值字段，绝不读取对话正文
 */
export function scanDeepSeekHarnessSessions(
  tzOffsetMin: number,
  state: Record<string, number>
): IngestUsageEvent[] {
  const dshRoot = path.join(os.homedir(), '.dsh', 'sessions');
  const files = walkZstd(dshRoot);
  const collected: IngestUsageEvent[] = [];

  for (const filePath of files) {
    const relKey = `dsh:${path.relative(dshRoot, filePath).replace(/\\/g, '/')}`;
    const prevMtime = state[`${relKey}:mtime`] ?? 0;
    const prevSeq = state[relKey] ?? -1;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      continue;
    }
    const mtimeMs = Math.floor(stat.mtimeMs);
    if (mtimeMs <= prevMtime && prevSeq >= 0) continue;

    let text = '';
    try {
      text = zlib.zstdDecompressSync(fs.readFileSync(filePath)).toString('utf-8');
    } catch {
      continue;
    }

    const lines = text.split(/\r?\n/);
    let currentModel = 'deepseek-v3';
    let maxSeq = prevSeq;
    const fileHash = sha256(relKey).slice(0, 16);

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw) continue;
      let obj: any;
      try {
        obj = JSON.parse(raw);
      } catch {
        continue;
      }

      if (obj?.type === 'request/header' && obj?.data?.header?.config?.model) {
        currentModel = String(obj.data.header.config.model);
      }

      if (obj?.type === 'assistant/message') {
        const seq = Number(obj.seq ?? i);
        if (seq > maxSeq) maxSeq = seq;
        if (seq <= prevSeq) continue;

        const u = obj?.data?.usage || obj?.data?.message?.usage || obj?.usage;
        if (!u) continue;
        const input = Math.max(0, Math.floor(Number(u.inputTokens ?? u.input_tokens ?? 0)));
        const cacheRead = Math.max(0, Math.floor(Number(u.cacheReadTokens ?? u.cache_read_tokens ?? 0)));
        const cacheWrite = Math.max(0, Math.floor(Number(u.cacheWriteTokens ?? u.cache_write_tokens ?? 0)));
        const output = Math.max(0, Math.floor(Number(u.outputTokens ?? u.output_tokens ?? 0)));
        if (input + cacheRead + cacheWrite + output <= 0) continue;

        const occurredAtMs = Number(obj.time || mtimeMs) || mtimeMs;
        const norm = normalizeModel(currentModel, currentModel);

        collected.push({
          event_key: sha256(`dsh:${fileHash}:${seq}`).slice(0, 32),
          occurred_at_ms: occurredAtMs,
          local_date: toLocalDateString(occurredAtMs, tzOffsetMin),
          platform: 'deepseek',
          model_id: norm.model_id,
          model_display: norm.display_name,
          provider: norm.provider,
          input_tokens: input,
          cache_read_tokens: cacheRead,
          cache_write_tokens: cacheWrite,
          output_tokens: output,
          thinking_tokens: 0,
          source: 'dsh_local',
        });
      }
    }

    state[relKey] = maxSeq;
    state[`${relKey}:mtime`] = mtimeMs;
  }

  return collected;
}
