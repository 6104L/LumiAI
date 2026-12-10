import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  normalizeModel,
  toLocalDateString,
  type IngestUsageEvent,
  type QuotaInput,
} from '@agy-monitor/shared';

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function expandHome(raw: string, home: string): string {
  if (raw === '~') return home;
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(home, raw.slice(2));
  }
  return raw;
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

function getPiSessionRoots(): string[] {
  const home = os.homedir();
  const envSessionDir = process.env.PI_CODING_AGENT_SESSION_DIR?.trim();
  const envAgentDir = process.env.PI_CODING_AGENT_DIR?.trim();
  const candidates = [
    envSessionDir ? path.resolve(expandHome(envSessionDir, home)) : null,
    envAgentDir ? path.resolve(expandHome(envAgentDir, home), 'sessions') : null,
    path.join(home, '.pi', 'agent', 'sessions'),
  ].filter((v): v is string => Boolean(v));

  const seen = new Set<string>();
  const out: string[] = [];
  for (const dir of candidates) {
    const key = path.resolve(dir).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (fs.existsSync(dir)) out.push(dir);
  }
  return out;
}

function nonNegInt(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function parseDurationToMs(text: string): number | null {
  let totalMs = 0;
  let matched = false;
  const d = text.match(/(\d+)\s*d/i);
  const h = text.match(/(\d+)\s*h/i);
  const m = text.match(/(\d+)\s*m/i);
  if (d) {
    totalMs += Number(d[1]) * 86400_000;
    matched = true;
  }
  if (h) {
    totalMs += Number(h[1]) * 3600_000;
    matched = true;
  }
  if (m) {
    totalMs += Number(m[1]) * 60_000;
    matched = true;
  }
  return matched && totalMs > 0 ? totalMs : null;
}

/**
 * 只读扫描本机 ~/.pi/agent/sessions 下的 Pi JSONL 会话日志：
 * - 仅提取 model / provider / usage 纯数值字段，绝不读取对话正文
 * - 同步检测 Google AI Ultra 429 月度额度耗尽提示，若出现则自动写入精确重置倒计时
 */
export function scanPiSessions(
  tzOffsetMin: number,
  state: Record<string, number>
): { events: IngestUsageEvent[]; quotas: QuotaInput[] } {
  const roots = getPiSessionRoots();
  const collected: IngestUsageEvent[] = [];
  let latestAllowanceHit: { observedAtMs: number; resetAtMs: number | null } | null = null;

  for (const root of roots) {
    const files = walkJsonl(root);
    for (const filePath of files) {
      const relKey = `pi:${path.relative(root, filePath).replace(/\\/g, '/')}`;
      const prevLine = state[relKey] ?? -1;
      const prevMtime = state[`${relKey}:mtime`] ?? 0;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(filePath);
      } catch {
        continue;
      }
      const mtimeMs = Math.floor(stat.mtimeMs);
      if (mtimeMs <= prevMtime && prevLine >= 0) continue;

      let content = '';
      try {
        content = fs.readFileSync(filePath, 'utf-8');
      } catch {
        continue;
      }

      const lines = content.split(/\r?\n/);
      let sessionId = sha256(relKey).slice(0, 16);
      let maxCompleteLine = prevLine;

      // Always read session header on line 0 if present so sessionId stays stable
      for (let i = 0; i < lines.length; i++) {
        const raw = lines[i]?.trim();
        if (!raw) {
          if (i > maxCompleteLine && i < lines.length - 1) maxCompleteLine = i;
          continue;
        }
        let obj: any;
        try {
          obj = JSON.parse(raw);
        } catch {
          // Trailing partial line while Pi is writing — stop before advancing state past it
          if (i === lines.length - 1) break;
          continue;
        }

        if (obj?.type === 'session' && typeof obj.id === 'string' && obj.id) {
          sessionId = obj.id;
        }

        if (i <= prevLine) continue;
        if (i > maxCompleteLine) maxCompleteLine = i;

        const entryType = obj?.type;
        const msg = entryType === 'message' ? obj.message : obj;
        if (!msg || typeof msg !== 'object') continue;

        const tsParsed = typeof obj.timestamp === 'string' ? Date.parse(obj.timestamp) : NaN;
        const occurredAtMs =
          Number.isFinite(tsParsed) && tsParsed >= 1577836800_000 ? tsParsed : mtimeMs;

        // Detect Google AI Ultra 429 monthly allowance error if recorded in Pi session
        if (
          entryType === 'message' &&
          msg.role === 'assistant' &&
          msg.provider === 'google-ai-ultra' &&
          typeof msg.errorMessage === 'string' &&
          /monthly google ai ultra allowance|reached (?:your monthly|today's) .*?(?:allowance|limit)/i.test(
            msg.errorMessage
          )
        ) {
          const resetMatch = msg.errorMessage.match(/resets in\s+([0-9dhm\s]+)/i);
          const durMs = resetMatch?.[1] ? parseDurationToMs(resetMatch[1]) : null;
          const resetAtMs = durMs ? occurredAtMs + durMs : null;
          if (!latestAllowanceHit || occurredAtMs > latestAllowanceHit.observedAtMs) {
            latestAllowanceHit = { observedAtMs: occurredAtMs, resetAtMs };
          }
        }

        const isUsageEntry =
          (entryType === 'message' && msg.role === 'assistant' && msg.usage) ||
          ((entryType === 'usage' || entryType === 'compaction' || entryType === 'branch_summary') &&
            msg.usage);
        if (!isUsageEntry) continue;

        const u = msg.usage;
        // Pi's google-interactions/provider usage keeps input and cacheRead disjoint,
        // and output already includes reasoning tokens.
        const input = nonNegInt(u.input);
        const cacheRead = nonNegInt(u.cacheRead);
        const cacheWrite = nonNegInt(u.cacheWrite);
        const output = nonNegInt(u.output);
        const reasoning = Math.min(output, nonNegInt(u.reasoning));

        if (input + cacheRead + cacheWrite + output <= 0) continue;

        const rawProvider = String(msg.provider || '').trim().toLowerCase();
        const rawModel = String(msg.responseModel || msg.model || '').trim();
        if (!rawModel) continue;

        const norm = normalizeModel(rawModel, rawModel);
        const entryId = String(obj.id || `line_${i}`);
        const eventKey = sha256(
          `pi:${sessionId}:${entryId}:${obj.timestamp || occurredAtMs}:${rawProvider}:${rawModel}`
        ).slice(0, 32);

        collected.push({
          event_key: eventKey,
          occurred_at_ms: occurredAtMs,
          local_date: toLocalDateString(occurredAtMs, tzOffsetMin),
          platform: 'pi',
          model_id: norm.model_id,
          model_display: norm.display_name,
          provider: norm.provider,
          input_tokens: input,
          cache_read_tokens: cacheRead,
          cache_write_tokens: cacheWrite,
          output_tokens: output,
          thinking_tokens: reasoning,
          source: rawProvider === 'google-ai-ultra' ? 'pi_ultra' : 'pi_local',
        });
      }

      state[relKey] = maxCompleteLine;
      state[`${relKey}:mtime`] = mtimeMs;
    }
  }

  const quotas: QuotaInput[] = [];
  if (
    latestAllowanceHit &&
    (!latestAllowanceHit.resetAtMs || latestAllowanceHit.resetAtMs > Date.now())
  ) {
    quotas.push({
      pool: 'pi_gemini',
      source: 'auto',
      remaining_pct: 0,
      reset_at_ms: latestAllowanceHit.resetAtMs,
      observed_at_ms: latestAllowanceHit.observedAtMs,
      note: 'Pi Google AI Ultra 429 月度限额自动校准',
    });
  }

  return { events: collected, quotas };
}
