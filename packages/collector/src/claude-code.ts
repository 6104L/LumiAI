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

// 扫描本机 ~/.claude/projects 下的 .jsonl 会话日志（Claude Code 标准本地日志）
// 仅提取 message.model、message.usage 与 timestamp，绝不读取任何对话正文或代码
export function scanClaudeCodeSessions(
  tzOffsetMin: number,
  state: Record<string, number>
): IngestUsageEvent[] {
  const claudeRoot = path.join(os.homedir(), '.claude', 'projects');
  if (!fs.existsSync(claudeRoot)) return [];

  const files = walkJsonl(claudeRoot);
  const collected: IngestUsageEvent[] = [];

  for (const filePath of files) {
    const relKey = `cc:${path.relative(claudeRoot, filePath).replace(/\\/g, '/')}`;
    const prevLine = state[relKey] ?? -1;

    let content = '';
    try {
      content = fs.readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    if (lines.length - 1 <= prevLine) continue;

    const fileHash = sha256(relKey).slice(0, 16);
    const seenReqIds = new Set<string>();

    for (let i = Math.max(0, prevLine + 1); i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw) continue;
      let obj: any;
      try {
        obj = JSON.parse(raw);
      } catch {
        continue;
      }

      const msg = obj?.message;
      const u = msg?.usage;
      if (!u || obj?.type !== 'assistant') continue;

      const reqId = String(obj.requestId || msg.id || obj.uuid || '');
      if (reqId && seenReqIds.has(reqId)) continue;
      if (reqId) seenReqIds.add(reqId);

      const input = Math.max(0, Math.floor(Number(u.input_tokens || 0)));
      const cacheRead = Math.max(0, Math.floor(Number(u.cache_read_input_tokens || 0)));
      const cacheWrite = Math.max(0, Math.floor(Number(u.cache_creation_input_tokens || 0)));
      const output = Math.max(0, Math.floor(Number(u.output_tokens || 0)));
      if (input + cacheRead + cacheWrite + output <= 0) continue;

      const tsMs = obj.timestamp ? Date.parse(obj.timestamp) : Date.now();
      const occurredAtMs = Number.isFinite(tsMs) ? tsMs : Date.now();
      const rawModel = String(msg.model || 'claude-sonnet-4-6');
      const norm = normalizeModel(rawModel, rawModel);
      const uniqueSeed = reqId ? `cc:${reqId}` : `cc:${fileHash}:${i}`;

      collected.push({
        event_key: sha256(uniqueSeed).slice(0, 32),
        occurred_at_ms: occurredAtMs,
        local_date: toLocalDateString(occurredAtMs, tzOffsetMin),
        platform: 'claude_code',
        model_id: norm.model_id,
        model_display: norm.display_name,
        provider: 'claude',
        input_tokens: input,
        cache_read_tokens: cacheRead,
        cache_write_tokens: cacheWrite,
        output_tokens: output,
        thinking_tokens: 0,
        source: 'claude_code_local',
      });
    }

    state[relKey] = lines.length - 1;
  }

  return collected;
}
