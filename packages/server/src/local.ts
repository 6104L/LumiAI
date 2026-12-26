import {openUsageMirror} from './usage-mirror.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.js';
import { ensureDefaultSeed } from './db.js';
import { createLocalSqliteAdapter } from './local-db.js';
import { ensurePerksTableAndSeed, scanLivePerks } from './perks.js';
import type { PiOAuthHealth } from '@agy-monitor/shared';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..', '..');
const dataDir = process.env.AGY_DATA_DIR || path.join(rootDir, 'data');
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, 'agy-monitor.db');
const migrationSql = fs.readFileSync(path.join(rootDir, 'migrations', '0001_init.sql'), 'utf-8');

const db = await createLocalSqliteAdapter(dbPath);
await db.exec(migrationSql);
// 应用 0002 多平台与细分模型迁移（幂等）
const cols = await db.all<{ name: string }>('PRAGMA table_info(usage_events)');
if (!cols.some((c) => c.name === 'platform')) {
  const m2 = fs.readFileSync(path.join(rootDir, 'migrations', '0002_platforms_and_models.sql'), 'utf-8');
  await db.exec(m2);
}
const memCols = await db.all<{ name: string }>('PRAGMA table_info(members)');
if (!memCols.some((c) => c.name === 'plan_tier')) {
  const m3 = fs.readFileSync(path.join(rootDir, 'migrations', '0003_tier_and_admin_view.sql'), 'utf-8');
  await db.exec(m3);
}
const m4 = fs.readFileSync(path.join(rootDir, 'migrations', '0004_multi_ai_platforms.sql'), 'utf-8');
await db.exec(m4);
const m5 = fs.readFileSync(path.join(rootDir, 'migrations', '0005_deepseek_balance.sql'), 'utf-8');
await db.exec(m5);
const m6 = fs.readFileSync(path.join(rootDir, 'migrations', '0006_cn_models.sql'), 'utf-8');
await db.exec(m6);
const m7 = fs.readFileSync(path.join(rootDir, 'migrations', '0007_platform_prefs_connectors_alerts.sql'), 'utf-8');
await db.exec(m7);
const m8 = fs.readFileSync(path.join(rootDir, 'migrations', '0008_extra_ai_platforms.sql'), 'utf-8');
await db.exec(m8);
const m9 = fs.readFileSync(path.join(rootDir, 'migrations', '0009_perf_indexes.sql'), 'utf-8');
await db.exec(m9);
await db.exec(fs.readFileSync(path.join(rootDir,'migrations','0010_usage_context.sql'),'utf8'));
const seed = await ensureDefaultSeed(db, process.env.AGY_DEFAULT_DEVICE_TOKEN);
await ensurePerksTableAndSeed(db);

function readLocalPiOAuthHealth(): PiOAuthHealth | undefined {
  const authPath = path.join(os.homedir(), '.pi', 'agent', 'auth.json');
  try {
    if (!fs.existsSync(authPath)) {
      return { connected: false, days_left: null, updated_at_ms: null, needs_relogin_soon: false };
    }
    const raw = JSON.parse(fs.readFileSync(authPath, 'utf-8'));
    const entry = raw?.['google-ai-ultra'];
    if (!entry || typeof entry !== 'object') {
      return { connected: false, days_left: null, updated_at_ms: null, needs_relogin_soon: false };
    }
    const stat = fs.statSync(authPath);
    // Google AI Ultra refresh token 7 天过期：按文件最近授权/刷新时间估算剩余天数
    const updatedAtMs = Math.floor(stat.mtimeMs);
    const sevenDaysMs = 7 * 86400_000;
    const elapsedMs = Math.max(0, Date.now() - updatedAtMs);
    const daysLeft = Math.max(0, Math.round(((sevenDaysMs - elapsedMs) / 86400_000) * 10) / 10);
    return {
      connected: true,
      days_left: daysLeft,
      updated_at_ms: updatedAtMs,
      needs_relogin_soon: daysLeft <= 1.2,
    };
  } catch {
    return undefined;
  }
}

const grok = openUsageMirror(dbPath);
const app = createApp(
  () => db,
  () => ({
    metering: true, grok,
    adminKey: process.env.ADMIN_KEY || '',
    viewerKey: process.env.VIEWER_KEY || '',
    deepseekApiKey: process.env.DEEPSEEK_API_KEY || '',
    timezoneOffsetMinutes: Number(process.env.DEFAULT_TIMEZONE_OFFSET_MINUTES || 480),
    getPiOAuthHealth: readLocalPiOAuthHealth,
  })
);

const port = Number(process.env.PORT || 3845);
const collectorEntry = path.join(rootDir, 'packages', 'collector', 'src', 'index.ts');
const tsxBin = path.join(rootDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
let collectInFlight: Promise<boolean> | undefined;
let lastCollectAt = 0;
let collectedAtMs = 0;

function runLocalIncrementalCollect(force = false): Promise<boolean> {
  if (collectInFlight) return collectInFlight;

  const now = Date.now();
  const cooldownMs = force ? 3_000 : 8_000;
  if (now - lastCollectAt < cooldownMs || !fs.existsSync(collectorEntry)) {
    return Promise.resolve(false);
  }

  lastCollectAt = now;
  const env = {
    ...process.env,
    AGY_SERVER_URL: `http://127.0.0.1:${port}`,
    AGY_DEVICE_TOKEN: process.env.AGY_DEFAULT_DEVICE_TOKEN || 'agy_local_default_dev_token',
    AGY_CONFIG_DIR: path.join(dataDir, 'local-collector-state'),
  };
  collectInFlight = new Promise<boolean>((resolve) => {
    execFile(
      process.platform === 'win32' ? 'cmd.exe' : tsxBin,
      process.platform === 'win32'
        ? ['/c', tsxBin, collectorEntry, '--once']
        : [collectorEntry, '--once'],
      { cwd: rootDir, env, timeout: 60_000, windowsHide: true },
      (error) => {
        if (!error) collectedAtMs = Date.now();
        resolve(!error);
      },
    );
  }).catch(() => false).finally(() => {
    collectInFlight = undefined;
  });
  return collectInFlight;
}

app.post('/api/refresh', async (c) => {
  const viewerKey = process.env.VIEWER_KEY;
  if (viewerKey) {
    const key = c.req.header('x-viewer-key');
    if (!key || (key !== viewerKey && key !== process.env.ADMIN_KEY)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
  }

  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<boolean>((resolve) => {
    timeout = setTimeout(resolve, 8_000, false);
  });
  try {
    const triggered = await Promise.race([
      runLocalIncrementalCollect(c.req.query('force') === '1'),
      deadline,
    ]);
    return c.json({ ok: true, triggered, collectedAtMs });
  } finally {
    clearTimeout(timeout);
  }
});

// 托管构建好的双端 PWA 静态前端
const webDistDir = path.join(rootDir, 'packages', 'web', 'dist');
if (fs.existsSync(webDistDir)) {
  app.use('/*', serveStatic({ root: path.relative(process.cwd(), webDistDir) || './packages/web/dist' }));
  app.get('*', (c) => {
    const indexHtml = fs.readFileSync(path.join(webDistDir, 'index.html'), 'utf-8');
    return c.html(indexHtml);
  });
} else {
  app.get('/', (c) =>
    c.text('LumiAI API Server is running. Run `npm run build:web` or `npm run dev:web` to view the dashboard.')
  );
}

serve({ fetch: app.fetch, port, hostname: process.env.AGY_HOST || '0.0.0.0' }, () => {
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => Boolean(i && i.family === 'IPv4' && !i.internal))
    .map((i) => i.address);

  console.log(`\n[LumiAI] 服务已启动:`);
  console.log(`  电脑端访问: http://127.0.0.1:${port}`);
  if (ips.length && !process.env.AGY_HOST) {
    console.log(`  手机局域网: http://${ips[0]}:${port}  (同一 Wi-Fi 下浏览器打开即可添加到主屏幕)`);
  }
  console.log(`  本地数据库: ${dbPath}`);
  if (seed.createdToken) {
    console.log(`  默认设备 Token: ${seed.createdToken}`);
  }

  // 内置定时增量采集：每 90 秒自动扫描本机 Antigravity (含 WindData) / Pi / Codex / 电脑端 DeepSeek (Wind API) / Claude Code / DSH
  setTimeout(runLocalIncrementalCollect, 4_000);
  setInterval(runLocalIncrementalCollect, 90_000);

  // 内置 AI 独立额度 & 薅羊毛雷达巡检：启动 20 秒后首检，之后每 6 小时自动巡检一次
  const runPerkScan = () => {
    scanLivePerks(db).catch(() => {});
  };
  setTimeout(runPerkScan, 20_000);
  setInterval(runPerkScan, 6 * 3600_000);
});
