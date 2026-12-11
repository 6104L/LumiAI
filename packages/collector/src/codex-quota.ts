import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { QuotaInput } from '@agy-monitor/shared';

type Window = { usedPercent: number; windowDurationMins: number; resetsAt: number };
type Limits = { limitId: string; primary?: Window | null; secondary?: Window | null };

export function codexWindows(limits: Limits | undefined, now = Date.now()): QuotaInput[] {
  if (limits?.limitId !== 'codex') return [];
  const result: QuotaInput[] = [];
  for (const w of [limits.primary, limits.secondary]) {
    if (!w || !Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100 ||
        !Number.isSafeInteger(w.resetsAt) || w.resetsAt * 1000 <= now) continue;
    const pool = w.windowDurationMins === 300 ? 'codex_5h' : w.windowDurationMins === 10080 ? 'codex' : null;
    if (!pool || result.some(q => q.pool === pool)) continue;
    result.push({ pool, source: 'auto', remaining_pct: 100 - w.usedPercent,
      reset_at_ms: w.resetsAt * 1000, observed_at_ms: now });
  }
  return result;
}

// Read only the active CLI account. Never merge windows from past sessions.
export async function probeCodexQuota(): Promise<QuotaInput[]> {
  const cli = join(dirname(process.execPath), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  const command = existsSync(cli) ? process.execPath : 'codex';
  const args = existsSync(cli) ? [cli, 'app-server'] : ['app-server'];
  return new Promise(resolve => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    let done = false;
    const timeout = setTimeout(() => {
      finish([]);
      child.kill();
    }, 8000);
    function finish(result: QuotaInput[]) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      lines.close();
      child.stdin.end();
      resolve(result);
    }
    child.once('error', () => finish([]));
    child.stdin.on('error', () => finish([]));
    child.once('exit', () => finish([]));
    function send(id: number, method: string, params: object) {
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    }
    lines.on('line', line => {
      try {
        const msg = JSON.parse(line);
        if (msg.error) return finish([]);
        if (msg.id === 1) send(2, 'account/rateLimits/read', {});
        if (msg.id === 2) finish(codexWindows(msg.result?.rateLimitsByLimitId?.codex ?? msg.result?.rateLimits));
      } catch { finish([]); }
    });
    send(1, 'initialize', { clientInfo: { name: 'lumiai', version: '1' } });
  });
}
