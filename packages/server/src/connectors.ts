import {
  toLocalDateString,
  type AlertConfig,
  type ApiConnectorView,
  type PlatformKey,
} from '@agy-monitor/shared';
import type { DbAdapter } from './db.js';

export interface ConnectorRow {
  id: string;
  platform: string;
  label: string;
  member_id: string;
  api_key: string;
  base_url: string;
  enabled: number;
  last_balance: number | null;
  last_currency: string;
  last_sync_ms: number | null;
  last_error: string;
  created_at_ms: number;
}

export function maskApiKey(raw: string): string {
  const s = (raw || '').trim();
  if (s.length <= 8) return '****';
  return `${s.slice(0, 6)}****${s.slice(-4)}`;
}

export function toConnectorView(row: ConnectorRow): ApiConnectorView {
  return {
    id: row.id,
    platform: row.platform as any,
    label: row.label,
    member_id: row.member_id || 'owner',
    api_key_masked: maskApiKey(row.api_key),
    base_url: row.base_url || '',
    enabled: Boolean(row.enabled),
    last_balance: row.last_balance != null ? Number(row.last_balance) : null,
    last_currency: row.last_currency || 'CNY',
    last_sync_ms: row.last_sync_ms ? Number(row.last_sync_ms) : null,
    last_error: row.last_error || '',
  };
}

export interface OpenRouterFreeQuotaSnapshot {
  used: number;
  limit: number;
  remaining: number;
  remaining_pct: number;
  is_free_tier: boolean;
  balance_usd: number | null;
  observed_at_ms: number;
}

export async function fetchOpenRouterFreeQuota(apiKey: string): Promise<OpenRouterFreeQuotaSnapshot | null> {
  const key = (apiKey || '').trim();
  if (!key) return null;
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as any;
    const d = json?.data;
    if (!d) return null;
    const daily = d.free_model_daily_requests;
    const limit = Number(daily?.limit ?? (d.is_free_tier ? 50 : 1000)) || 50;
    const used = Math.max(0, Number(daily?.used ?? 0) || 0);
    const remaining = daily?.remaining != null
      ? Math.max(0, Number(daily.remaining) || 0)
      : Math.max(0, limit - used);
    const remainingPct = limit > 0 ? Math.max(0, Math.min(100, Math.round((remaining / limit) * 1000) / 10)) : 100;
    const bal = d.limit_remaining != null ? Number(d.limit_remaining) : null;
    return {
      used,
      limit,
      remaining,
      remaining_pct: remainingPct,
      is_free_tier: Boolean(d.is_free_tier),
      balance_usd: bal != null && Number.isFinite(bal) ? bal : null,
      observed_at_ms: Date.now(),
    };
  } catch {
    return null;
  }
}

export async function getOrRefreshOpenRouterFreeQuota(
  db: DbAdapter,
  forceRefresh = false,
): Promise<OpenRouterFreeQuotaSnapshot | null> {
  const now = Date.now();
  const cachedRow = await db
    .first<{ value_json: string; updated_at_ms: number }>(
      `SELECT value_json, updated_at_ms FROM app_settings WHERE key = 'openrouter_free_quota'`,
    )
    .catch(() => null);
  let cached: OpenRouterFreeQuotaSnapshot | null = null;
  if (cachedRow?.value_json) {
    try {
      cached = JSON.parse(cachedRow.value_json) as OpenRouterFreeQuotaSnapshot;
    } catch {
      cached = null;
    }
  }
  if (!forceRefresh && cached && now - (cached.observed_at_ms || 0) < 120_000) {
    return cached;
  }
  const conn = await db
    .first<ConnectorRow>(
      `SELECT * FROM api_connectors WHERE platform = 'openrouter' AND enabled = 1 ORDER BY created_at_ms DESC LIMIT 1`,
    )
    .catch(() => null);
  if (!conn?.api_key) return cached;
  const fresh = await fetchOpenRouterFreeQuota(conn.api_key);
  if (!fresh) return cached;
  await db
    .run(
      `INSERT INTO app_settings (key, value_json, updated_at_ms) VALUES ('openrouter_free_quota', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms`,
      [JSON.stringify(fresh), now],
    )
    .catch(() => {});
  return fresh;
}

async function fetchBalanceForConnector(row: ConnectorRow): Promise<{
  ok: boolean;
  balance?: number;
  currency?: string;
  error?: string;
}> {
  const key = row.api_key.trim();
  if (!key) return { ok: false, error: 'API Key 为空' };

  try {
    if (row.platform === 'deepseek') {
      const resp = await fetch('https://api.deepseek.com/user/balance', {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
      const json = (await resp.json()) as any;
      const info = json.balance_infos?.find((b: any) => b.currency === 'CNY') || json.balance_infos?.[0];
      if (!info) return { ok: false, error: '未返回余额字段' };
      return { ok: true, balance: Number(info.total_balance || 0), currency: info.currency || 'CNY' };
    }

    if (row.platform === 'kimi') {
      const base = (row.base_url || 'https://api.moonshot.cn').replace(/\/$/, '');
      const resp = await fetch(`${base}/v1/users/me/balance`, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
      const json = (await resp.json()) as any;
      const bal = json?.data?.available_balance ?? json?.available_balance;
      if (bal == null) return { ok: false, error: '未返回 available_balance' };
      return { ok: true, balance: Number(bal), currency: 'CNY' };
    }

    if (row.platform === 'openrouter') {
      // 优先查 /api/v1/key（同时覆盖免费日池与付费额度），再补查 /credits
      const keySnap = await fetchOpenRouterFreeQuota(key);
      let balance = keySnap?.balance_usd ?? 0;
      try {
        const resp = await fetch('https://openrouter.ai/api/v1/credits', {
          headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const json = (await resp.json()) as any;
          const total = Number(json?.data?.total_credits ?? 0);
          const used = Number(json?.data?.total_usage ?? 0);
          balance = Math.max(0, Math.round((total - used) * 10000) / 10000);
        }
      } catch {
        /* ignore credits fallback */
      }
      if (!keySnap && balance === 0) {
        return { ok: false, error: '无法连接 OpenRouter API' };
      }
      return { ok: true, balance, currency: 'USD' };
    }

    if (row.platform === 'zhipu') {
      const url = (row.base_url || 'https://open.bigmodel.cn/api/monitor/usage/quota/limit').trim();
      const resp = await fetch(url, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
      const json = (await resp.json()) as any;
      const bal = json?.data?.remaining ?? json?.data?.balance ?? json?.balance ?? 0;
      return { ok: true, balance: Number(bal), currency: 'CNY' };
    }

    if (row.platform === 'oneapi') {
      const base = (row.base_url || '').replace(/\/$/, '');
      if (!base) return { ok: false, error: '中转站需要填写 Base URL' };
      const subResp = await fetch(`${base}/v1/dashboard/billing/subscription`, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      if (!subResp.ok) return { ok: false, error: `HTTP ${subResp.status}` };
      const subJson = (await subResp.json()) as any;
      const limit = Number(subJson?.hard_limit_usd ?? subJson?.system_hard_limit_usd ?? 0);
      const now = new Date();
      const start = new Date(now.getTime() - 90 * 86400_000).toISOString().slice(0, 10);
      const end = new Date(now.getTime() + 86400_000).toISOString().slice(0, 10);
      let usedUsd = 0;
      try {
        const useResp = await fetch(`${base}/v1/dashboard/billing/usage?start_date=${start}&end_date=${end}`, {
          headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        });
        if (useResp.ok) {
          const useJson = (await useResp.json()) as any;
          usedUsd = Number(useJson?.total_usage ?? 0) / 100;
        }
      } catch {
        // ignore usage endpoint failure
      }
      const remaining = Math.max(0, Math.round((limit - usedUsd) * 10000) / 10000);
      return { ok: true, balance: remaining, currency: 'USD' };
    }

    return { ok: false, error: `暂不支持自动查余额的平台: ${row.platform}` };
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err || '网络异常').slice(0, 120) };
  }
}

function mapConnectorToPlatform(platform: string): { platform: PlatformKey; modelId: string; modelDisplay: string; provider: string; estPricePerM: number } {
  switch (platform) {
    case 'deepseek':
      return { platform: 'deepseek', modelId: 'deepseek-v3', modelDisplay: 'DeepSeek API', provider: 'deepseek', estPricePerM: 0.6 };
    case 'kimi':
      return { platform: 'kimi', modelId: 'kimi-k2', modelDisplay: 'Kimi API', provider: 'kimi', estPricePerM: 1.0 };
    case 'zhipu':
      return { platform: 'zhipu', modelId: 'glm-4-5', modelDisplay: 'GLM API', provider: 'zhipu', estPricePerM: 0.8 };
    case 'openrouter':
    case 'oneapi':
    default:
      return { platform: 'chatgpt', modelId: 'openai-other', modelDisplay: `${platform.toUpperCase()} API`, provider: 'openai', estPricePerM: 2.0 };
  }
}

export async function syncSingleConnector(
  db: DbAdapter,
  row: ConnectorRow,
  tzOffsetMinutes = 480
): Promise<{ ok: boolean; balance?: number; currency?: string; delta_spent_usd?: number; error?: string }> {
  const now = Date.now();
  const res = await fetchBalanceForConnector(row);
  if (!res.ok || res.balance == null) {
    await db.run(
      `UPDATE api_connectors SET last_sync_ms = ?, last_error = ? WHERE id = ?`,
      [now, res.error || '同步失败', row.id]
    );
    return { ok: false, error: res.error || '同步失败' };
  }

  const currency = res.currency || row.last_currency || 'CNY';
  const prevBal = row.last_balance != null ? Number(row.last_balance) : null;
  let deltaSpentUsd = 0;

  if (prevBal !== null && row.last_currency === currency && prevBal > res.balance + 0.0001) {
    const spentNative = prevBal - res.balance;
    const fxRate = currency === 'CNY' ? 7.2 : 1.0;
    deltaSpentUsd = Math.round((spentNative / fxRate) * 1000000) / 1000000;
    const mapped = mapConnectorToPlatform(row.platform);
    const estTokens = Math.max(100, Math.round((deltaSpentUsd / mapped.estPricePerM) * 1_000_000));
    const estIn = Math.round(estTokens * 0.7);
    const estOut = Math.max(1, estTokens - estIn);
    await db.run(
      `INSERT OR IGNORE INTO usage_events
        (event_key, member_id, device_id, occurred_at_ms, local_date, platform, model_id, model_display, provider,
         input_tokens, cache_read_tokens, cache_write_tokens, output_tokens, thinking_tokens, cost_usd, source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, 'api_balance')`,
      [
        `conn_${row.id}_${now}`,
        row.member_id || 'owner',
        `conn_${row.id}`,
        now,
        toLocalDateString(now, tzOffsetMinutes),
        mapped.platform,
        mapped.modelId,
        row.label || mapped.modelDisplay,
        mapped.provider,
        estIn,
        estOut,
        deltaSpentUsd,
      ]
    );
  }

  await db.run(
    `UPDATE api_connectors SET last_balance = ?, last_currency = ?, last_sync_ms = ?, last_error = '' WHERE id = ?`,
    [res.balance, currency, now, row.id]
  );

  return { ok: true, balance: res.balance, currency, delta_spent_usd: deltaSpentUsd };
}

export async function syncAllConnectors(
  db: DbAdapter,
  tzOffsetMinutes = 480
): Promise<{ total: number; synced: number; failed: number; delta_spent_usd: number }> {
  const rows = await db.all<ConnectorRow>(`SELECT * FROM api_connectors WHERE enabled = 1`).catch(() => []);
  let synced = 0;
  let failed = 0;
  let deltaTotal = 0;
  for (const r of rows) {
    const res = await syncSingleConnector(db, r, tzOffsetMinutes);
    if (res.ok) {
      synced++;
      deltaTotal += Number(res.delta_spent_usd || 0);
    } else {
      failed++;
    }
  }
  return { total: rows.length, synced, failed, delta_spent_usd: Math.round(deltaTotal * 10000) / 10000 };
}

export async function dispatchWebhookMessage(cfg: AlertConfig, title: string, body: string): Promise<{ ok: boolean; error?: string }> {
  const raw = (cfg.webhook_url || '').trim();
  if (!raw) return { ok: false, error: '未配置推送 Key 或 Webhook URL' };
  const fullTitle = `【LumiAI 预警】${title}`;
  const text = `${fullTitle}\n${body}`;

  try {
    if (cfg.webhook_type === 'pushplus') {
      const isUrl = /^https?:\/\//i.test(raw);
      const url = isUrl ? raw : 'https://www.pushplus.plus/send';
      const payload = isUrl
        ? { title: fullTitle, content: body, template: 'txt' }
        : { token: raw, title: fullTitle, content: body, template: 'txt' };
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok || (json.code && json.code !== 200)) {
        return { ok: false, error: json.msg || `HTTP ${resp.status}` };
      }
      return { ok: true };
    }

    if (cfg.webhook_type === 'serverchan') {
      const url = /^https?:\/\//i.test(raw) ? raw : `https://sctapi.ftqq.com/${encodeURIComponent(raw)}.send`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: fullTitle, desp: body }),
      });
      const json = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok || (json.code && json.code !== 0)) {
        return { ok: false, error: json.message || `HTTP ${resp.status}` };
      }
      return { ok: true };
    }

    if (cfg.webhook_type === 'qmsg') {
      const url = /^https?:\/\//i.test(raw) ? raw : `https://qmsg.zendee.cn/send/${encodeURIComponent(raw)}`;
      const form = new URLSearchParams({ msg: text });
      if (cfg.telegram_chat_id?.trim()) form.set('qq', cfg.telegram_chat_id.trim());
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      const json = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok || json.success === false) {
        return { ok: false, error: json.reason || `HTTP ${resp.status}` };
      }
      return { ok: true };
    }

    let payload: any;
    if (cfg.webhook_type === 'wecom') {
      payload = { msgtype: 'text', text: { content: text } };
    } else if (cfg.webhook_type === 'feishu') {
      payload = { msg_type: 'text', content: { text } };
    } else if (cfg.webhook_type === 'dingtalk') {
      payload = { msgtype: 'text', text: { content: text } };
    } else if (cfg.webhook_type === 'telegram') {
      payload = { chat_id: cfg.telegram_chat_id || '', text };
    } else {
      payload = { title: fullTitle, body, text, timestamp: Date.now() };
    }
    const resp = await fetch(raw, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) return { ok: false, error: `HTTP ${resp.status}` };
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export async function evaluateAndSendAlerts(db: DbAdapter, tzOffsetMinutes = 480): Promise<void> {
  const row = await db
    .first<{ value_json: string }>(`SELECT value_json FROM app_settings WHERE key = 'alert_config'`)
    .catch(() => null);
  if (!row) return;
  let cfg: AlertConfig & { last_alert_ms?: number };
  try {
    cfg = JSON.parse(row.value_json);
  } catch {
    return;
  }
  if (!cfg.enabled || !cfg.webhook_url) return;

  const now = Date.now();
  // 6 小时冷却防骚扰
  if (cfg.last_alert_ms && now - cfg.last_alert_ms < 6 * 3600_000) return;

  const warnings: string[] = [];

  // 1. 检查所有 API 余额（含 DeepSeek env + connectors）
  if (cfg.low_balance_cny > 0) {
    const ds = await db
      .first<{ total_balance: number; currency: string }>(
        `SELECT total_balance, currency FROM api_balances WHERE provider = 'deepseek' ORDER BY observed_at_ms DESC LIMIT 1`
      )
      .catch(() => null);
    if (ds && ds.currency === 'CNY' && Number(ds.total_balance) < cfg.low_balance_cny) {
      warnings.push(`DeepSeek 余额仅剩 ¥${Number(ds.total_balance).toFixed(2)}（低于阈值 ¥${cfg.low_balance_cny}）`);
    }
    const conns = await db
      .all<ConnectorRow>(`SELECT * FROM api_connectors WHERE enabled = 1 AND last_balance IS NOT NULL`)
      .catch(() => []);
    for (const c of conns) {
      const cnyVal = c.last_currency === 'USD' ? Number(c.last_balance) * 7.2 : Number(c.last_balance);
      if (cnyVal < cfg.low_balance_cny) {
        warnings.push(`${c.label} 余额仅剩 ${c.last_currency === 'USD' ? '$' : '¥'}${Number(c.last_balance).toFixed(2)}`);
      }
    }
  }

  // 2. 检查今日总花费
  if (cfg.daily_cost_usd > 0) {
    const today = toLocalDateString(now, tzOffsetMinutes);
    const rowToday = await db
      .first<{ cost: number }>(`SELECT COALESCE(SUM(cost_usd), 0) AS cost FROM usage_events WHERE local_date = ?`, [today])
      .catch(() => null);
    if (rowToday && Number(rowToday.cost) >= cfg.daily_cost_usd) {
      warnings.push(`今日全平台总花费已达 $${Number(rowToday.cost).toFixed(2)}（超过阈值 $${cfg.daily_cost_usd}）`);
    }
  }

  // 3. 检查 Antigravity 周配额
  if (cfg.quota_low_pct > 0) {
    for (const pool of ['gemini', 'claude'] as const) {
      const q = await db
        .first<{ remaining_pct: number }>(
          `SELECT remaining_pct FROM quota_snapshots WHERE pool = ? ORDER BY observed_at_ms DESC LIMIT 1`,
          [pool]
        )
        .catch(() => null);
      if (q && Number(q.remaining_pct) <= cfg.quota_low_pct) {
        warnings.push(`Antigravity ${pool.toUpperCase()} 本周配额仅剩 ${Number(q.remaining_pct).toFixed(1)}%`);
      }
    }
  }

  if (warnings.length === 0) return;

  const sent = await dispatchWebhookMessage(cfg, `发现 ${warnings.length} 项指标触发预警`, warnings.join('\n'));
  if (sent.ok) {
    cfg.last_alert_ms = now;
    await db.run(
      `INSERT INTO app_settings (key, value_json, updated_at_ms) VALUES ('alert_config', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms`,
      [JSON.stringify(cfg), now]
    );
  }
}
