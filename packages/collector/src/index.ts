import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execSync } from 'node:child_process';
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
import { scanPiSessions } from './pi.js';

const execFileAsync = promisify(execFile);

interface CollectorConfig {
  serverUrl: string;
  deviceToken: string;
  intervalSec: number;
  timezoneOffsetMinutes: number;
}

const CONFIG_DIR = process.env.AGY_CONFIG_DIR || path.join(os.homedir(), '.agy-monitor');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const QUEUE_FILE = path.join(CONFIG_DIR, 'queue.json');
const STATE_FILE = path.join(CONFIG_DIR, 'state.json');

function loadConfig(): CollectorConfig {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  let fileCfg: Partial<CollectorConfig> = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8').replace(/^\uFEFF/, ''));
    } catch {
      // ignore malformed config
    }
  }
  return {
    serverUrl: (process.env.AGY_SERVER_URL || fileCfg.serverUrl || 'http://127.0.0.1:3845').replace(/\/$/, ''),
    deviceToken: process.env.AGY_DEVICE_TOKEN || fileCfg.deviceToken || 'agy_local_default_dev_token',
    intervalSec: Number(process.env.AGY_INTERVAL_SEC || fileCfg.intervalSec || 180),
    timezoneOffsetMinutes: Number(process.env.AGY_TZ_OFFSET || fileCfg.timezoneOffsetMinutes || -new Date().getTimezoneOffset()),
  };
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

function loadState(): Record<string, number> {
  if (!fs.existsSync(STATE_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
  } catch {
    return {};
  }
}

function saveState(state: Record<string, number>): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function loadQueue(): IngestUsageEvent[] {
  if (!fs.existsSync(QUEUE_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf-8'));
  } catch {
    return [];
  }
}

function saveQueue(q: IngestUsageEvent[]): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(QUEUE_FILE, JSON.stringify(q));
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
    const hasTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='gen_metadata'")
      .get();
    if (!hasTable) return { events: [], maxIdx: lastMaxIdx };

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
        } catch {
          // fallback to mtime
        }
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
  } catch (err: any) {
    // 正在被 Antigravity 写入锁定时静默跳过，下个周期重试
    if (String(err?.message || '').includes('locked') || String(err?.message || '').includes('busy')) {
      return { events: [], maxIdx: lastMaxIdx };
    }
    return { events: [], maxIdx: lastMaxIdx };
  } finally {
    try {
      db?.close();
    } catch {
      // ignore
    }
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

/** 尝试通过官方 agy CLI 只读查询当前周配额与套餐档位（不接触 Google 凭据；未安装 CLI 时自动跳过） */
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
        const isWeekly = id.includes('weekly') || bName.includes('weekly');
        const is5h = id.includes('5h') || bName.includes('5h') || bName.includes('5 hour') || bName.includes('5-hour');
        if (!isWeekly && !is5h) continue;
        const frac = Number(b.remaining_fraction ?? b.remainingFraction);
        if (!Number.isFinite(frac)) continue;
        const basePool: 'gemini' | 'claude' | null =
          id.includes('claude') || id.includes('3p') || gName.includes('claude')
            ? 'claude'
            : id.includes('gemini') || gName.includes('gemini')
              ? 'gemini'
              : null;
        if (!basePool) continue;
        const pool: 'gemini' | 'claude' | 'gemini_5h' | 'claude_5h' = is5h
          ? basePool === 'gemini'
            ? 'gemini_5h'
            : 'claude_5h'
          : basePool;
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

function autoDetectProxy(): void {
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

let lastHeartbeatMs = 0;

async function runCycle(cfg: CollectorConfig, fullRescan = false): Promise<void> {
  autoDetectProxy();
  const sources = getDataSources();
  const state = fullRescan ? {} : loadState();
  const queued = loadQueue();
  const newlyCollected: IngestUsageEvent[] = [];

  for (const src of sources) {
    const files = fs.readdirSync(src.dir).filter((f) => f.endsWith('.db'));
    for (const file of files) {
      const fullPath = path.join(src.dir, file);
      const stateKey = `${src.name}:${file}`;
      const prevIdx = state[stateKey] ?? -1;
      const { events, maxIdx } = scanSingleDb(fullPath, src.name, cfg.timezoneOffsetMinutes, prevIdx);
      if (events.length > 0) {
        newlyCollected.push(...events);
      }
      if (maxIdx > prevIdx) {
        state[stateKey] = maxIdx;
      }
    }
  }

  // 同步扫描本机 ~/.codex 与 ~/.dsh (DeepSeek Harness) 会话日志
  const codexEvents = scanCodexSessions(cfg.timezoneOffsetMinutes, state);
  if (codexEvents.length > 0) newlyCollected.push(...codexEvents);
  const dshEvents = scanDeepSeekHarnessSessions(cfg.timezoneOffsetMinutes, state);
  if (dshEvents.length > 0) newlyCollected.push(...dshEvents);
  const ccEvents = scanClaudeCodeSessions(cfg.timezoneOffsetMinutes, state);
  if (ccEvents.length > 0) newlyCollected.push(...ccEvents);
  const windApiEvents = scanWindApiTurns(cfg.timezoneOffsetMinutes, state);
  if (windApiEvents.length > 0) newlyCollected.push(...windApiEvents);
  const piScan = scanPiSessions(cfg.timezoneOffsetMinutes, state);
  if (piScan.events.length > 0) newlyCollected.push(...piScan.events);

  const dedupMap = new Map<string, IngestUsageEvent>();
  for (const ev of queued) dedupMap.set(ev.event_key, ev);
  for (const ev of newlyCollected) dedupMap.set(ev.event_key, ev);
  const allPending = Array.from(dedupMap.values());
  let { quotas, detectedTier } = await probeCliQuotas();
  if (piScan.quotas.length > 0) {
    quotas = [...quotas, ...piScan.quotas];
  }
  const localMirrorUrl = 'http://127.0.0.1:3845';
  if (cfg.serverUrl !== localMirrorUrl && quotas.length === 0) {
    try {
      const localResp = await fetch(`${localMirrorUrl}/api/dashboard?platform=all&range=today`, {
        signal: AbortSignal.timeout(5_000),
      });
      if (localResp.ok) {
        const localData = (await localResp.json()) as any;
        if (!detectedTier && localData?.plan?.tier) {
          detectedTier = String(localData.plan.tier).toLowerCase();
        }
        for (const q of [
          localData?.quotas?.gemini,
          localData?.quotas?.claude,
          localData?.quotas_5h?.gemini,
          localData?.quotas_5h?.claude,
        ]) {
          if (q && typeof q.remaining_pct === 'number' && q.pool) {
            quotas.push({
              pool: q.pool,
              source: q.source || 'auto',
              remaining_pct: q.remaining_pct,
              reset_at_ms: q.reset_at_ms ?? null,
              observed_at_ms: q.observed_at_ms || Date.now(),
              note: 'synced from local LumiAI',
            });
          }
        }
      }
    } catch {
      // ignore if local LumiAI is not running
    }
  }
  quotas.push(...await probeCodexQuota());
  const needHeartbeat = Date.now() - lastHeartbeatMs >= 15 * 60_000;

  if (allPending.length === 0 && quotas.length === 0 && !needHeartbeat) {
    return;
  }

  if (allPending.length === 0 && quotas.length === 0 && needHeartbeat) {
    try {
      const resp = await fetch(`${cfg.serverUrl}/api/ingest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.deviceToken}`,
        },
        body: JSON.stringify({ agent_version: '1.2.1', detected_tier: detectedTier, events: [], quotas: [] }),
        signal: AbortSignal.timeout(20_000),
      });
      if (resp.ok) lastHeartbeatMs = Date.now();
    } catch {
      // ignore transient heartbeat failure
    }
    return;
  }

  // 若主目标为云端且本机 127.0.0.1:3845 同时运行，静默镜像同步一份到本机 LumiAI，
  // 保证 Wind 内的「查询用量 -> Lumi」与总览实时同步 Antigravity / Codex / 电脑端 DeepSeek。
  const batchSize = 200;
  if (cfg.serverUrl !== localMirrorUrl && (allPending.length > 0 || quotas.length > 0)) {
    const localToken = process.env.AGY_LOCAL_DEVICE_TOKEN || 'agy_local_default_dev_token';
    let localSynced = 0;
    for (let i = 0; i < Math.max(1, Math.ceil(allPending.length / batchSize)); i++) {
      const chunk = allPending.slice(i * batchSize, (i + 1) * batchSize);
      const sendQuotas = i === 0 ? quotas : [];
      try {
        const resp = await fetch(`${localMirrorUrl}/api/ingest`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${localToken}`,
          },
          body: JSON.stringify({
            agent_version: '1.2.1',
            detected_tier: detectedTier,
            events: chunk,
            quotas: sendQuotas,
          }),
        });
        if (resp.ok) localSynced += chunk.length;
        else break;
      } catch {
        break;
      }
    }
    if (localSynced > 0 || quotas.length > 0) {
      console.log(
        `[AGY Collector] 本机镜像 (${localMirrorUrl}) 已同步 ${localSynced} 条事件，配额 ${quotas.length} 条。`,
      );
    }
  }

  // 保护旧版远端服务端：若远端 /api/health 未声明支持 pi 平台，则暂不向远端发送 pi 事件（避免被旧版 sanitizePlatform 误归为 antigravity）
  let remotePending = allPending;
  let remoteQuotas = quotas;
  if (cfg.serverUrl !== localMirrorUrl && allPending.some((e) => e.platform === 'pi')) {
    let remoteSupportsPi = false;
    try {
      const hResp = await fetch(`${cfg.serverUrl}/api/health`, { signal: AbortSignal.timeout(5_000) });
      if (hResp.ok) {
        const hData = (await hResp.json()) as { platforms?: string[] };
        remoteSupportsPi = Array.isArray(hData.platforms) && hData.platforms.includes('pi');
      }
    } catch {
      remoteSupportsPi = false;
    }
    if (!remoteSupportsPi) {
      remotePending = allPending.filter((e) => e.platform !== 'pi');
      remoteQuotas = quotas.filter((q) => q.pool !== 'pi_gemini');
    }
  }

  // 分批上传（云端 D1 逐条写入，每批 40 条避免超过 Workers 请求超时）
  const cloudBatchSize = cfg.serverUrl === localMirrorUrl ? 200 : 40;
  let uploadedCount = 0;
  let insertedTotal = 0;
  const remaining: IngestUsageEvent[] = [];

  for (let i = 0; i < Math.max(1, Math.ceil(remotePending.length / cloudBatchSize)); i++) {
    const chunk = remotePending.slice(i * cloudBatchSize, (i + 1) * cloudBatchSize);
    const sendQuotas = i === 0 ? remoteQuotas : [];
    if (chunk.length === 0 && sendQuotas.length === 0) continue;
    try {
      const resp = await fetch(`${cfg.serverUrl}/api/ingest`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.deviceToken}`,
        },
        body: JSON.stringify({
          agent_version: '1.3.0',
          detected_tier: detectedTier,
          events: chunk,
          quotas: sendQuotas,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}: ${await resp.text()}`);
      }
      const data = (await resp.json()) as { inserted?: number };
      uploadedCount += chunk.length;
      insertedTotal += Number(data.inserted || 0);
      lastHeartbeatMs = Date.now();
    } catch (err: any) {
      console.error(`[AGY Collector] 上报失败，已暂存本地离线队列等待重试:`, err?.message || err);
      remaining.push(...remotePending.slice(i * cloudBatchSize));
      break;
    }
  }

  saveQueue(remaining);
  if (remaining.length === 0) {
    saveState(state);
  }
  console.log(
    `[AGY Collector] ${new Date().toLocaleTimeString()} 扫描完成：发送 ${uploadedCount} 条，新增入库 ${insertedTotal} 条，自动配额 ${quotas.length} 条，待重试队列 ${remaining.length} 条。`
  );
}

const args = process.argv.slice(2);
const runOnce = args.includes('--once');
const fullRescan = args.includes('--rescan');
const cfg = loadConfig();

console.log(`[AGY Collector] 目标服务: ${cfg.serverUrl} | 周期: ${cfg.intervalSec}s | 配置目录: ${CONFIG_DIR}`);
await runCycle(cfg, fullRescan);

if (!runOnce) {
  setInterval(() => {
    runCycle(cfg, false).catch((err) => console.error('[AGY Collector] 周期异常:', err));
  }, cfg.intervalSec * 1000);
}
