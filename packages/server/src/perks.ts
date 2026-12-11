import type {
  AiPerkCategory,
  AiPerkItem,
  AiPerkStatus,
  AlertConfig,
  PerksResponse,
  PiOAuthHealth,
} from '@agy-monitor/shared';
import type { DbAdapter } from './db.js';
import { dispatchWebhookMessage } from './connectors.js';

interface PerkRow {
  id: string;
  title: string;
  vendor: string;
  category: string;
  is_independent: number;
  summary: string;
  how_to_use: string;
  url: string;
  tags_json: string;
  status: string;
  priority: number;
  source: string;
  expires_at_ms: number | null;
  discovered_at_ms: number;
  updated_at_ms: number;
}

const VALID_CATEGORIES = new Set<AiPerkCategory>([
  'independent_quota',
  'free_tier',
  'member_perk',
  'release_radar',
]);
const VALID_STATUSES = new Set<AiPerkStatus>(['unread', 'active', 'claimed', 'dismissed']);

export function sanitizePerkCategory(raw?: string | null): AiPerkCategory {
  if (raw && VALID_CATEGORIES.has(raw as AiPerkCategory)) return raw as AiPerkCategory;
  return 'independent_quota';
}

export function sanitizePerkStatus(raw?: string | null): AiPerkStatus {
  if (raw && VALID_STATUSES.has(raw as AiPerkStatus)) return raw as AiPerkStatus;
  return 'unread';
}

function rowToItem(r: PerkRow): AiPerkItem {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(r.tags_json || '[]');
    if (Array.isArray(parsed)) tags = parsed.map(String).slice(0, 8);
  } catch {
    tags = [];
  }
  return {
    id: r.id,
    title: r.title,
    vendor: r.vendor,
    category: sanitizePerkCategory(r.category),
    is_independent: Boolean(r.is_independent),
    summary: r.summary,
    how_to_use: r.how_to_use,
    url: r.url || '',
    tags,
    status: sanitizePerkStatus(r.status),
    priority: Number(r.priority || 50),
    source: r.source || 'curated',
    expires_at_ms: r.expires_at_ms ? Number(r.expires_at_ms) : null,
    discovered_at_ms: Number(r.discovered_at_ms || 0),
    updated_at_ms: Number(r.updated_at_ms || 0),
  };
}

const CURATED_SEED_PERKS: Array<{
  id: string;
  title: string;
  vendor: string;
  category: AiPerkCategory;
  is_independent: boolean;
  summary: string;
  how_to_use: string;
  url: string;
  tags: string[];
  status: AiPerkStatus;
  priority: number;
}> = [
  {
    id: 'pi-google-ai-ultra',
    title: 'Pi × Google AI Ultra 独立第三方月池',
    vendor: 'Google / Pi',
    category: 'independent_quota',
    is_independent: true,
    summary:
      '使用个人 Google AI Ultra 订阅登录 Pi，获得独立于 Antigravity 的第三方月度共享额度池，支持 Gemini 4 Carbon / Neon / Hydrogen / 3.5 Flash-Lite。',
    how_to_use:
      '已在 Wind 启用 Pi Provider；OAuth 凭证每 7 天过期一次，到期在终端运行 pi auth login google-ai-ultra 重新授权即可。',
    url: 'https://ai.dev/connect',
    tags: ['独立月池', '不扣AGY', '已接入', '7天续签'],
    status: 'active',
    priority: 98,
  },
  {
    id: 'google-ultra-cloud-credits',
    title: 'Google AI Ultra 每月 $40 Cloud / AI Studio 赠金',
    vendor: 'Google Cloud',
    category: 'member_perk',
    is_independent: true,
    summary:
      'Google AI Ultra 会员权益包含每月 $40 Google Cloud / Developer Program 赠金，可独立用于 Gemini API / Vertex AI 账单抵扣，不消耗 AGY 额度。',
    how_to_use:
      '每月登录 Google Developer Program / Cloud Billing 核对赠金入账并绑定到 AI Studio 项目。',
    url: 'https://developers.google.com/program',
    tags: ['会员隐藏权益', '每月$40', '独立账单'],
    status: 'active',
    priority: 92,
  },
  {
    id: 'gemini-web-ultra-delegate',
    title: 'Gemini Web Ultra 网页端零耗外包池',
    vendor: 'Google Gemini Web',
    category: 'independent_quota',
    is_independent: true,
    summary:
      '通过本机已登录的网页端 Gemini Ultra（4 Neon 深度 / 4 Carbon 代码 / 联网搜索）自动承接深度调研、长文汇总与架构评审，零耗 AGY 与 API 额度。',
    how_to_use:
      '已在 Wind Core 接入 gemini-web 协议与自动分流工具，无需额外 Key，不扣 AGY 额度。',
    url: 'https://gemini.google.com',
    tags: ['零耗AGY', '网页端Ultra', '已接入', '自动分流'],
    status: 'active',
    priority: 95,
  },
  {
    id: 'openrouter-free-models',
    title: 'OpenRouter :free 独立免费模型池',
    vendor: 'OpenRouter',
    category: 'free_tier',
    is_independent: true,
    summary:
      'OpenRouter 免费日池（50 次/天，UTC 00:00 重置），支持 openrouter/free 自动路由与 Nemotron 3 Ultra 550B (1M) 等 12 款零成本免费大模型，不扣 AGY。',
    how_to_use:
      '已接入 Wind Core 与 Lumi AI 连接器，实时同步每日剩余次数。',
    url: 'https://openrouter.ai/models?max_price=0',
    tags: ['50次/天', '1M上下文', '已接入', '不扣AGY'],
    status: 'active',
    priority: 90,
  },
];

let tableEnsured = false;

export async function ensurePerksTableAndSeed(db: DbAdapter): Promise<void> {
  if (!tableEnsured) {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS ai_perks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        vendor TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'independent_quota',
        is_independent INTEGER NOT NULL DEFAULT 1,
        summary TEXT NOT NULL DEFAULT '',
        how_to_use TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        tags_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'unread',
        priority INTEGER NOT NULL DEFAULT 80,
        source TEXT NOT NULL DEFAULT 'curated',
        expires_at_ms INTEGER,
        discovered_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_perks_status_prio ON ai_perks(status, priority DESC, updated_at_ms DESC);
    `);
    tableEnsured = true;
  }

  const now = Date.now();
  for (const seed of CURATED_SEED_PERKS) {
    await db.run(
      `INSERT OR IGNORE INTO ai_perks
        (id, title, vendor, category, is_independent, summary, how_to_use, url, tags_json, status, priority, source, expires_at_ms, discovered_at_ms, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'curated', NULL, ?, ?)`,
      [
        seed.id,
        seed.title,
        seed.vendor,
        seed.category,
        seed.is_independent ? 1 : 0,
        seed.summary,
        seed.how_to_use,
        seed.url,
        JSON.stringify(seed.tags),
        seed.status,
        seed.priority,
        now,
        now,
      ]
    );
  }
}

export async function listPerks(
  db: DbAdapter,
  piOAuth?: PiOAuthHealth
): Promise<PerksResponse> {
  await ensurePerksTableAndSeed(db);
  const rows = await db.all<PerkRow>(
    `SELECT * FROM ai_perks
      ORDER BY
        CASE status
          WHEN 'unread' THEN 0
          WHEN 'active' THEN 1
          WHEN 'claimed' THEN 2
          ELSE 3
        END ASC,
        priority DESC,
        updated_at_ms DESC`
  );
  const items = rows.map(rowToItem);
  const unreadCount = items.filter((i) => i.status === 'unread').length;
  let lastScanAtMs: number | null = null;
  try {
    const row = await db.first<{ value_json: string }>(
      `SELECT value_json FROM app_settings WHERE key = 'perks_last_scan_ms'`
    );
    if (row?.value_json) {
      const parsed = Number(JSON.parse(row.value_json));
      if (Number.isFinite(parsed) && parsed > 0) lastScanAtMs = parsed;
    }
  } catch {
    // ignore
  }
  return {
    items,
    unread_count: unreadCount,
    last_scan_at_ms: lastScanAtMs,
    ...(piOAuth ? { pi_oauth: piOAuth } : {}),
  };
}

interface WatchRepo {
  repo: string;
  vendor: string;
  label: string;
}

const WATCH_GITHUB_REPOS: ReadonlyArray<WatchRepo> = [
  { repo: 'anomalyco/opencode', vendor: 'OpenCode', label: 'OpenCode' },
  { repo: 'openai/codex', vendor: 'OpenAI Codex', label: 'Codex CLI' },
  { repo: 'google-gemini/gemini-cli', vendor: 'Google Gemini CLI', label: 'Gemini CLI' },
  { repo: 'anthropics/claude-code', vendor: 'Claude Code', label: 'Claude Code' },
];

const HIGH_SIGNAL_RELEASE_RE =
  /(per[- ]user\s+quota|google[- ]ai[- ]ultra|independent\s+(?:quota|allowance|pool)|free\s+(?:tier|plan|models?|credits?|quota)|monthly\s+allowance|oauth\s+(?:login|plan|subscription|quota)|developer\s+credits)/i;

function extractHighlightLines(body: string): string {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s\-*#]+/, '').trim())
    .filter((l) => l.length >= 12 && HIGH_SIGNAL_RELEASE_RE.test(l));
  if (lines.length === 0) return '';
  return lines.slice(0, 2).join('；').slice(0, 220);
}

/**
 * 定时 / 手动巡检高信噪比情报源：
 * 1. OpenRouter 官方免费模型池 (:free) 实时模型数量与头部旗舰刷新
 * 2. 主流 AI CLI 客户端最新 Release（仅匹配独立额度 / 免费层 / OAuth 订阅接入关键词，拒绝水文）
 * 发现高优先级新情报时自动复用 Lumi AI Webhook 预警渠道推送
 */
export async function scanLivePerks(db: DbAdapter): Promise<{
  ok: boolean;
  added: number;
  updated: number;
  scanned_sources: string[];
  new_titles: string[];
}> {
  await ensurePerksTableAndSeed(db);
  const now = Date.now();
  let added = 0;
  let updated = 0;
  const scannedSources: string[] = [];
  const newTitles: string[] = [];

  // 1. OpenRouter 实时免费模型巡检
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Accept: 'application/json', 'User-Agent': 'LumiAI-PerkRadar/1.0' },
      signal: AbortSignal.timeout(10_000),
    });
    if (resp.ok) {
      scannedSources.push('openrouter:free');
      const json = (await resp.json()) as {
        data?: Array<{
          id?: string;
          name?: string;
          context_length?: number;
          pricing?: { prompt?: string; completion?: string };
        }>;
      };
      const freeModels = (json.data || []).filter(
        (m) =>
          typeof m.id === 'string' &&
          (m.id.endsWith(':free') ||
            (Number(m.pricing?.prompt) === 0 && Number(m.pricing?.completion) === 0)) &&
          Number(m.context_length || 0) >= 32_000
      );
      if (freeModels.length > 0) {
        const flagship = freeModels
          .filter((m) => /deepseek|gemini|qwen|llama-4|claude|gpt|glm|kimi|mistral/i.test(m.id || ''))
          .slice(0, 4)
          .map((m) => (m.id || '').replace(/:free$/, ''));
        const topList = (flagship.length > 0 ? flagship : freeModels.slice(0, 4).map((m) => m.id || '')).join(' / ');
        const summary = `当前实时检测到 ${freeModels.length} 个 32K+ 上下文免费模型（:free 独立免费池，不扣 AGY），含：${topList}。`;
        const res = await db.run(
          `UPDATE ai_perks SET summary = ?, updated_at_ms = ? WHERE id = 'openrouter-free-models'`,
          [summary, now]
        );
        if (res.changes > 0) updated++;
      }
    }
  } catch {
    // network error — skip cleanly
  }

  // 2. 主流 AI 客户端 GitHub Releases 巡检（抓下一个类似 Pi Google AI Ultra 的独立额度接入）
  for (const target of WATCH_GITHUB_REPOS) {
    try {
      const resp = await fetch(`https://api.github.com/repos/${target.repo}/releases?per_page=3`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'LumiAI-PerkRadar/1.0',
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (!resp.ok) continue;
      scannedSources.push(`github:${target.repo}`);
      const releases = (await resp.json()) as Array<{
        tag_name?: string;
        name?: string;
        body?: string;
        html_url?: string;
        published_at?: string;
        draft?: boolean;
        prerelease?: boolean;
      }>;
      for (const rel of releases) {
        if (!rel || rel.draft || !rel.tag_name) continue;
        const body = String(rel.body || '');
        if (!HIGH_SIGNAL_RELEASE_RE.test(body)) continue;
        const pubMs = rel.published_at ? Date.parse(rel.published_at) : now;
        // 仅收录近 45 天内的版本更新，避免刷出陈年旧闻
        if (Number.isFinite(pubMs) && now - pubMs > 45 * 86400_000) continue;

        const highlight = extractHighlightLines(body);
        if (!highlight) continue;
        const slugTag = String(rel.tag_name)
          .toLowerCase()
          .replace(/[^a-z0-9._-]+/g, '-')
          .slice(0, 32);
        const perkId = `gh-${target.repo.replace('/', '-')}-${slugTag}`.slice(0, 64);
        const title = `${target.label} ${rel.tag_name}：检测到额度 / 订阅 / 免费通道更新`;
        const res = await db.run(
          `INSERT OR IGNORE INTO ai_perks
            (id, title, vendor, category, is_independent, summary, how_to_use, url, tags_json, status, priority, source, expires_at_ms, discovered_at_ms, updated_at_ms)
           VALUES (?, ?, ?, 'release_radar', 1, ?, ?, ?, ?, 'unread', 84, 'github_release', NULL, ?, ?)`,
          [
            perkId,
            title,
            target.vendor,
            highlight,
            `打开 Release 详情核对最新免费额度 / OAuth 独立池接入方式，确认可用后可在 Wind 或 Wind Core 中绑定。`,
            rel.html_url || `https://github.com/${target.repo}/releases`,
            JSON.stringify(['版本雷达', target.label, '待核验']),
            Number.isFinite(pubMs) ? pubMs : now,
            now,
          ]
        );
        if (res.changes > 0) {
          added++;
          newTitles.push(title);
        }
      }
    } catch {
      // rate limit or transient failure — continue other sources
    }
  }

  await db
    .run(
      `INSERT INTO app_settings (key, value_json, updated_at_ms) VALUES ('perks_last_scan_ms', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_ms = excluded.updated_at_ms`,
      [JSON.stringify(now), now]
    )
    .catch(() => {});

  // 发现新羊毛时复用 Lumi AI Webhook 通知主人
  if (newTitles.length > 0) {
    try {
      const row = await db.first<{ value_json: string }>(
        `SELECT value_json FROM app_settings WHERE key = 'alert_config'`
      );
      if (row?.value_json) {
        const alertCfg = JSON.parse(row.value_json) as AlertConfig;
        if (alertCfg.enabled && alertCfg.webhook_url) {
          await dispatchWebhookMessage(
            alertCfg,
            `发现 ${newTitles.length} 条新 AI 额度/福利情报`,
            `Lumi AI 羊毛雷达发现新情报：\n- ${newTitles.slice(0, 5).join('\n- ')}\n打开 Wind 或 Wind Core 查看详情。`
          );
        }
      }
    } catch {
      // ignore webhook errors
    }
  }

  return {
    ok: true,
    added,
    updated,
    scanned_sources: scannedSources,
    new_titles: newTitles,
  };
}
