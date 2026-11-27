import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.js';
import { ensureDefaultSeed } from './db.js';
import { createLocalSqliteAdapter } from './local-db.js';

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
const seed = await ensureDefaultSeed(db, process.env.AGY_DEFAULT_DEVICE_TOKEN);

const app = createApp(
  () => db,
  () => ({
    adminKey: process.env.ADMIN_KEY || '',
    viewerKey: process.env.VIEWER_KEY || '',
    deepseekApiKey: process.env.DEEPSEEK_API_KEY || '',
    timezoneOffsetMinutes: Number(process.env.DEFAULT_TIMEZONE_OFFSET_MINUTES || 480),
  })
);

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

const port = Number(process.env.PORT || 3845);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, () => {
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i): i is os.NetworkInterfaceInfo => Boolean(i && i.family === 'IPv4' && !i.internal))
    .map((i) => i.address);

  console.log(`\n[LumiAI] 服务已启动:`);
  console.log(`  电脑端访问: http://127.0.0.1:${port}`);
  if (ips.length) {
    console.log(`  手机局域网: http://${ips[0]}:${port}  (同一 Wi-Fi 下浏览器打开即可添加到主屏幕)`);
  }
  console.log(`  本地数据库: ${dbPath}`);
  if (seed.createdToken) {
    console.log(`  默认设备 Token: ${seed.createdToken}`);
  }
});
