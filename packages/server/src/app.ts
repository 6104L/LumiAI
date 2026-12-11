import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  DEFAULT_PRICING,
  PLATFORM_META,
  PLAN_TIER_META,
  calculateCostUsd,
  formatResetCountdown,
  formatTokens,
  normalizeModel,
  resolveMemberPlanTier,
  toLocalDateString,
  type AlertConfig,
  type DashboardResponse,
  type FreeQuotaPoolView,
  type HeatmapDay,
  type IngestUsageEvent,
  type MemberBreakdownSegment,
  type MemberSummary,
  type ModelBreakdownItem,
  type ModelPricing,
  type PlanTierSetting,
  type PlatformFilter,
  type PlatformKey,
  type PlatformSummaryItem,
  type PlatformTabsConfig,
  type PiOAuthHealth,
  type PoolQuotaView,
  type ProvenanceTag,
  type QuotaInput,
  type QuotaPoolKey,
  type RangeKey,
} from '@agy-monitor/shared';
import { randomToken, sha256Hex, type DbAdapter } from './db.js';
import {
  dispatchWebhookMessage,
  evaluateAndSendAlerts,
  getOrRefreshOpenRouterFreeQuota,
  syncAllConnectors,
  syncSingleConnector,
  toConnectorView,
  type ConnectorRow,
} from './connectors.js';
import {
  ensurePerksTableAndSeed,
  listPerks,
  sanitizePerkCategory,
  sanitizePerkStatus,
  scanLivePerks,
} from './perks.js';

export interface AppConfig {
  adminKey: string;
  viewerKey?: string;
  deepseekApiKey?: string;
  timezoneOffsetMinutes: number;
  getPiOAuthHealth?: () => PiOAuthHealth | undefined;
}

/** 调用 DeepSeek 官方只读余额接口，并将余额减少差值自动记账为 DeepSeek 消耗 */
export async function syncDeepSeekBalance(
  db: DbAdapter,
  apiKey: string,
  tzOffsetMinutes = 480
): Promise<{
  ok: boolean;
  currency?: string;
  total_balance?: number;
  granted_balance?: number;
  topped_up_balance?: number;
  delta_spent_usd?: number;
  error?: string;
}> {
  if (!apiKey) return { ok: false, error: '未配置 DEEPSEEK_API_KEY' };
  const resp = await fetch('https://api.deepseek.com/user/balance', {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
  });
  if (!resp.ok) return { ok: false, error: `DeepSeek API HTTP ${resp.status}` };
  const json = (await resp.json()) as {
    is_available?: boolean;
    balance_infos?: Array<{
      currency: string;
      total_balance: string;
      granted_balance: string;
      topped_up_balance: string;
    }>;
  };
  const info =
    json.balance_infos?.find((b) => b.currency === 'CNY') ||
    json.balance_infos?.[0];
  if (!info) return { ok: false, error: '未返回余额信息' };

  const currency = info.currency || 'CNY';
  const totalBal = Number(info.total_balance || 0);
  const grantedBal = Number(info.granted_balance || 0);
  const toppedBal = Number(info.topped_up_balance || 0);
  const now = Date.now();

  const prev = await db.first<{ currency: string; total_balance: number; observed_at_ms: number }>(
    `SELECT currency, total_balance, observed_at_ms FROM api_balances WHERE provider = 'deepseek' ORDER BY observed_at_ms DESC LIMIT 1`
  );

  await db.run(
    `INSERT INTO api_balances (provider, currency, total_balance, granted_balance, topped_up_balance, is_available, observed_at_ms)
     VALUES ('deepseek', ?, ?, ?, ?, ?, ?)`,
    [currency, totalBal, grantedBal, toppedBal, json.is_available ? 1 : 0, now]
  );

  let deltaSpentUsd = 0;
  // 若同币种且余额减少（排除充值导致余额增加），自动将差值记为一笔 DeepSeek 消耗
  if (prev && prev.currency === currency && Number(prev.total_balance) > totalBal + 0.0001) {
    const spentNative = Number(prev.total_balance) - totalBal;
    const fxRate = currency === 'CNY' ? 7.2 : 1.0;
    deltaSpentUsd = Math.round((spentNative / fxRate) * 1000000) / 1000000;
    // 按 DeepSeek V3 综合均价估算等效 Tokens（约 $0.60 / 1M tokens），保证热力图与占比正常显示
    const estTokens = Math.max(100, Math.round((deltaSpentUsd / 0.6) * 1_000_000));
    const estIn = Math.round(estTokens * 0.7);
    const estOut = Math.max(1, estTokens - estIn);
    await db.run(
      `INSERT OR IGNORE INTO usage_events
        (event_key, member_id, device_id, occurred_at_ms, local_date, platform, model_id, model_display, provider,
         input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, thinking_tokens, cost_usd, source)
       VALUES (?, 'owner', 'deepseek_api', ?, ?, 'deepseek', 'deepseek-v3', 'DeepSeek API', 'deepseek', ?, 0, 0, ?, 0, ?, 'api_balance')`,
      [`ds_bal_${now}`, now, toLocalDateString(now, tzOffsetMinutes), estIn, estOut, deltaSpentUsd]
    );
  }

  return {
    ok: true,
    currency,
    total_balance: totalBal,
    granted_balance: grantedBal,
    topped_up_balance: toppedBal,
    delta_spent_usd: deltaSpentUsd,
  };
}

const VALID_PLATFORMS: PlatformKey[] = [
  'antigravity',
  'pi',
  'claude_code',
  'claude',
  'codex',
  'chatgpt',
  'deepseek',
  'gemini',
  'ai_studio',
  'qwen',
  'kimi',
  'zhipu',
  'doubao',
  'minimax',
  'hunyuan',
  'grok',
  'mimo',
  'mistral',
  'ernie',
];

function sanitizePlatform(p?: string | null): PlatformKey {
  if (p && (VALID_PLATFORMS as string[]).includes(p)) return p as PlatformKey;
  return 'antigravity';
}

function sanitizePlatformFilter(p?: string | null): PlatformFilter {
  if (p === 'all') return 'all';
  if (p && (VALID_PLATFORMS as string[]).includes(p)) return p as PlatformKey;
  return 'antigravity';
}

function getDateRangeBounds(
  range: RangeKey,
  tzOffsetMin: number,
  dateParam?: string | null
): { startDate: string | null; endDate: string | null; today: string; selectedDate: string } {
  const now = Date.now();
  const today = toLocalDateString(now, tzOffsetMin);
  if (range === 'day') {
    const valid = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : today;
    return { startDate: valid, endDate: valid, today, selectedDate: valid };
  }
  if (range === 'today') return { startDate: today, endDate: today, today, selectedDate: today };
  if (range === '7d') return { startDate: toLocalDateString(now - 6 * 86400_000, tzOffsetMin), endDate: null, today, selectedDate: today };
  if (range === '30d') return { startDate: toLocalDateString(now - 29 * 86400_000, tzOffsetMin), endDate: null, today, selectedDate: today };
  return { startDate: null, endDate: null, today, selectedDate: today };
}

function parseYmdUtcMs(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

function addDaysYmd(ymd: string, delta: number): string {
  const ms = parseYmdUtcMs(ymd) + delta * 86400_000;
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function isoDayOfWeek(ymd: string): number {
  const day = new Date(parseYmdUtcMs(ymd)).getUTCDay();
  return day === 0 ? 7 : day;
}

export function createApp(getDb: (c: any) => DbAdapter, getConfig: (c: any) => AppConfig) {
  const app = new Hono();
  app.use('/api/*', cors());

  // 轻量内存缓存（30s TTL，任何写入立即失效，大幅减少 Cloudflare D1 读取行数）
  const dashboardCache = new Map<string, { ts: number; data: DashboardResponse }>();
  let pricingCache: { ts: number; data: Record<string, ModelPricing> } | null = null;
  const CACHE_TTL_MS = 30_000;

  function invalidateCaches() {
    dashboardCache.clear();
    pricingCache = null;
  }

  function isAdminRequest(c: any, cfg: AppConfig): boolean {
    const key = c.req.header('x-admin-key') || c.req.query('admin_key') || '';
    if (!cfg.adminKey) return true;
    return key === cfg.adminKey;
  }

  function hasReadAccess(c: any, cfg: AppConfig): boolean {
    if (!cfg.viewerKey) return true;
    const authHeader = String(c.req.header('authorization') || '');
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const key =
      c.req.header('x-viewer-key') ||
      c.req.header('x-admin-key') ||
      bearer ||
      c.req.query('viewer_key') ||
      '';
    return key === cfg.viewerKey || key === cfg.adminKey;
  }

  async function loadPricingMap(db: DbAdapter): Promise<Record<string, ModelPricing>> {
    if (pricingCache && Date.now() - pricingCache.ts < 5 * 60_000) {
      return pricingCache.data;
    }
    const rows = await db.all<ModelPricing>('SELECT * FROM model_pricing');
    const map: Record<string, ModelPricing> = { ...DEFAULT_PRICING };
    for (const r of rows) {
      map[r.model_id] = {
        ...r,
        input_per_m: Number(r.input_per_m),
        cache_read_per_m: Number(r.cache_read_per_m),
        cache_write_per_m: Number(r.cache_write_per_m || 0),
        output_per_m: Number(r.output_per_m),
      };
    }
    pricingCache = { ts: Date.now(), data: map };
    return map;
  }

  app.get('/api/health', (c) => c.json({ ok: true, ts: Date.now(), platforms: VALID_PLATFORMS }));

  // DeepSeek 官方 API 余额手动立即同步接口（管理员）
  app.post('/api/deepseek/sync', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    if (!cfg.deepseekApiKey) {
      return c.json({ ok: false, error: '服务端尚未配置 DEEPSEEK_API_KEY' }, 400);
    }
    const res = await syncDeepSeekBalance(db, cfg.deepseekApiKey, cfg.timezoneOffsetMinutes);
    return c.json(res, res.ok ? 200 : 502);
  });

  app.post('/api/auth/verify', async (c) => {
    const cfg = getConfig(c);
    const body = await c.req.json().catch(() => ({}));
    const key = String(body.key || '');
    const isAdmin = !cfg.adminKey || key === cfg.adminKey;
    const canView = !cfg.viewerKey || key === cfg.viewerKey || isAdmin;
    return c.json({ ok: canView, is_admin: isAdmin, requires_viewer_key: Boolean(cfg.viewerKey) });
  });

  // 1. 采集器与外部脚本通用幂等上报接口（支持 antigravity / gemini / ai_studio）
  app.post('/api/ingest', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    const auth = c.req.header('authorization') || '';
    const rawToken =
      (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '') ||
      String(c.req.header('x-device-token') || '').trim() ||
      String(c.req.query('device_token') || '').trim();
    if (!rawToken) return c.json({ error: 'Missing Bearer device token' }, 401);

    const tokenHash = await sha256Hex(rawToken);
    const device = await db.first<{ id: string; member_id: string; is_active: number }>(
      'SELECT id, member_id, is_active FROM devices WHERE token_hash = ?',
      [tokenHash]
    );
    if (!device || !device.is_active) {
      return c.json({ error: 'Invalid or inactive device token' }, 401);
    }

    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ error: 'Invalid JSON body' }, 400);

    const events: IngestUsageEvent[] = Array.isArray(body.events) ? body.events : [];
    const quotas: QuotaInput[] = Array.isArray(body.quotas) ? body.quotas : [];
    const pricingMap = await loadPricingMap(db);
    const now = Date.now();

    let inserted = 0;
    for (const ev of events) {
      if (!ev || !ev.event_key) continue;
      const rawId = String(ev.model_id || '').trim();
      const customPricing = pricingMap[rawId];
      const norm = customPricing
        ? { model_id: customPricing.model_id, display_name: customPricing.display_name, provider: customPricing.provider }
        : normalizeModel(ev.model_id, ev.model_display);
      const pricing =
        pricingMap[norm.model_id] ||
        (norm.provider === 'claude'
          ? pricingMap['claude-series']
          : norm.provider === 'openai'
            ? pricingMap['openai-other']
            : norm.provider === 'deepseek'
              ? pricingMap['deepseek-v3']
              : pricingMap['gemini-other']) ||
        DEFAULT_PRICING['gemini-other'];

      const inputTokens = Math.max(0, Math.floor(Number(ev.input_tokens || 0)));
      const cacheReadTokens = Math.max(0, Math.floor(Number(ev.cache_read_tokens || 0)));
      const cacheWriteTokens = Math.max(0, Math.floor(Number(ev.cache_write_tokens || 0)));
      const outputTokens = Math.max(0, Math.floor(Number(ev.output_tokens || 0)));
      const thinkingTokens = Math.max(0, Math.floor(Number(ev.thinking_tokens || 0)));
      if (inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens <= 0) continue;

      const rawOccurredAtMs = Number(ev.occurred_at_ms || now);
      const maxAllowedMs = now + 3600_000;
      const occurredAtMs =
        Number.isFinite(rawOccurredAtMs) && rawOccurredAtMs >= 1577836800_000 && rawOccurredAtMs <= maxAllowedMs
          ? rawOccurredAtMs
          : now;
      const ingestToday = toLocalDateString(now, cfg.timezoneOffsetMinutes);
      const rawLocalDate =
        typeof ev.local_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.local_date)
          ? ev.local_date
          : toLocalDateString(occurredAtMs, cfg.timezoneOffsetMinutes);
      const localDate = rawLocalDate > ingestToday ? ingestToday : rawLocalDate;
      const platform = sanitizePlatform(ev.platform);
      const costUsd = calculateCostUsd(
        { input: inputTokens, cacheRead: cacheReadTokens, cacheWrite: cacheWriteTokens, output: outputTokens },
        pricing
      );

      const res = await db.run(
        `INSERT OR IGNORE INTO usage_events
          (event_key, member_id, device_id, occurred_at_ms, local_date, platform, model_id, model_display, provider,
           input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, thinking_tokens, cost_usd, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          ev.event_key,
          device.member_id,
          device.id,
          occurredAtMs,
          localDate,
          platform,
          norm.model_id,
          pricing.display_name || norm.display_name,
          norm.provider,
          inputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          outputTokens,
          thinkingTokens,
          costUsd,
          ev.source || 'core',
        ]
      );
      inserted += res.changes;
    }

    let quotaSaved = 0;
    const validPools = new Set<QuotaPoolKey>(['gemini', 'claude', 'gemini_5h', 'claude_5h', 'pi_gemini', 'codex', 'codex_5h']);
    for (const q of quotas) {
      if (!q || !validPools.has(q.pool)) continue;
      const codex = q.pool === 'codex' || q.pool === 'codex_5h';
      if (codex && (!Number.isFinite(q.remaining_pct) || q.remaining_pct < 0 || q.remaining_pct > 100 ||
          !Number.isSafeInteger(q.reset_at_ms) || Number(q.reset_at_ms) <= now ||
          !Number.isSafeInteger(q.observed_at_ms) || Number(q.observed_at_ms) > now + 60000)) continue;
      const pct = Math.max(0, Math.min(100, Number(q.remaining_pct)));
      const latest = await db.first<{ remaining_pct: number; reset_at_ms: number | null; observed_at_ms: number; weekly_budget_usd: number }>(
        'SELECT remaining_pct, reset_at_ms, observed_at_ms, weekly_budget_usd FROM quota_snapshots WHERE pool = ? ORDER BY observed_at_ms DESC LIMIT 1',
        [q.pool]
      );
      if (codex && latest && Number(latest.observed_at_ms) >= Number(q.observed_at_ms)) continue;
      const sameReading = !codex &&
        latest &&
        Math.abs(Number(latest.remaining_pct) - pct) < 0.05 &&
        Number(latest.reset_at_ms || 0) === Number(q.reset_at_ms || 0) &&
        now - Number(latest.observed_at_ms) < 10 * 60_000;
      if (!sameReading) {
        const defaultBudget = q.pool === 'pi_gemini' ? 100 : q.pool.startsWith('gemini') ? 250 : 100;
        await db.run(
          `INSERT INTO quota_snapshots (pool, source, remaining_pct, weekly_budget_usd, reset_at_ms, observed_at_ms, note)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            q.pool,
            q.source || 'auto',
            pct,
            codex ? 0 : Number(q.weekly_budget_usd || latest?.weekly_budget_usd || defaultBudget),
            q.reset_at_ms ?? null,
            q.observed_at_ms || now,
            q.note || '自动采集',
          ]
        );
        quotaSaved++;
      }
    }

    const detectedTier = body.detected_tier ? String(body.detected_tier).toLowerCase() : null;
    if (detectedTier) {
      await db.run('UPDATE devices SET last_seen_at_ms = ?, agent_version = ?, detected_tier = ? WHERE id = ?', [
        now,
        String(body.agent_version || '1.2.0'),
        detectedTier,
        device.id,
      ]);
    } else {
      await db.run('UPDATE devices SET last_seen_at_ms = ?, agent_version = ? WHERE id = ?', [
        now,
        String(body.agent_version || '1.2.0'),
        device.id,
      ]);
    }

    if (inserted > 0 || quotaSaved > 0) invalidateCaches();
    return c.json({ ok: true, inserted, total_received: events.length, quota_saved: quotaSaved });
  });

  // 1.5 前端快捷记录 Gemini / AI Studio / Antigravity 用量（管理员可用）
  app.post('/api/manual-usage', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);

    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ error: 'Invalid JSON' }, 400);

    const platform = sanitizePlatform(body.platform);
    const memberId = String(body.member_id || 'owner');
    const pricingMap = await loadPricingMap(db);
    const rawModelId = String(body.model_id || 'gemini-3-1-pro').trim();
    const norm = pricingMap[rawModelId]
      ? {
          model_id: pricingMap[rawModelId].model_id,
          display_name: pricingMap[rawModelId].display_name,
          provider: pricingMap[rawModelId].provider,
        }
      : normalizeModel(rawModelId, String(body.model_display || ''));
    const pricing = pricingMap[norm.model_id] || DEFAULT_PRICING['gemini-other'];

    const inputTokens = Math.max(0, Math.floor(Number(body.input_tokens || 0)));
    const cacheReadTokens = Math.max(0, Math.floor(Number(body.cache_read_tokens || 0)));
    const outputTokens = Math.max(0, Math.floor(Number(body.output_tokens || 0)));
    const customCost = body.cost_usd !== undefined && body.cost_usd !== '' && body.cost_usd !== null ? Number(body.cost_usd) : null;

    if (inputTokens + cacheReadTokens + outputTokens <= 0 && (!customCost || customCost <= 0)) {
      return c.json({ error: '请至少填写 Tokens 或花费金额' }, 400);
    }

    const now = Date.now();
    const localDate = String(body.local_date || toLocalDateString(now, cfg.timezoneOffsetMinutes));
    const costUsd =
      customCost !== null && Number.isFinite(customCost) && customCost >= 0
        ? customCost
        : calculateCostUsd({ input: inputTokens, cacheRead: cacheReadTokens, output: outputTokens }, pricing);
    const eventKey = `manual_${platform}_${now}_${Math.random().toString(36).slice(2, 8)}`;

    await db.run(
      `INSERT INTO usage_events
        (event_key, member_id, device_id, occurred_at_ms, local_date, platform, model_id, model_display, provider,
         input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, thinking_tokens, cost_usd, source)
       VALUES (?, ?, 'manual_web', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, 'manual')`,
      [
        eventKey,
        memberId,
        now,
        localDate,
        platform,
        norm.model_id,
        pricing.display_name || norm.display_name,
        norm.provider,
        inputTokens,
        cacheReadTokens,
        outputTokens,
        costUsd,
      ]
    );
    invalidateCaches();
    return c.json({ ok: true, event_key: eventKey, cost_usd: costUsd });
  });

  // 1.6 管理员批量一键导入接口（Google Takeout / CSV 等，前端本地脱敏后仅上传纯数值，严格幂等去重）
  app.post('/api/import-batch', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);

    const body = await c.req.json().catch(() => null);
    if (!body || !Array.isArray(body.events)) return c.json({ error: 'Invalid events array' }, 400);

    const memberId = String(body.member_id || 'owner');
    const pricingMap = await loadPricingMap(db);
    const now = Date.now();
    let inserted = 0;

    for (const ev of body.events.slice(0, 500)) {
      if (!ev || !ev.event_key) continue;
      const platform = sanitizePlatform(ev.platform || 'gemini');
      const rawModelId = String(ev.model_id || 'gemini-3-pro').trim();
      const norm = pricingMap[rawModelId]
        ? {
            model_id: pricingMap[rawModelId].model_id,
            display_name: pricingMap[rawModelId].display_name,
            provider: pricingMap[rawModelId].provider,
          }
        : normalizeModel(rawModelId, String(ev.model_display || ''));
      const pricing = pricingMap[norm.model_id] || DEFAULT_PRICING['gemini-other'];
      const inputTokens = Math.max(0, Math.floor(Number(ev.input_tokens || 0)));
      const cacheReadTokens = Math.max(0, Math.floor(Number(ev.cache_read_tokens || 0)));
      const outputTokens = Math.max(0, Math.floor(Number(ev.output_tokens || 0)));
      if (inputTokens + cacheReadTokens + outputTokens <= 0) continue;

      const rawOccurredAtMs = Number(ev.occurred_at_ms || now);
      const maxAllowedMs = now + 3600_000;
      const occurredAtMs =
        Number.isFinite(rawOccurredAtMs) && rawOccurredAtMs >= 1577836800_000 && rawOccurredAtMs <= maxAllowedMs
          ? rawOccurredAtMs
          : now;
      const importToday = toLocalDateString(now, cfg.timezoneOffsetMinutes);
      const rawLocalDate =
        typeof ev.local_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.local_date)
          ? ev.local_date
          : toLocalDateString(occurredAtMs, cfg.timezoneOffsetMinutes);
      const localDate = rawLocalDate > importToday ? importToday : rawLocalDate;
      const costUsd = calculateCostUsd({ input: inputTokens, cacheRead: cacheReadTokens, output: outputTokens }, pricing);

      const res = await db.run(
        `INSERT OR IGNORE INTO usage_events
          (event_key, member_id, device_id, occurred_at_ms, local_date, platform, model_id, model_display, provider,
           input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, thinking_tokens, cost_usd, source)
         VALUES (?, ?, 'takeout_import', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, 'import')`,
        [
          String(ev.event_key).slice(0, 64),
          memberId,
          occurredAtMs,
          localDate,
          platform,
          norm.model_id,
          pricing.display_name || norm.display_name,
          norm.provider,
          inputTokens,
          cacheReadTokens,
          outputTokens,
          costUsd,
        ]
      );
      inserted += res.changes;
    }

    if (inserted > 0) invalidateCaches();
    return c.json({ ok: true, inserted, skipped: body.events.length - inserted, total: body.events.length });
  });

  // 2. 主看板聚合接口（支持按 platform=antigravity|gemini|ai_studio|all 独立筛选）
  app.get('/api/dashboard', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!hasReadAccess(c, cfg)) return c.json({ error: 'Unauthorized' }, 401);

    const isAdmin = isAdminRequest(c, cfg);
    const platform = sanitizePlatformFilter(c.req.query('platform') || 'antigravity');
    const rangeParam = (c.req.query('range') || 'today') as RangeKey;
    const range: RangeKey = ['today', 'day', '7d', '30d', 'all'].includes(rangeParam) ? rangeParam : 'today';
    const dateParam = c.req.query('date') || '';
    // 严格权限隔离：只有管理员可筛选查看单个成员的独立数据，普通成员强制仅看全组汇总
    const rawMemberParam = c.req.query('member') || 'all';
    const memberParam = isAdmin ? rawMemberParam : 'all';
    const now = Date.now();
    const { startDate, endDate, today, selectedDate } = getDateRangeBounds(range, cfg.timezoneOffsetMinutes, dateParam);
    const cacheKey = `${isAdmin ? 'A' : 'V'}:${platform}:${range}:${range === 'day' ? selectedDate : ''}:${memberParam}`;
    const cached = dashboardCache.get(cacheKey);
    if (cached && now - cached.ts < CACHE_TTL_MS) {
      return c.json(cached.data);
    }

    const isExactDay = Boolean(startDate && endDate && startDate === endDate);
    const whereParts: string[] = [];
    const whereArgs: unknown[] = [];
    if (platform !== 'all') {
      whereParts.push('platform = ?');
      whereArgs.push(platform);
    }
    if (isExactDay) {
      whereParts.push('local_date = ?');
      whereArgs.push(startDate);
    } else {
      if (startDate) {
        whereParts.push('local_date >= ?');
        whereArgs.push(startDate);
      }
      whereParts.push('local_date <= ?');
      whereArgs.push(today);
    }
    if (memberParam !== 'all') {
      whereParts.push('member_id = ?');
      whereArgs.push(memberParam);
    }
    const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

    // 跨平台总览汇总（不受当前 platform tab 限制，便于顶部/全部页展示三平台对比）
    const pWhereParts: string[] = [];
    const pWhereArgs: unknown[] = [];
    if (isExactDay) {
      pWhereParts.push('local_date = ?');
      pWhereArgs.push(startDate);
    } else {
      if (startDate) {
        pWhereParts.push('local_date >= ?');
        pWhereArgs.push(startDate);
      }
      pWhereParts.push('local_date <= ?');
      pWhereArgs.push(today);
    }
    if (memberParam !== 'all') {
      pWhereParts.push('member_id = ?');
      pWhereArgs.push(memberParam);
    }
    const pWhereSql = pWhereParts.length ? `WHERE ${pWhereParts.join(' AND ')}` : '';
    const platRows = await db.all<any>(
      `SELECT platform,
        COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS total_tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd,
        COUNT(*) AS event_count,
        MAX(source) AS latest_source
       FROM usage_events ${pWhereSql}
       GROUP BY platform`,
      pWhereArgs
    );
    const platMap = new Map<string, any>();
    let allPlatTokens = 0;
    for (const r of platRows) {
      const t = Number(r.total_tokens || 0);
      allPlatTokens += t;
      platMap.set(r.platform || 'antigravity', { ...r, total_tokens: t });
    }
    function resolveProvenance(pk: PlatformKey, src?: string | null, cnt = 0): { tag: ProvenanceTag; label: string } {
      if (cnt <= 0) return { tag: 'none', label: '暂无数据' };
      const s = String(src || '').toLowerCase();
      if (pk === 'antigravity') return { tag: 'official_live', label: '官方实时' };
      if (s === 'api_balance') return { tag: 'api_balance', label: '官方余额' };
      if (s === 'core' || s === 'ide' || s === 'cli' || s === 'codex' || s === 'claude_code' || s === 'dsh' || s === 'dsh_ledger' || s === 'pi_ultra' || s === 'pi_local') {
        return { tag: 'local_exact', label: '本地精确' };
      }
      if (s === 'import' || s === 'takeout' || s === 'web') return { tag: 'estimated_import', label: '估算导入' };
      if (s === 'manual') return { tag: 'manual', label: '手动记账' };
      return { tag: 'local_exact', label: '本地精确' };
    }
    const platforms: PlatformSummaryItem[] = VALID_PLATFORMS.map((pk) => {
      const rec = platMap.get(pk);
      const t = rec ? rec.total_tokens : 0;
      const cnt = rec ? Number(rec.event_count || 0) : 0;
      const prov = resolveProvenance(pk, rec?.latest_source, cnt);
      return {
        platform: pk,
        label: PLATFORM_META[pk].label,
        color: PLATFORM_META[pk].color,
        total_tokens: t,
        cost_usd: rec ? Math.round(Number(rec.cost_usd || 0) * 100) / 100 : 0,
        event_count: cnt,
        share_pct: allPlatTokens > 0 ? Math.round((t / allPlatTokens) * 1000) / 10 : 0,
        provenance: prov.tag,
        provenance_label: prov.label,
      };
    });

    // 当前筛选条件下的总量统计
    const totRow = await db.first<any>(
      `SELECT
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(thinking_tokens), 0) AS thinking_tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd,
        COUNT(*) AS event_count
       FROM usage_events ${whereSql}`,
      whereArgs
    );

    const inputTokens = Number(totRow?.input_tokens || 0);
    const cacheReadTokens = Number(totRow?.cache_read_tokens || 0);
    const cacheWriteTokens = Number(totRow?.cache_write_tokens || 0);
    const outputTokens = Number(totRow?.output_tokens || 0);
    const thinkingTokens = Number(totRow?.thinking_tokens || 0);
    const totalTokens = inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens;
    const costUsd = Number(totRow?.cost_usd || 0);
    const cacheBase = inputTokens + cacheReadTokens;
    const cacheHitPct = cacheBase > 0 ? Math.round((cacheReadTokens / cacheBase) * 1000) / 10 : 0;

    // 细分模型维度拆分
    const pricingMap = await loadPricingMap(db);
    const modelRows = await db.all<any>(
      `SELECT
        model_id,
        MAX(model_display) AS display_name,
        MAX(provider) AS provider,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM usage_events ${whereSql}
       GROUP BY model_id
       ORDER BY (SUM(input_tokens) + SUM(cache_read_tokens) + SUM(cache_write_tokens) + SUM(output_tokens)) DESC`,
      whereArgs
    );

    const models: ModelBreakdownItem[] = modelRows.map((r) => {
      const mTotal =
        Number(r.input_tokens) + Number(r.cache_read_tokens) + Number(r.cache_write_tokens) + Number(r.output_tokens);
      const mCost = Number(r.cost_usd);
      const p = pricingMap[r.model_id];
      return {
        model_id: r.model_id,
        display_name: p?.display_name || r.display_name || r.model_id,
        provider: (p?.provider || r.provider || 'other') as any,
        color: p?.color || '#60a5fa',
        total_tokens: mTotal,
        input_tokens: Number(r.input_tokens),
        cache_read_tokens: Number(r.cache_read_tokens),
        output_tokens: Number(r.output_tokens),
        cost_usd: Math.round(mCost * 100) / 100,
        token_share_pct: totalTokens > 0 ? Math.round((mTotal / totalTokens) * 1000) / 10 : 0,
        cost_share_pct: costUsd > 0 ? Math.round((mCost / costUsd) * 1000) / 10 : 0,
      };
    });

    // Antigravity 本周 & 5 小时双窗口剩余配额计算 + 燃烧速率耗尽预测
    const burnStartDate = toLocalDateString(now - 2 * 86400_000, cfg.timezoneOffsetMinutes);
    const burnRows = await db.all<{ provider: string; cost: number }>(
      `SELECT provider, COALESCE(SUM(cost_usd), 0) AS cost
       FROM usage_events
       WHERE platform = 'antigravity' AND local_date >= ? AND local_date <= ?
       GROUP BY provider`,
      [burnStartDate, today]
    );
    const burnPerDayMap = new Map<string, number>();
    for (const br of burnRows) {
      burnPerDayMap.set(br.provider, Number(br.cost || 0) / 3);
    }

    async function computePoolQuota(pool: QuotaPoolKey): Promise<PoolQuotaView> {
      const is5h = pool.endsWith('_5h');
      const baseProvider: 'gemini' | 'claude' = pool.startsWith('gemini') ? 'gemini' : 'claude';
      const snap = await db.first<any>(
        'SELECT * FROM quota_snapshots WHERE pool = ? ORDER BY observed_at_ms DESC LIMIT 1',
        [pool]
      );
      const budget = Number(snap?.weekly_budget_usd || (baseProvider === 'gemini' ? 250 : 100));
      const snapTime = Number(snap?.observed_at_ms || 0);
      const snapPct = snap ? Number(snap.remaining_pct) : 100;
      const resetAt = snap?.reset_at_ms ? Number(snap.reset_at_ms) : null;
      const burnPerDay = Math.round((burnPerDayMap.get(baseProvider) || 0) * 100) / 100;

      if (resetAt && now > resetAt) {
        return {
          pool,
          label: baseProvider === 'gemini' ? 'Gemini' : 'Claude',
          remaining_pct: 100,
          source: snap?.source || 'estimated',
          reset_at_ms: null,
          reset_label: '窗口空闲满额',
          weekly_budget_usd: budget,
          spent_since_snapshot_usd: 0,
          observed_at_ms: snapTime || null,
          burn_rate_per_day_usd: burnPerDay,
          estimated_hours_left: null,
        };
      }

      // 官方自动读数在 10 分钟内直接信任官方精确值，避免因时间戳微小偏差重复扣减
      const isFreshAuto = snap?.source === 'auto' && now - snapTime < 10 * 60_000;
      const deltaRow =
        isFreshAuto || is5h
          ? { spent: 0 }
          : await db.first<{ spent: number }>(
              `SELECT COALESCE(SUM(cost_usd), 0) AS spent
               FROM usage_events
               WHERE platform = 'antigravity' AND provider = ? AND occurred_at_ms > ? AND occurred_at_ms <= ?`,
              [baseProvider, snapTime, now]
            );
      const spentSince = Number(deltaRow?.spent || 0);
      const deltaPct = budget > 0 ? (spentSince / budget) * 100 : 0;
      const effectivePct = Math.max(0, Math.min(100, Math.round((snapPct - deltaPct) * 10) / 10));

      let estHoursLeft: number | null = null;
      if (!is5h && burnPerDay >= 0.1 && effectivePct > 0 && effectivePct < 100) {
        const remainingUsd = (effectivePct / 100) * budget;
        estHoursLeft = Math.round((remainingUsd / burnPerDay) * 24);
      }

      return {
        pool,
        label: baseProvider === 'gemini' ? 'Gemini' : 'Claude',
        remaining_pct: effectivePct,
        source: snap ? (snap.source as any) : 'estimated',
        reset_at_ms: resetAt,
        reset_label: formatResetCountdown(resetAt, now, effectivePct),
        weekly_budget_usd: budget,
        spent_since_snapshot_usd: Math.round(spentSince * 100) / 100,
        observed_at_ms: snapTime || null,
        burn_rate_per_day_usd: burnPerDay,
        estimated_hours_left: estHoursLeft,
      };
    }

    async function computePiGeminiQuota(): Promise<PoolQuotaView> {
      const monthStart = `${today.slice(0, 7)}-01`;
      const [yStr, mStr] = today.split('-');
      const nextMonthUtc = Date.UTC(Number(yStr), Number(mStr), 1) - cfg.timezoneOffsetMinutes * 60_000;

      const [snap, monthRow, piBurnRow] = await Promise.all([
        db.first<any>(
          `SELECT * FROM quota_snapshots WHERE pool = 'pi_gemini' ORDER BY observed_at_ms DESC LIMIT 1`
        ),
        db.first<{ tokens: number; cost: number }>(
          `SELECT COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS tokens,
                  COALESCE(SUM(cost_usd), 0) AS cost
             FROM usage_events
            WHERE platform = 'pi' AND provider = 'gemini' AND local_date >= ? AND local_date <= ?`,
          [monthStart, today]
        ),
        db.first<{ cost: number }>(
          `SELECT COALESCE(SUM(cost_usd), 0) AS cost
             FROM usage_events
            WHERE platform = 'pi' AND provider = 'gemini' AND local_date >= ? AND local_date <= ?`,
          [burnStartDate, today]
        ),
      ]);

      const monthTokens = Number(monthRow?.tokens || 0);
      const monthCost = Number(monthRow?.cost || 0);
      const burnPerDay = Math.round(((Number(piBurnRow?.cost || 0)) / 3) * 100) / 100;
      const budget = Number(snap?.weekly_budget_usd || 100);
      const snapTime = Number(snap?.observed_at_ms || 0);
      const resetAt = snap?.reset_at_ms ? Number(snap.reset_at_ms) : nextMonthUtc;
      const snapExpired = Boolean(snap?.reset_at_ms && now > Number(snap.reset_at_ms));

      let effectivePct = 100;
      let spentSince = monthCost;
      let source: 'auto' | 'manual' | 'estimated' = 'estimated';
      let resetLabel =
        monthTokens > 0
          ? `本月已用 ${formatTokens(monthTokens, 'cn')} · $${monthCost.toFixed(2)}`
          : '独立月池 · 尚未使用';

      if (snap && !snapExpired) {
        source = (snap.source as 'auto' | 'manual') || 'manual';
        const snapPct = Number(snap.remaining_pct ?? 100);
        const deltaRow = await db.first<{ spent: number }>(
          `SELECT COALESCE(SUM(cost_usd), 0) AS spent
             FROM usage_events
            WHERE platform = 'pi' AND provider = 'gemini' AND occurred_at_ms > ? AND occurred_at_ms <= ?`,
          [snapTime, now]
        );
        spentSince = Number(deltaRow?.spent || 0);
        const deltaPct = budget > 0 ? (spentSince / budget) * 100 : 0;
        effectivePct = Math.max(0, Math.min(100, Math.round((snapPct - deltaPct) * 10) / 10));
        if (snap.reset_at_ms) {
          resetLabel = formatResetCountdown(Number(snap.reset_at_ms), now, effectivePct);
        }
      } else {
        effectivePct =
          budget > 0
            ? Math.max(0, Math.min(100, Math.round((100 - (monthCost / budget) * 100) * 10) / 10))
            : 100;
      }

      let estHoursLeft: number | null = null;
      if (burnPerDay >= 0.1 && effectivePct > 0 && effectivePct < 100) {
        const remainingUsd = (effectivePct / 100) * budget;
        estHoursLeft = Math.round((remainingUsd / burnPerDay) * 24);
      }

      return {
        pool: 'pi_gemini',
        label: 'Pi · Gemini',
        window_label: '月度池',
        remaining_pct: effectivePct,
        source,
        reset_at_ms: resetAt,
        reset_label: resetLabel,
        weekly_budget_usd: budget,
        spent_since_snapshot_usd: Math.round(spentSince * 100) / 100,
        observed_at_ms: snapTime || now,
        burn_rate_per_day_usd: burnPerDay,
        estimated_hours_left: estHoursLeft,
        period_tokens: monthTokens,
        period_cost_usd: Math.round(monthCost * 100) / 100,
      };
    }

    const [geminiQuota, claudeQuota, gemini5hQuota, claude5hQuota, piGeminiQuota] = await Promise.all([
      computePoolQuota('gemini'),
      computePoolQuota('claude'),
      computePoolQuota('gemini_5h'),
      computePoolQuota('claude_5h'),
      computePiGeminiQuota(),
    ]);

    // 按周热力图（按当前选中平台和成员过滤，屏蔽大于今天的异常未来日期）
    const hmParts: string[] = ['local_date <= ?'];
    const hmArgs: unknown[] = [today];
    if (platform !== 'all') {
      hmParts.push('platform = ?');
      hmArgs.push(platform);
    }
    if (memberParam !== 'all') {
      hmParts.push('member_id = ?');
      hmArgs.push(memberParam);
    }
    const hmWhere = hmParts.length ? `WHERE ${hmParts.join(' AND ')}` : '';
    const dailyRows = await db.all<any>(
      `SELECT
        local_date,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd,
        COUNT(*) AS event_count
       FROM usage_events ${hmWhere}
       GROUP BY local_date
       ORDER BY local_date ASC`,
      hmArgs
    );

    const dailyMap = new Map<string, any>();
    let maxDayTokens = 0;
    for (const r of dailyRows) {
      const t =
        Number(r.input_tokens) + Number(r.cache_read_tokens) + Number(r.cache_write_tokens) + Number(r.output_tokens);
      if (t > maxDayTokens) maxDayTokens = t;
      dailyMap.set(r.local_date, { ...r, total_tokens: t });
    }

    const earliestDate = dailyRows.length > 0 ? dailyRows[0].local_date : addDaysYmd(today, -13);
    const maxBackDate = addDaysYmd(today, -83);
    const rawStart = earliestDate < maxBackDate ? maxBackDate : earliestDate;
    const startMonday = addDaysYmd(rawStart, -(isoDayOfWeek(rawStart) - 1));
    const endSunday = addDaysYmd(today, 7 - isoDayOfWeek(today));

    const totalDays = Math.round((parseYmdUtcMs(endSunday) - parseYmdUtcMs(startMonday)) / 86400_000) + 1;
    const totalWeeks = Math.max(2, Math.ceil(totalDays / 7));

    const heatmapDays: HeatmapDay[] = [];
    for (let i = 0; i < totalWeeks * 7; i++) {
      const dStr = addDaysYmd(startMonday, i);
      const rec = dStr <= today ? dailyMap.get(dStr) : undefined;
      const t = rec ? rec.total_tokens : 0;
      let level: 0 | 1 | 2 | 3 | 4 = 0;
      if (t > 0 && maxDayTokens > 0) {
        const ratio = t / maxDayTokens;
        if (ratio >= 0.75) level = 4;
        else if (ratio >= 0.45) level = 3;
        else if (ratio >= 0.2) level = 2;
        else level = 1;
      }
      heatmapDays.push({
        date: dStr,
        week_index: Math.floor(i / 7) + 1,
        day_of_week: (i % 7) + 1,
        total_tokens: t,
        input_tokens: rec ? Number(rec.input_tokens) : 0,
        cache_read_tokens: rec ? Number(rec.cache_read_tokens) : 0,
        output_tokens: rec ? Number(rec.output_tokens) : 0,
        cost_usd: rec ? Math.round(Number(rec.cost_usd) * 100) / 100 : 0,
        event_count: rec ? Number(rec.event_count) : 0,
        level,
        top_model: null,
      });
    }

    // 家庭组成员汇总与套餐档位自动识别（后端仅对管理员返回成员明细）
    const sevenDaysAgo = toLocalDateString(now - 6 * 86400_000, cfg.timezoneOffsetMinutes);
    const mJoinConds: string[] = [];
    const mJoinArgs: unknown[] = [];
    if (platform !== 'all') {
      mJoinConds.push('u.platform = ?');
      mJoinArgs.push(platform);
    }
    if (isExactDay) {
      mJoinConds.push('u.local_date = ?');
      mJoinArgs.push(startDate);
    } else {
      if (startDate) {
        mJoinConds.push('u.local_date >= ?');
        mJoinArgs.push(startDate);
      }
      mJoinConds.push('u.local_date <= ?');
      mJoinArgs.push(today);
    }
    const mJoinExtra = mJoinConds.length ? `AND ${mJoinConds.join(' AND ')}` : '';
    const todayPlatCond = platform !== 'all' ? 'AND ut.platform = ?' : '';
    const todayPlatArgs = platform !== 'all' ? [platform] : [];
    const topConds: string[] = ['u2.member_id = m.id'];
    const topArgs: unknown[] = [];
    if (platform !== 'all') {
      topConds.push('u2.platform = ?');
      topArgs.push(platform);
    }
    if (isExactDay) {
      topConds.push('u2.local_date = ?');
      topArgs.push(startDate);
    } else {
      if (startDate) {
        topConds.push('u2.local_date >= ?');
        topArgs.push(startDate);
      }
      topConds.push('u2.local_date <= ?');
      topArgs.push(today);
    }
    const memberRows = await db.all<any>(
      `SELECT
        m.id, m.name, m.role, m.color, m.is_active, m.plan_tier,
        (SELECT MAX(d.last_seen_at_ms) FROM devices d WHERE d.member_id = m.id AND d.is_active = 1) AS last_seen_at_ms,
        (SELECT COUNT(*) FROM devices d WHERE d.member_id = m.id AND d.is_active = 1) AS device_count,
        (SELECT d.detected_tier FROM devices d WHERE d.member_id = m.id AND d.detected_tier IS NOT NULL ORDER BY d.last_seen_at_ms DESC LIMIT 1) AS detected_tier,
        (SELECT COALESCE(SUM(u7.cost_usd), 0) FROM usage_events u7 WHERE u7.member_id = m.id AND u7.platform = 'antigravity' AND u7.local_date >= ?) AS weekly_agy_cost,
        (SELECT COALESCE(SUM(ut.cost_usd), 0) FROM usage_events ut WHERE ut.member_id = m.id AND ut.local_date = ? ${todayPlatCond}) AS today_cost_usd,
        (SELECT u2.model_display FROM usage_events u2 WHERE ${topConds.join(' AND ')} GROUP BY u2.model_id ORDER BY SUM(u2.input_tokens + u2.cache_read_tokens + u2.cache_write_tokens + u2.output_tokens) DESC LIMIT 1) AS top_model,
        COALESCE(SUM(u.input_tokens + u.cache_read_tokens + u.cache_write_tokens + u.output_tokens), 0) AS total_tokens,
        COALESCE(SUM(u.cost_usd), 0) AS cost_usd
       FROM members m
       LEFT JOIN usage_events u ON u.member_id = m.id ${mJoinExtra}
       WHERE m.is_active = 1
       GROUP BY m.id
       ORDER BY total_tokens DESC, m.created_at_ms ASC`,
      [sevenDaysAgo, today, ...todayPlatArgs, ...topArgs, ...mJoinArgs]
    );

    // 计算每个成员的多 AI 占比分段（全部平台下按 AI 平台拆分，单平台下按模型拆分，同时带 Tokens 与美金占比）
    const segConds: string[] = [];
    const segArgs: unknown[] = [];
    if (platform !== 'all') {
      segConds.push('platform = ?');
      segArgs.push(platform);
    }
    if (isExactDay) {
      segConds.push('local_date = ?');
      segArgs.push(startDate);
    } else {
      if (startDate) {
        segConds.push('local_date >= ?');
        segArgs.push(startDate);
      }
      segConds.push('local_date <= ?');
      segArgs.push(today);
    }
    const segWhere = segConds.length ? `WHERE ${segConds.join(' AND ')}` : '';
    const segGroupCol = platform === 'all' ? 'platform' : 'model_id';
    const segRows = await db.all<any>(
      `SELECT member_id, ${segGroupCol} AS seg_key, MAX(model_display) AS model_display,
        COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM usage_events ${segWhere}
       GROUP BY member_id, ${segGroupCol}`,
      segArgs
    );
    const memberSegMap = new Map<string, MemberBreakdownSegment[]>();
    for (const sr of segRows) {
      const mId = String(sr.member_id || 'owner');
      if (!memberSegMap.has(mId)) memberSegMap.set(mId, []);
      const key = String(sr.seg_key || 'other');
      let label = key;
      let color = '#60a5fa';
      if (platform === 'all') {
        const meta = PLATFORM_META[key as PlatformKey];
        if (meta) {
          label = meta.label;
          color = meta.color;
        }
      } else {
        const p = pricingMap[key];
        label = p?.display_name || sr.model_display || key;
        color = p?.color || '#60a5fa';
      }
      memberSegMap.get(mId)!.push({
        key,
        label,
        color,
        tokens: Number(sr.tokens || 0),
        cost_usd: Math.round(Number(sr.cost_usd || 0) * 10000) / 10000,
        token_pct: 0,
        cost_pct: 0,
      });
    }
    for (const list of memberSegMap.values()) {
      const sumTok = list.reduce((a, b) => a + b.tokens, 0);
      const sumCost = list.reduce((a, b) => a + b.cost_usd, 0);
      for (const item of list) {
        item.token_pct = sumTok > 0 ? Math.round((item.tokens / sumTok) * 1000) / 10 : 0;
        item.cost_pct = sumCost > 0 ? Math.round((item.cost_usd / sumCost) * 1000) / 10 : 0;
      }
      list.sort((a, b) => b.tokens - a.tokens);
    }

    const familyTotalTokens = memberRows.reduce((acc, r) => acc + Number(r.total_tokens || 0), 0);
    const ownerRow = memberRows.find((r) => r.id === 'owner') || memberRows[0];
    const ownerSetting = ownerRow?.plan_tier || 'ultra';
    const allMembers: MemberSummary[] = memberRows.map((r) => {
      const resolved = resolveMemberPlanTier({
        memberSetting: r.plan_tier,
        ownerSetting,
        isOwner: r.id === 'owner',
      });
      return {
        id: r.id,
        name: r.name,
        role: r.role,
        color: r.color,
        is_active: Boolean(r.is_active),
        plan_tier: resolved.tier,
        plan_setting: (r.plan_tier || 'auto') as PlanTierSetting,
        plan_source: resolved.source,
        total_tokens: Number(r.total_tokens || 0),
        cost_usd: Math.round(Number(r.cost_usd || 0) * 100) / 100,
        today_cost_usd: Math.round(Number(r.today_cost_usd || 0) * 100) / 100,
        top_model: r.top_model || null,
        segments: memberSegMap.get(r.id) || [],
        share_pct: familyTotalTokens > 0 ? Math.round((Number(r.total_tokens || 0) / familyTotalTokens) * 1000) / 10 : 0,
        last_seen_at_ms: r.last_seen_at_ms ? Number(r.last_seen_at_ms) : null,
        device_count: Number(r.device_count || 0),
      };
    });

    const activeMemberForPlan =
      memberParam !== 'all'
        ? allMembers.find((m) => m.id === memberParam) || allMembers[0]
        : allMembers.find((m) => m.id === 'owner') || allMembers[0];

    const planSummary = activeMemberForPlan
      ? {
          tier: activeMemberForPlan.plan_tier,
          setting: activeMemberForPlan.plan_setting,
          source: activeMemberForPlan.plan_source,
        }
      : { tier: 'ultra' as const, setting: 'ultra' as const, source: 'manual' as const };

    const dsBalRow = await db
      .first<any>(
        `SELECT currency, total_balance, granted_balance, topped_up_balance, is_available, observed_at_ms
         FROM api_balances WHERE provider = 'deepseek' ORDER BY observed_at_ms DESC LIMIT 1`
      )
      .catch(() => null);

    // 读取云端平台标签布局配置（模块 E）
    let platformTabsCfg: PlatformTabsConfig | undefined;
    try {
      const tabsRow = await db.first<{ value_json: string }>(
        `SELECT value_json FROM app_settings WHERE key = 'platform_tabs'`
      );
      if (tabsRow?.value_json) platformTabsCfg = JSON.parse(tabsRow.value_json);
    } catch {
      // ignore before migration 0007
    }

    // 读取通用 API 余额连接器（仅管理员返回脱敏管理列表）
    let connectorViews = undefined;
    if (isAdmin) {
      const cRows = await db
        .all<ConnectorRow>(`SELECT * FROM api_connectors ORDER BY created_at_ms DESC`)
        .catch(() => []);
      connectorViews = cRows.map(toConnectorView);
    }

    // 汇总「独立免费 / 薅羊毛额度池」（OpenRouter :free 实时日池 + Gemini Web Ultra 零耗外包 + Google $40 赠金）
    const freePools: FreeQuotaPoolView[] = [];
    try {
      await ensurePerksTableAndSeed(db);
      const perkData = await listPerks(db, cfg.getPiOAuthHealth?.());
      const perkMap = new Map(perkData.items.map((it) => [it.id, it]));

      // 1) OpenRouter :free 免费日池（实时走 /api/v1/key，UTC 00:00 / 北京 08:00 重置）
      const orSnap = await getOrRefreshOpenRouterFreeQuota(db).catch(() => null);
      const orPerk = perkMap.get('openrouter-free-models');
      if (orSnap || (orPerk && orPerk.status !== 'dismissed')) {
        const nextUtcMidnight = Date.UTC(
          new Date(now).getUTCFullYear(),
          new Date(now).getUTCMonth(),
          new Date(now).getUTCDate() + 1,
          0,
          0,
          0,
        );
        const resetLabel = `${formatResetCountdown(nextUtcMidnight, now, orSnap ? orSnap.remaining_pct : 100)} (北京 08:00)`;
        if (orSnap) {
          freePools.push({
            id: 'openrouter_free',
            label: 'OpenRouter :free 免费日池',
            tag: '实时免费池 · 独立于 AGY',
            unit: 'requests',
            used: orSnap.used,
            limit: orSnap.limit,
            remaining: orSnap.remaining,
            remaining_pct: orSnap.remaining_pct,
            reset_label: resetLabel,
            status_text: `${orSnap.remaining} / ${orSnap.limit} 次`,
            accent: orSnap.remaining_pct > 25 ? '#10b981' : '#f59e0b',
            source: 'live_api',
            detail: 'openrouter/free · Nemotron 550B (1M)',
            observed_at_ms: orSnap.observed_at_ms,
          });
        } else {
          freePools.push({
            id: 'openrouter_free',
            label: 'OpenRouter :free 免费日池',
            tag: '50 次/天 · 独立于 AGY',
            unit: 'requests',
            used: 0,
            limit: 50,
            remaining: 50,
            remaining_pct: 100,
            reset_label: resetLabel,
            status_text: '待绑定 Key',
            accent: '#10b981',
            source: 'perk_active',
            detail: '在「余额连接器」填 OpenRouter Key 即实时同步',
            observed_at_ms: now,
          });
        }
      }

      // 2) Gemini Web Ultra 网页端零耗外包池
      const gWebPerk = perkMap.get('gemini-web-ultra-delegate');
      if (!gWebPerk || gWebPerk.status !== 'dismissed') {
        freePools.push({
          id: 'gemini_web_ultra',
          label: 'Gemini Web Ultra 网页端',
          tag: '零耗 AGY · 自动外包',
          unit: 'status',
          used: 0,
          limit: 100,
          remaining: 100,
          remaining_pct: 100,
          reset_label: '网页端 Ultra 独立额度',
          status_text: '零耗就绪',
          accent: '#38bdf8',
          source: 'perk_active',
          detail: '4 Neon 深度 / 4 Carbon 架构 / 联网搜索',
          observed_at_ms: now,
        });
      }

      // 3) Google AI Ultra 每月 $40 Cloud 赠金
      const cloudPerk = perkMap.get('google-ultra-cloud-credits');
      if (cloudPerk && cloudPerk.status !== 'dismissed') {
        freePools.push({
          id: 'google_cloud_credits',
          label: 'Google Cloud 会员赠金',
          tag: 'Ultra 权益 · 独立账单',
          unit: 'usd',
          used: 0,
          limit: 40,
          remaining: 40,
          remaining_pct: 100,
          reset_label: '每月 1 日自动刷新',
          status_text: '$40 / 月',
          accent: '#f59e0b',
          source: 'perk_active',
          detail: '可用于 Gemini API / AI Studio 独立抵扣',
          observed_at_ms: now,
        });
      }
    } catch {
      /* ignore free_pools fallback */
    }

    // Both windows must belong to the same account read, even when a plan drops one.
    const windows = await db.all<{pool: 'codex' | 'codex_5h'; remaining_pct: number; reset_at_ms: number; observed_at_ms: number}>(
      `SELECT pool, remaining_pct, reset_at_ms, observed_at_ms FROM quota_snapshots
       WHERE pool IN ('codex','codex_5h') AND observed_at_ms = (
         SELECT MAX(observed_at_ms) FROM quota_snapshots WHERE pool IN ('codex','codex_5h')
       ) AND reset_at_ms > ?`, [now]);
    function codexView(pool: 'codex' | 'codex_5h'): PoolQuotaView | undefined {
      const row = windows.find(w => w.pool === pool);
      if (!row) return undefined;
      return { ...row, label: 'Codex', source: 'auto', window_label: pool === 'codex' ? '每周' : '5 小时',
        reset_label: formatResetCountdown(row.reset_at_ms, now, row.remaining_pct),
        weekly_budget_usd: 0, spent_since_snapshot_usd: 0 };
    }
    const resp: DashboardResponse = {
      updated_at_ms: now,
      platform,
      range,
      date: selectedDate,
      member_id: memberParam,
      is_admin: isAdmin,
      member_count: allMembers.length,
      plan: planSummary,
      deepseek_balance: {
        configured: Boolean(cfg.deepseekApiKey),
        currency: dsBalRow?.currency || 'CNY',
        total_balance: Number(dsBalRow?.total_balance || 0),
        granted_balance: Number(dsBalRow?.granted_balance || 0),
        topped_up_balance: Number(dsBalRow?.topped_up_balance || 0),
        is_available: dsBalRow ? Boolean(dsBalRow.is_available) : true,
        observed_at_ms: dsBalRow?.observed_at_ms ? Number(dsBalRow.observed_at_ms) : null,
      },
      quotas: {
        codex: codexView('codex'),
        gemini: geminiQuota,
        claude: claudeQuota,
        pi_gemini: piGeminiQuota,
      },
      quotas_5h: {
        codex: codexView('codex_5h'),
        gemini: gemini5hQuota,
        claude: claude5hQuota,
      },
      free_pools: freePools,
      platform_tabs: platformTabsCfg,
      connectors: connectorViews,
      totals: {
        total_tokens: totalTokens,
        input_tokens: inputTokens,
        cache_read_tokens: cacheReadTokens,
        cache_write_tokens: cacheWriteTokens,
        output_tokens: outputTokens,
        thinking_tokens: thinkingTokens,
        cache_hit_pct: cacheHitPct,
        cost_usd: Math.round(costUsd * 100) / 100,
        event_count: Number(totRow?.event_count || 0),
      },
      platforms,
      models,
      heatmap: {
        start_date: startMonday,
        total_weeks: totalWeeks,
        current_week: totalWeeks,
        days: heatmapDays,
      },
      // 隐私强制隔离：仅管理员可看到各成员独立明细列表
      members: isAdmin ? allMembers : [],
    };
    dashboardCache.set(cacheKey, { ts: now, data: resp });
    if (dashboardCache.size > 40) dashboardCache.clear();
    return c.json(resp);
  });

  // 3. 热力图单日下钻明细
  app.get('/api/day/:date', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!hasReadAccess(c, cfg)) return c.json({ error: 'Unauthorized' }, 401);
    const isAdmin = isAdminRequest(c, cfg);
    const date = c.req.param('date');
    const today = toLocalDateString(Date.now(), cfg.timezoneOffsetMinutes);
    if (date > today) {
      return c.json({ date, models: [] });
    }
    const platform = sanitizePlatformFilter(c.req.query('platform') || 'antigravity');
    const memberParam = isAdmin ? c.req.query('member') || 'all' : 'all';
    const conds = ['local_date = ?'];
    const args: unknown[] = [date];
    if (platform !== 'all') {
      conds.push('platform = ?');
      args.push(platform);
    }
    if (memberParam !== 'all') {
      conds.push('member_id = ?');
      args.push(memberParam);
    }
    const rows = await db.all<any>(
      `SELECT model_id, MAX(model_display) AS display_name,
        SUM(input_tokens) AS input_tokens,
        SUM(cache_read_tokens) AS cache_read_tokens,
        SUM(output_tokens) AS output_tokens,
        SUM(cost_usd) AS cost_usd,
        COUNT(*) AS event_count
       FROM usage_events
       WHERE ${conds.join(' AND ')}
       GROUP BY model_id
       ORDER BY (SUM(input_tokens) + SUM(cache_read_tokens) + SUM(output_tokens)) DESC`,
      args
    );
    return c.json({ date, models: rows });
  });

  app.post('/api/admin/cleanup-future', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const today = toLocalDateString(Date.now(), cfg.timezoneOffsetMinutes);
    const res = await db.run('DELETE FROM usage_events WHERE local_date > ?', [today]);
    if (res.changes > 0) invalidateCaches();
    return c.json({ ok: true, deleted: res.changes, today });
  });

  // 4. 手动/自动校准配额
  app.post('/api/quota/calibrate', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const body = await c.req.json().catch(() => null);
    if (!body || (body.pool !== 'gemini' && body.pool !== 'claude' && body.pool !== 'pi_gemini')) {
      return c.json({ error: 'Invalid pool (must be gemini, claude, or pi_gemini)' }, 400);
    }
    const pct = Math.max(0, Math.min(100, Number(body.remaining_pct)));
    const budget = Math.max(1, Number(body.weekly_budget_usd || (body.pool === 'gemini' ? 250 : 100)));
    const resetHours = body.reset_in_hours != null ? Number(body.reset_in_hours) : null;
    const now = Date.now();
    const resetAtMs =
      body.reset_at_ms != null
        ? Number(body.reset_at_ms)
        : resetHours && resetHours > 0
          ? now + Math.round(resetHours * 3600_000)
          : null;

    await db.run(
      `INSERT INTO quota_snapshots (pool, source, remaining_pct, weekly_budget_usd, reset_at_ms, observed_at_ms, note)
       VALUES (?, 'manual', ?, ?, ?, ?, ?)`,
      [body.pool, pct, budget, resetAtMs, now, String(body.note || '手动校准')]
    );
    invalidateCaches();
    return c.json({ ok: true });
  });

  // 5. 家庭组成员与设备绑定管理
  app.post('/api/family/members', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const body = await c.req.json().catch(() => null);
    const name = String(body?.name || '').trim();
    if (!name) return c.json({ error: 'Member name required' }, 400);

    const palette = ['#4ade80', '#38bdf8', '#fb923c', '#e87979', '#a78bfa', '#facc15'];
    const id = `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const color = String(body?.color || palette[Math.floor(Math.random() * palette.length)]);
    const now = Date.now();
    await db.run(
      `INSERT INTO members (id, name, role, color, is_active, created_at_ms) VALUES (?, ?, 'member', ?, 1, ?)`,
      [id, name, color, now]
    );

    const deviceId = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const deviceToken = randomToken('agy');
    const tokenHash = await sha256Hex(deviceToken);
    await db.run(
      `INSERT INTO devices (id, member_id, device_name, token_hash, last_seen_at_ms, agent_version, is_active, created_at_ms)
       VALUES (?, ?, ?, ?, NULL, '1.1.0', 1, ?)`,
      [deviceId, id, `${name} 的电脑`, tokenHash, now]
    );

    return c.json({ ok: true, member: { id, name, color }, device_id: deviceId, device_token: deviceToken });
  });

  app.post('/api/family/members/:id/token', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const memberId = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    const deviceName = String(body?.device_name || '新设备').trim();
    const deviceId = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const deviceToken = randomToken('agy');
    const tokenHash = await sha256Hex(deviceToken);
    await db.run(
      `INSERT INTO devices (id, member_id, device_name, token_hash, last_seen_at_ms, agent_version, is_active, created_at_ms)
       VALUES (?, ?, ?, ?, NULL, '1.1.0', 1, ?)`,
      [deviceId, memberId, deviceName, tokenHash, Date.now()]
    );
    return c.json({ ok: true, device_id: deviceId, device_token: deviceToken });
  });

  app.patch('/api/family/members/:id/tier', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const memberId = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    const tier = String(body?.plan_tier || 'auto').toLowerCase();
    if (!['auto', 'free', 'pro', 'ultra'].includes(tier)) {
      return c.json({ error: 'Invalid plan_tier' }, 400);
    }
    await db.run('UPDATE members SET plan_tier = ? WHERE id = ?', [tier, memberId]);
    // 如果显式指定了档位且请求同步默认预算，则平滑更新配额基准
    if (body?.sync_budget && (tier === 'free' || tier === 'pro' || tier === 'ultra')) {
      const meta = PLAN_TIER_META[tier];
      await db.run(
        `UPDATE quota_snapshots SET weekly_budget_usd = ? WHERE id = (SELECT id FROM quota_snapshots WHERE pool = 'gemini' ORDER BY observed_at_ms DESC LIMIT 1)`,
        [meta.defaultGeminiBudget]
      );
      await db.run(
        `UPDATE quota_snapshots SET weekly_budget_usd = ? WHERE id = (SELECT id FROM quota_snapshots WHERE pool = 'claude' ORDER BY observed_at_ms DESC LIMIT 1)`,
        [meta.defaultClaudeBudget]
      );
    }
    return c.json({ ok: true, plan_tier: tier });
  });

  app.delete('/api/family/members/:id', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const memberId = c.req.param('id');
    if (memberId === 'owner') return c.json({ error: 'Cannot disable owner' }, 400);
    await db.run('UPDATE members SET is_active = 0 WHERE id = ?', [memberId]);
    await db.run('UPDATE devices SET is_active = 0 WHERE member_id = ?', [memberId]);
    return c.json({ ok: true });
  });

  // 6. 模型单价管理
  app.get('/api/pricing', async (c) => {
    const db = getDb(c);
    const pricing = await loadPricingMap(db);
    return c.json({ items: Object.values(pricing) });
  });

  app.put('/api/pricing/:modelId', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const modelId = c.req.param('modelId');
    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ error: 'Invalid JSON' }, 400);
    await db.run(
      `INSERT INTO model_pricing (model_id, display_name, provider, color, input_per_m, cache_read_per_m, cache_write_per_m, output_per_m)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(model_id) DO UPDATE SET
         display_name = excluded.display_name,
         input_per_m = excluded.input_per_m,
         cache_read_per_m = excluded.cache_read_per_m,
         cache_write_per_m = excluded.cache_write_per_m,
         output_per_m = excluded.output_per_m`,
      [
        modelId,
        String(body.display_name || modelId),
        String(body.provider || 'gemini'),
        String(body.color || '#60a5fa'),
        Number(body.input_per_m || 0),
        Number(body.cache_read_per_m || 0),
        Number(body.cache_write_per_m || 0),
        Number(body.output_per_m || 0),
      ]
    );
    invalidateCaches();
    return c.json({ ok: true });
  });

  // 7. 平台标签自定义排序 & 置顶/折叠配置（模块 E：云端持久化）
  app.put('/api/settings/platform-tabs', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const body = await c.req.json().catch(() => null);
    if (!body || !Array.isArray(body.order)) return c.json({ error: 'Invalid platform_tabs payload' }, 400);
    const payload: PlatformTabsConfig = {
      order: body.order.filter((k: string) => (VALID_PLATFORMS as string[]).includes(k)),
      pinned: Array.isArray(body.pinned) ? body.pinned.filter((k: string) => (VALID_PLATFORMS as string[]).includes(k)) : [],
      hidden: Array.isArray(body.hidden) ? body.hidden.filter((k: string) => (VALID_PLATFORMS as string[]).includes(k)) : [],
    };
    await db.run(
      `INSERT INTO app_settings (key, value_json, updated_at_ms) VALUES ('platform_tabs', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms`,
      [JSON.stringify(payload), Date.now()]
    );
    invalidateCaches();
    return c.json({ ok: true, platform_tabs: payload });
  });

  // 8. 通用 API 余额连接器池（DeepSeek / Kimi / 智谱 / OpenRouter / One-API 中转，支持按成员归属）
  app.get('/api/connectors', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const rows = await db.all<ConnectorRow>(`SELECT * FROM api_connectors ORDER BY created_at_ms DESC`).catch(() => []);
    return c.json({ items: rows.map(toConnectorView) });
  });

  app.post('/api/connectors', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const body = await c.req.json().catch(() => null);
    if (!body?.platform || !body?.api_key) return c.json({ error: '请填写平台与 API Key' }, 400);
    const id = `conn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const row: ConnectorRow = {
      id,
      platform: String(body.platform).trim(),
      label: String(body.label || `${body.platform} API`).trim(),
      member_id: String(body.member_id || 'owner').trim(),
      api_key: String(body.api_key).trim(),
      base_url: String(body.base_url || '').trim(),
      enabled: 1,
      last_balance: null,
      last_currency: body.platform === 'openrouter' || body.platform === 'oneapi' ? 'USD' : 'CNY',
      last_sync_ms: null,
      last_error: '',
      created_at_ms: now,
    };
    await db.run(
      `INSERT INTO api_connectors (id, platform, label, member_id, api_key, base_url, enabled, last_balance, last_currency, last_sync_ms, last_error, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, NULL, '', ?)`,
      [row.id, row.platform, row.label, row.member_id, row.api_key, row.base_url, row.last_currency, now]
    );
    const syncRes = await syncSingleConnector(db, row, cfg.timezoneOffsetMinutes);
    if (row.platform === 'openrouter') {
      await getOrRefreshOpenRouterFreeQuota(db, true).catch(() => {});
    }
    invalidateCaches();
    const fresh = await db.first<ConnectorRow>(`SELECT * FROM api_connectors WHERE id = ?`, [id]);
    return c.json({ ok: true, connector: fresh ? toConnectorView(fresh) : toConnectorView(row), sync: syncRes });
  });

  app.delete('/api/connectors/:id', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    await db.run(`DELETE FROM api_connectors WHERE id = ?`, [c.req.param('id')]);
    invalidateCaches();
    return c.json({ ok: true });
  });

  app.post('/api/connectors/sync', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const res = await syncAllConnectors(db, cfg.timezoneOffsetMinutes);
    await getOrRefreshOpenRouterFreeQuota(db, true).catch(() => {});
    await evaluateAndSendAlerts(db, cfg.timezoneOffsetMinutes);
    invalidateCaches();
    return c.json({ ok: true, ...res });
  });

  // 9. 低余额 / 高消耗 Webhook 预警配置与测试（模块 B）
  app.get('/api/settings/alerts', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const row = await db.first<{ value_json: string }>(`SELECT value_json FROM app_settings WHERE key = 'alert_config'`).catch(() => null);
    const defaultAlert: AlertConfig = {
      enabled: false,
      webhook_type: 'pushplus',
      webhook_url: '',
      telegram_chat_id: '',
      low_balance_cny: 10,
      daily_cost_usd: 20,
      quota_low_pct: 15,
    };
    return c.json(row ? { ...defaultAlert, ...JSON.parse(row.value_json) } : defaultAlert);
  });

  app.put('/api/settings/alerts', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const body = await c.req.json().catch(() => null);
    if (!body) return c.json({ error: 'Invalid JSON' }, 400);
    const validAlertTypes = ['pushplus', 'serverchan', 'wecom', 'qmsg', 'feishu', 'dingtalk', 'telegram', 'generic'];
    const alertCfg: AlertConfig = {
      enabled: Boolean(body.enabled),
      webhook_type: validAlertTypes.includes(body.webhook_type) ? body.webhook_type : 'pushplus',
      webhook_url: String(body.webhook_url || '').trim(),
      telegram_chat_id: String(body.telegram_chat_id || '').trim(),
      low_balance_cny: Math.max(0, Number(body.low_balance_cny || 0)),
      daily_cost_usd: Math.max(0, Number(body.daily_cost_usd || 0)),
      quota_low_pct: Math.max(0, Math.min(100, Number(body.quota_low_pct || 0))),
    };
    await db.run(
      `INSERT INTO app_settings (key, value_json, updated_at_ms) VALUES ('alert_config', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms`,
      [JSON.stringify(alertCfg), Date.now()]
    );
    return c.json({ ok: true, config: alertCfg });
  });

  app.post('/api/settings/alerts/test', async (c) => {
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const body = (await c.req.json().catch(() => null)) as AlertConfig | null;
    if (!body?.webhook_url) return c.json({ ok: false, error: '请先填写 Webhook URL' }, 400);
    const res = await dispatchWebhookMessage(body, '测试推送成功', '来自 LumiAI 流光 AI 看板的低余额/配额预警通道测试消息。');
    return c.json(res, res.ok ? 200 : 502);
  });

  // Wind 原生 HTTP 配额数据源适配接口（严格符合 Wind HttpQuotaResponse v1 协议）
  app.get('/api/wind-quota', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!hasReadAccess(c, cfg)) {
      return c.json({ error: 'Viewer key required' }, 401);
    }
    const now = Date.now();
    const readPoolWindow = async (
      pool: QuotaPoolKey,
      id: string,
      kind: 'session' | 'weekly',
      label: string
    ) => {
      const snap = await db
        .first<any>('SELECT remaining_pct, reset_at_ms FROM quota_snapshots WHERE pool = ? ORDER BY observed_at_ms DESC LIMIT 1', [pool])
        .catch(() => null);
      if (!snap) return null;
      const resetAt = snap.reset_at_ms ? Number(snap.reset_at_ms) : null;
      const expired = Boolean(resetAt && now > resetAt);
      const remainingPct = expired ? 100 : Math.max(0, Math.min(100, Number(snap.remaining_pct ?? 100)));
      const usedPercent = Math.max(0, Math.min(100, Math.round((100 - remainingPct) * 10) / 10));
      return {
        id,
        kind,
        label,
        usedPercent,
        ...(resetAt && !expired ? { resetsAt: new Date(resetAt).toISOString() } : {}),
      };
    };

    const todayStr = toLocalDateString(now, cfg.timezoneOffsetMinutes);
    const monthStartStr = `${todayStr.slice(0, 7)}-01`;
    const [yStr, mStr] = todayStr.split('-');
    const nextMonthResetMs = Date.UTC(Number(yStr), Number(mStr), 1) - cfg.timezoneOffsetMinutes * 60_000;

    const [gemini5h, geminiWeekly, claude5h, claudeWeekly, piGeminiSnap, piMonthRow, dsBalRow] = await Promise.all([
      readPoolWindow('gemini_5h', 'lumi-gemini-5h', 'session', '5 小时窗口'),
      readPoolWindow('gemini', 'lumi-gemini-weekly', 'weekly', '本周配额'),
      readPoolWindow('claude_5h', 'lumi-claude-5h', 'session', '5 小时窗口'),
      readPoolWindow('claude', 'lumi-claude-weekly', 'weekly', '本周配额'),
      db
        .first<any>(
          `SELECT remaining_pct, weekly_budget_usd, reset_at_ms, observed_at_ms FROM quota_snapshots WHERE pool = 'pi_gemini' ORDER BY observed_at_ms DESC LIMIT 1`
        )
        .catch(() => null),
      db
        .first<{ tokens: number; cost: number }>(
          `SELECT COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens + output_tokens), 0) AS tokens,
                  COALESCE(SUM(cost_usd), 0) AS cost
             FROM usage_events
            WHERE platform = 'pi' AND provider = 'gemini' AND local_date >= ? AND local_date <= ?`,
          [monthStartStr, todayStr]
        )
        .catch(() => null),
      db
        .first<any>(
          `SELECT currency, total_balance, granted_balance, topped_up_balance, observed_at_ms
           FROM api_balances WHERE provider = 'deepseek' ORDER BY observed_at_ms DESC LIMIT 1`
        )
        .catch(() => null),
    ]);

    const accounts: Array<{
      id: string;
      label: string;
      windows: Array<{
        id: string;
        kind: 'session' | 'weekly' | 'monthly' | 'other';
        label: string;
        usedPercent: number;
        resetsAt?: string;
      }>;
    }> = [];

    const geminiWindows = [gemini5h, geminiWeekly].filter((w): w is NonNullable<typeof w> => w !== null);
    if (geminiWindows.length > 0) {
      accounts.push({
        id: 'lumi-antigravity-gemini',
        label: 'Lumi · Antigravity Gemini',
        windows: geminiWindows,
      });
    }

    const claudeWindows = [claude5h, claudeWeekly].filter((w): w is NonNullable<typeof w> => w !== null);
    if (claudeWindows.length > 0) {
      accounts.push({
        id: 'lumi-antigravity-claude',
        label: 'Lumi · Antigravity Claude',
        windows: claudeWindows,
      });
    }

    {
      const piTokens = Number(piMonthRow?.tokens || 0);
      const piCost = Number(piMonthRow?.cost || 0);
      const piBudget = Number(piGeminiSnap?.weekly_budget_usd || 100);
      const piSnapExpired = Boolean(piGeminiSnap?.reset_at_ms && now > Number(piGeminiSnap.reset_at_ms));
      let piRemainingPct =
        piBudget > 0 ? Math.max(0, Math.min(100, Math.round((100 - (piCost / piBudget) * 100) * 10) / 10)) : 100;
      let piResetAt = nextMonthResetMs;
      if (piGeminiSnap && !piSnapExpired) {
        const snapPct = Number(piGeminiSnap.remaining_pct ?? 100);
        const snapObs = Number(piGeminiSnap.observed_at_ms || 0);
        const delta = await db
          .first<{ spent: number }>(
            `SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM usage_events WHERE platform = 'pi' AND provider = 'gemini' AND occurred_at_ms > ? AND occurred_at_ms <= ?`,
            [snapObs, now]
          )
          .catch(() => null);
        const deltaPct = piBudget > 0 ? (Number(delta?.spent || 0) / piBudget) * 100 : 0;
        piRemainingPct = Math.max(0, Math.min(100, Math.round((snapPct - deltaPct) * 10) / 10));
        if (piGeminiSnap.reset_at_ms) piResetAt = Number(piGeminiSnap.reset_at_ms);
      }
      const piUsedPct = Math.max(0, Math.min(100, Math.round((100 - piRemainingPct) * 10) / 10));
      accounts.push({
        id: 'lumi-pi-gemini',
        label: 'Lumi · Pi Gemini (Ultra 月池)',
        windows: [
          {
            id: 'lumi-pi-gemini-monthly',
            kind: 'monthly',
            label:
              piTokens > 0
                ? `月度池 · 本月已用 ${formatTokens(piTokens, 'cn')} ($${piCost.toFixed(2)})`
                : '月度池 · 独立第三方额度',
            usedPercent: piUsedPct,
            resetsAt: new Date(piResetAt).toISOString(),
          },
        ],
      });
    }

    if (dsBalRow && Number.isFinite(Number(dsBalRow.total_balance))) {
      const currency = String(dsBalRow.currency || 'CNY');
      const totalBal = Number(dsBalRow.total_balance || 0);
      const symbol = currency === 'CNY' ? '¥' : '$';
      // 以 100 基准展示参考水位条，标签精确显示当前真实余额
      const refCap = Math.max(100, totalBal);
      const usedPercent = Math.max(0, Math.min(100, Math.round(((refCap - totalBal) / refCap) * 100)));
      accounts.push({
        id: 'lumi-deepseek-balance',
        label: `Lumi · DeepSeek 余额 ${symbol}${totalBal.toFixed(2)}`,
        windows: [
          {
            id: 'lumi-deepseek-balance-bar',
            kind: 'other',
            label: `可用余额 ${symbol}${totalBal.toFixed(2)} ${currency}`,
            usedPercent,
          },
        ],
      });
    }

    return c.json({
      version: 1,
      accounts,
    });
  });

  // 10. AI 独立额度 & 薅羊毛雷达（Wind / Wind Core / Lumi AI 三端共享同一数据源）
  app.get('/api/perks', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!hasReadAccess(c, cfg)) return c.json({ error: 'Unauthorized' }, 401);
    const piOAuth = cfg.getPiOAuthHealth?.();
    const res = await listPerks(db, piOAuth);
    return c.json(res);
  });

  app.post('/api/perks/scan', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    const scan = await scanLivePerks(db);
    const piOAuth = cfg.getPiOAuthHealth?.();
    const list = await listPerks(db, piOAuth);
    return c.json({ ...scan, ...list });
  });

  app.post('/api/perks', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    await ensurePerksTableAndSeed(db);
    const body = await c.req.json().catch(() => null);
    const title = String(body?.title || '').trim();
    if (!title) return c.json({ error: '请填写福利标题' }, 400);
    const now = Date.now();
    const id =
      String(body?.id || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .slice(0, 64) || `perk_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const vendor = String(body?.vendor || '自定义来源').trim().slice(0, 60);
    const category = sanitizePerkCategory(body?.category);
    const isIndependent = body?.is_independent !== false ? 1 : 0;
    const summary = String(body?.summary || '').trim().slice(0, 500);
    const howToUse = String(body?.how_to_use || '').trim().slice(0, 500);
    const url = String(body?.url || '').trim().slice(0, 300);
    const tags = Array.isArray(body?.tags)
      ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 8)
      : typeof body?.tags === 'string'
        ? body.tags
            .split(/[,，\s]+/)
            .map((t: string) => t.trim())
            .filter(Boolean)
            .slice(0, 8)
        : isIndependent
          ? ['独立额度']
          : [];
    const status = sanitizePerkStatus(body?.status || 'unread');
    const priority = Math.max(1, Math.min(100, Math.floor(Number(body?.priority || 85))));
    const expiresAtMs = body?.expires_at_ms ? Number(body.expires_at_ms) : null;

    await db.run(
      `INSERT INTO ai_perks
        (id, title, vendor, category, is_independent, summary, how_to_use, url, tags_json, status, priority, source, expires_at_ms, discovered_at_ms, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         vendor = excluded.vendor,
         category = excluded.category,
         is_independent = excluded.is_independent,
         summary = excluded.summary,
         how_to_use = excluded.how_to_use,
         url = excluded.url,
         tags_json = excluded.tags_json,
         status = excluded.status,
         priority = excluded.priority,
         expires_at_ms = excluded.expires_at_ms,
         updated_at_ms = excluded.updated_at_ms`,
      [
        id,
        title,
        vendor,
        category,
        isIndependent,
        summary,
        howToUse,
        url,
        JSON.stringify(tags),
        status,
        priority,
        expiresAtMs && Number.isFinite(expiresAtMs) ? expiresAtMs : null,
        now,
        now,
      ]
    );
    return c.json({ ok: true, id });
  });

  app.patch('/api/perks/:id', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    await ensurePerksTableAndSeed(db);
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => null);
    if (!body?.status) return c.json({ error: 'Missing status' }, 400);
    const status = sanitizePerkStatus(body.status);
    const res = await db.run('UPDATE ai_perks SET status = ?, updated_at_ms = ? WHERE id = ?', [
      status,
      Date.now(),
      id,
    ]);
    return c.json({ ok: true, id, status, changed: res.changes });
  });

  app.delete('/api/perks/:id', async (c) => {
    const db = getDb(c);
    const cfg = getConfig(c);
    if (!isAdminRequest(c, cfg)) return c.json({ error: 'Admin key required' }, 403);
    await ensurePerksTableAndSeed(db);
    const id = c.req.param('id');
    const res = await db.run('DELETE FROM ai_perks WHERE id = ?', [id]);
    return c.json({ ok: true, id, deleted: res.changes });
  });

  return app;
}
