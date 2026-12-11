import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { execFile, execSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import {
  normalizeModel,
  toLocalDateString,
  type IngestUsageEvent,
  type QuotaInput,
} from '@agy-monitor/shared';
import { extractTimestampMsFromBlob, parseGenMetadata } from './protobuf.js';
import { probeCodexQuota } from './codex-quota.js';
import { scanCodexSessions } from './codex.js';
import { scanDeepSeekHarnessSessions } from './dsh.js';
import { scanClaudeCodeSessions } from './claude-code.js';
import { scanWindApiTurns } from './wind-api.js';

const execFileAsync = promisify(execFile);

interface CollectorConfig {
  serverUrl: string;
  deviceToken: string;
  intervalSec: number;
  timezoneOffsetMinutes: number;
}

const DEFAULT_SERVER = 'http://127.0.0.1:3845';
const CONFIG_DIR = path.join(os.homedir(), '.agy-monitor');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const QUEUE_FILE = path.join(CONFIG_DIR, 'queue.json');
const STATE_FILE = path.join(CONFIG_DIR, 'state.json');

/** 自动探测 Windows 系统代理（让家庭成员免配置代理环境变量） */
function autoDetectWindowsProxy(): void {
  if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) {
    process.env.NODE_USE_ENV_PROXY = '1';
    return;
  }
  if (process.platform !== 'win32') return;
  try {
    const out = execSync(
      'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable',
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
    if (out.includes('0x1')) {
      const srvOut = execSync(
        'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer',
        { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }
      );
      const m = srvOut.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
      if (m?.[1]) {
        const raw = m[1].trim();
        const proxyUrl = raw.startsWith('http') ? raw : `http://${raw}`;
        process.env.HTTPS_PROXY = proxyUrl;
        process.env.HTTP_PROXY = proxyUrl;
        process.env.NODE_USE_ENV_PROXY = '1';
      }
    }
  } catch {
    // ignore
  }
}

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function getDataSources(): Array<{ name: string; dir: string }> {
  const home = os.homedir();
  const candidates: Array<{ name: string; dir: string }> = [
    { name: 'core', dir: path.join(home, '.gemini', 'antigravity', 'conversations') },
    { name: 'ide', dir: path.join(home, '.gemini', 'antigravity-ide', 'conversations') },
    { name: 'cli', dir: path.join(home, '.gemini', 'antigravity-cli', 'conversations') },
  ];
  const windStateDirs = Array.from(
    new Set(
      [
        process.env.AGY_WIND_STATE_DIR,
        'D:\\WindData\\userdata',
        path.join(home, '.t3', 'userdata'),
      ].filter((v): v is string => Boolean(v && v.trim())),
    ),
  );
  const seenDirs = new Set(candidates.map((c) => path.resolve(c.dir).toLowerCase()));
  for (const windStateDir of windStateDirs) {
    const profilesDir = path.join(windStateDir, 'providers', 'antigravity');
    if (!fs.existsSync(profilesDir)) continue;
    const profiles = fs.readdirSync(profilesDir, { withFileTypes: true });
    for (const profile of profiles) {
      if (!profile.isDirectory()) continue;
      const convDir = path.join(profilesDir, profile.name, 'antigravity-acp', 'conversations');
      const key = path.resolve(convDir).toLowerCase();
      if (seenDirs.has(key)) continue;
      seenDirs.add(key);
      candidates.push({
        name: `wind:${profile.name.slice(0, 12)}`,
        dir: convDir,
      });
    }
  }
  return candidates.filter((c) => fs.existsSync(c.dir));
}

function loadJson<T>(file: string, fallback: T): T {
  if (!fs.existsSync(file)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  } catch {
    return fallback;
  }
}

function saveJson(file: string, data: unknown): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8');
}

function registerWindowsAutostart(): void {
  if (process.platform !== 'win32') return;
  try {
    const exePath = process.execPath;
    const vbsPath = path.join(CONFIG_DIR, 'start-collector-hidden.vbs');
    const vbs = `Set WshShell = CreateObject("WScript.Shell")\r\nWshShell.Run """${exePath}"" --background", 0, False\r\n`;
    fs.writeFileSync(vbsPath, vbs, 'ascii');
    const ps = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\\AGY-Collector.lnk');$s.TargetPath='wscript.exe';$s.Arguments='"${vbsPath}"';$s.Save()`;
    execSync(`powershell -NoProfile -Command "${ps}"`, { stdio: 'ignore' });
    console.log('[AGY] 已自动注册 Windows 开机静默自启（下次开机自动后台同步，无黑框）。');
  } catch {
    // ignore if restricted
  }
}

function scanSingleDb(
  dbPath: string,
  sourceName: string,
  tzOffsetMin: number,
  lastMaxIdx: number
): { events: IngestUsageEvent[]; maxIdx: number } {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='gen_metadata'").get()) {
      return { events: [], maxIdx: lastMaxIdx };
    }
    const rows = db
      .prepare('SELECT idx, data FROM gen_metadata WHERE idx > ? ORDER BY idx ASC')
      .all(lastMaxIdx) as Array<{ idx: number; data: Uint8Array }>;
    if (rows.length === 0) return { events: [], maxIdx: lastMaxIdx };

    const mtimeMs = Math.floor(fs.statSync(dbPath).mtimeMs);
    const convHash = sha256(path.basename(dbPath, '.db')).slice(0, 16);
    const stepStmt = db.prepare('SELECT metadata FROM steps WHERE idx = ?');
    const events: IngestUsageEvent[] = [];
    let maxIdx = lastMaxIdx;

    for (const row of rows) {
      if (row.idx > maxIdx) maxIdx = row.idx;
      if (!row.data) continue;
      const parsed = parseGenMetadata(row.data);
      if (!parsed) continue;

      let tsMs: number | null = null;
      if (parsed.lastStepIndex !== null) {
        try {
          const stepRow = stepStmt.get(parsed.lastStepIndex) as { metadata?: Uint8Array } | undefined;
          tsMs = extractTimestampMsFromBlob(stepRow?.metadata);
        } catch {}
      }
      const nowMaxMs = Date.now() + 3600_000;
      const validTsMs = tsMs && tsMs >= 1577836800_000 && tsMs <= nowMaxMs ? tsMs : null;
      const occurredAtMs = validTsMs || mtimeMs;
      const norm = normalizeModel(parsed.modelId, parsed.modelDisplay);
      const uniqueSeed = parsed.requestId
        ? `${sourceName}:${convHash}:${parsed.requestId}`
        : `${sourceName}:${convHash}:idx_${row.idx}`;

      events.push({
        event_key: sha256(uniqueSeed).slice(0, 32),
        occurred_at_ms: occurredAtMs,
        local_date: toLocalDateString(occurredAtMs, tzOffsetMin),
        platform: 'antigravity',
        model_id: norm.model_id,
        model_display: norm.display_name,
        provider: norm.provider,
        input_tokens: parsed.inputTokens,
        cache_read_tokens: parsed.cacheReadTokens,
        cache_write_tokens: parsed.cacheWriteTokens,
        output_tokens: parsed.outputTokens,
        thinking_tokens: parsed.thinkingTokens,
        source: sourceName,
      });
    }
    return { events, maxIdx };
  } catch {
    return { events: [], maxIdx: lastMaxIdx };
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

function findAgyBinary(): string {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.gemini', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy'),
    path.join(home, '.gemini', 'antigravity', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return 'agy';
}

async function probeCliQuotas(): Promise<{ quotas: QuotaInput[]; detectedTier: string | null }> {
  try {
    const agyBin = findAgyBinary();
    const { stdout } = await execFileAsync(agyBin, ['-p', '/usage', '--output-format', 'json'], { timeout: 15000 });
    const parsed = JSON.parse(stdout);
    if (parsed?.status !== 'SUCCESS' || !Array.isArray(parsed?.command?.data?.groups)) {
      return { quotas: [], detectedTier: null };
    }
    const rawStr = JSON.stringify(parsed?.command?.data || {}).toLowerCase();
    const detectedTier = rawStr.includes('ultra')
      ? 'ultra'
      : rawStr.includes('pro')
        ? 'pro'
        : rawStr.includes('free')
          ? 'free'
          : null;
    const out: QuotaInput[] = [];
    for (const g of parsed.command.data.groups) {
      const gName = String(g.name || '').toLowerCase();
      for (const b of g.buckets || []) {
        const id = String(b.id || '').toLowerCase();
        const bName = String(b.name || '').toLowerCase();
        if (!id.includes('weekly') && !bName.includes('weekly')) continue;
        const frac = Number(b.remaining_fraction ?? b.remainingFraction);
        if (!Number.isFinite(frac)) continue;
        const pool: 'gemini' | 'claude' | null =
          id.includes('claude') || gName.includes('claude')
            ? 'claude'
            : id.includes('gemini') || gName.includes('gemini')
              ? 'gemini'
              : null;
        if (!pool) continue;
        const rawReset = b.reset_time || b.resetTime;
        const resetAtMs = rawReset ? Date.parse(rawReset) : null;
        const validReset = resetAtMs && Number.isFinite(resetAtMs) && resetAtMs > 86400_000 ? resetAtMs : null;
        out.push({
          pool,
          source: 'auto',
          remaining_pct: Math.round(frac * 1000) / 10,
          reset_at_ms: validReset,
          observed_at_ms: Date.now(),
          note: `agy CLI 官方自动校准 (${b.id || b.name})`,
        });
      }
    }
    return { quotas: out, detectedTier };
  } catch {
    return { quotas: [], detectedTier: null };
  }
}

let lastHeartbeatMs = 0;

async function runCycle(cfg: CollectorConfig): Promise<void> {
  const sources = getDataSources();
  const state = loadJson<Record<string, number>>(STATE_FILE, {});
  const queued = loadJson<IngestUsageEvent[]>(QUEUE_FILE, []);
  const newlyCollected: IngestUsageEvent[] = [];

  for (const src of sources) {
    for (const file of fs.readdirSync(src.dir).filter((f) => f.endsWith('.db'))) {
      const stateKey = `${src.name}:${file}`;
      const prevIdx = state[stateKey] ?? -1;
      const { events, maxIdx } = scanSingleDb(path.join(src.dir, file), src.name, cfg.timezoneOffsetMinutes, prevIdx);
      if (events.length > 0) newlyCollected.push(...events);
      if (maxIdx > prevIdx) state[stateKey] = maxIdx;
    }
  }

  const codexEvents = scanCodexSessions(cfg.timezoneOffsetMinutes, state);
  if (codexEvents.length > 0) newlyCollected.push(...codexEvents);
  const dshEvents = scanDeepSeekHarnessSessions(cfg.timezoneOffsetMinutes, state);
  if (dshEvents.length > 0) newlyCollected.push(...dshEvents);
  const ccEvents = scanClaudeCodeSessions(cfg.timezoneOffsetMinutes, state);
  if (ccEvents.length > 0) newlyCollected.push(...ccEvents);
  const windApiEvents = scanWindApiTurns(cfg.timezoneOffsetMinutes, state);
  if (windApiEvents.length > 0) newlyCollected.push(...windApiEvents);

  const allPending = [...queued, ...newlyCollected];
  const { quotas, detectedTier } = await probeCliQuotas();
  quotas.push(...await probeCodexQuota());
  const needHeartbeat = Date.now() - lastHeartbeatMs >= 5 * 60_000;
  if (allPending.length === 0 && quotas.length === 0 && !needHeartbeat) return;

  if (allPending.length === 0 && quotas.length === 0 && needHeartbeat) {
    try {
      const resp = await fetch(`${cfg.serverUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.deviceToken}` },
        body: JSON.stringify({ agent_version: 'exe-1.2.1', detected_tier: detectedTier, events: [], quotas: [] }),
      });
      if (resp.ok) lastHeartbeatMs = Date.now();
    } catch {}
    return;
  }

  const batchSize = 200;
  let uploaded = 0;
  let inserted = 0;
  const remaining: IngestUsageEvent[] = [];

  for (let i = 0; i < Math.max(1, Math.ceil(allPending.length / batchSize)); i++) {
    const chunk = allPending.slice(i * batchSize, (i + 1) * batchSize);
    try {
      const resp = await fetch(`${cfg.serverUrl}/api/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.deviceToken}` },
        body: JSON.stringify({
          agent_version: 'exe-1.2.0',
          detected_tier: detectedTier,
          events: chunk,
          quotas: i === 0 ? quotas : [],
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as { inserted?: number };
      uploaded += chunk.length;
      inserted += Number(data.inserted || 0);
      lastHeartbeatMs = Date.now();
    } catch (err: any) {
      console.error(`[AGY] 同步暂缓（将自动离线补传）：${err?.message || err}`);
      remaining.push(...allPending.slice(i * batchSize));
      break;
    }
  }

  saveJson(QUEUE_FILE, remaining);
  if (remaining.length === 0) saveJson(STATE_FILE, state);
  console.log(`[AGY] ${new Date().toLocaleTimeString()} 已同步 ${uploaded} 条（新增 ${inserted} 条，待补传 ${remaining.length} 条）`);
}

async function main() {
  autoDetectWindowsProxy();
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  const args = process.argv.slice(2);
  const isBg = args.includes('--background');

  let cfg = loadJson<Partial<CollectorConfig>>(CONFIG_FILE, {});
  if (!cfg.deviceToken || args.includes('--setup')) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    console.log('===============================================');
    console.log('   LumiAI 共享组成员轻量采集器 (v2.0)');
    console.log('   隐私声明：仅上传纯数值 Token，不读取对话内容');
    console.log('===============================================\n');
    const inputUrl = (await rl.question(`服务地址 (直接回车默认 ${DEFAULT_SERVER}): `)).trim();
    const inputToken = (await rl.question('请粘贴管理员发给你的 Device Token: ')).trim();
    rl.close();

    if (!inputToken) {
      console.error('Device Token 不能为空，请重新运行。');
      process.exit(1);
    }
    cfg = {
      serverUrl: (inputUrl || DEFAULT_SERVER).replace(/\/$/, ''),
      deviceToken: inputToken,
      intervalSec: 30,
      timezoneOffsetMinutes: -new Date().getTimezoneOffset(),
    };
    saveJson(CONFIG_FILE, cfg);
    registerWindowsAutostart();
  }

  const finalCfg: CollectorConfig = {
    serverUrl: (cfg.serverUrl || DEFAULT_SERVER).replace(/\/$/, ''),
    deviceToken: cfg.deviceToken!,
    intervalSec: Number(cfg.intervalSec || 30),
    timezoneOffsetMinutes: Number(cfg.timezoneOffsetMinutes ?? -new Date().getTimezoneOffset()),
  };

  console.log(`[AGY] 已启动实时同步（每 ${finalCfg.intervalSec} 秒）-> ${finalCfg.serverUrl}`);
  await runCycle(finalCfg);

  if (!isBg && process.platform === 'win32') {
    // 首次前台配置并同步完成后，自动在后台静默拉起常驻进程，方便用户直接关闭窗口
    const vbsPath = path.join(CONFIG_DIR, 'start-collector-hidden.vbs');
    if (fs.existsSync(vbsPath)) {
      spawn('wscript.exe', [vbsPath], { detached: true, stdio: 'ignore' }).unref();
      console.log('\n✅ 首次同步已完成，并已转入后台静默运行！你现在可以直接关闭此窗口。');
      setTimeout(() => process.exit(0), 6000);
      return;
    }
  }

  setInterval(() => {
    runCycle(finalCfg).catch(() => {});
  }, finalCfg.intervalSec * 1000);
}

main().catch((e) => {
  console.error('[AGY] 启动异常:', e);
  process.exit(1);
});
