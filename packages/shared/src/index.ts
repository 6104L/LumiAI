export type Provider =
  | 'gemini'
  | 'claude'
  | 'openai'
  | 'deepseek'
  | 'qwen'
  | 'kimi'
  | 'zhipu'
  | 'doubao'
  | 'minimax'
  | 'hunyuan'
  | 'grok'
  | 'mimo'
  | 'mistral'
  | 'ernie'
  | 'other';
export type PlatformKey =
  | 'antigravity'
  | 'pi'
  | 'claude_code'
  | 'claude'
  | 'codex'
  | 'chatgpt'
  | 'deepseek'
  | 'gemini'
  | 'ai_studio'
  | 'qwen'
  | 'kimi'
  | 'zhipu'
  | 'doubao'
  | 'minimax'
  | 'hunyuan'
  | 'grok'
  | 'mimo'
  | 'mistral'
  | 'ernie';
export type PlatformFilter = PlatformKey | 'all';
export type RangeKey = 'today' | 'day' | '7d' | '30d' | 'all';
export type UnitMode = 'cn' | 'en'; // 万/亿 vs M/B
export type PlanTier = 'free' | 'pro' | 'ultra';
export type PlanTierSetting = 'auto' | PlanTier;

export const PLAN_TIER_META: Record<
  PlanTier,
  { label: string; defaultGeminiBudget: number; defaultClaudeBudget: number }
> = {
  free: { label: 'Free', defaultGeminiBudget: 30, defaultClaudeBudget: 15 },
  pro: { label: 'Pro', defaultGeminiBudget: 120, defaultClaudeBudget: 60 },
  ultra: { label: 'Ultra', defaultGeminiBudget: 300, defaultClaudeBudget: 150 },
};

/**
 * 严谨解析成员套餐档位（不再靠用量瞎猜）：
 * 1. 若管理员为该成员手动指定了 free / pro / ultra，则直接使用
 * 2. 否则继承家庭组管理员 (owner) 的套餐档位（默认 ultra）
 */
export function resolveMemberPlanTier(opts: {
  memberSetting?: string | null;
  ownerSetting?: string | null;
  isOwner?: boolean;
}): { tier: PlanTier; source: 'manual' | 'inherited' } {
  const m = (opts.memberSetting || 'auto').toLowerCase();
  if (m === 'free' || m === 'pro' || m === 'ultra') {
    return { tier: m, source: 'manual' };
  }
  if (opts.isOwner) {
    return { tier: 'ultra', source: 'manual' };
  }
  const o = (opts.ownerSetting || 'ultra').toLowerCase();
  const ownerTier: PlanTier = o === 'free' || o === 'pro' || o === 'ultra' ? o : 'ultra';
  return { tier: ownerTier, source: 'inherited' };
}

export interface ModelPricing {
  model_id: string;
  display_name: string;
  provider: Provider;
  color: string;
  input_per_m: number;
  cache_read_per_m: number;
  cache_write_per_m: number;
  output_per_m: number;
}

export interface IngestUsageEvent {
  session_key?: string;
  parent_key?: string;
  response_key?: string;
  region?: 'international'|'china';
  event_key: string;
  occurred_at_ms: number;
  local_date: string;
  platform?: PlatformKey;
  model_id: string;
  model_display?: string;
  provider?: Provider;
  input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens?: number;
  output_tokens: number;
  thinking_tokens?: number;
  source?: string;
}

export type QuotaPoolKey = 'gemini' | 'claude' | 'gemini_5h' | 'claude_5h' | 'pi_gemini' | 'codex' | 'codex_5h';
export type ProvenanceTag = 'official_live' | 'local_exact' | 'api_balance' | 'estimated_import' | 'manual' | 'none';

export type AiPerkCategory = 'independent_quota' | 'free_tier' | 'member_perk' | 'release_radar';
export type AiPerkStatus = 'unread' | 'active' | 'claimed' | 'dismissed';

export interface AiPerkItem {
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
  source: string;
  expires_at_ms: number | null;
  discovered_at_ms: number;
  updated_at_ms: number;
}

export interface PiOAuthHealth {
  connected: boolean;
  days_left: number | null;
  updated_at_ms: number | null;
  needs_relogin_soon: boolean;
}

export interface PerksResponse {
  items: AiPerkItem[];
  unread_count: number;
  last_scan_at_ms: number | null;
  pi_oauth?: PiOAuthHealth;
}

export interface PlatformTabsConfig {
  order: PlatformKey[];
  pinned: PlatformKey[];
  hidden: PlatformKey[];
}

export interface ApiConnectorView {
  id: string;
  platform: PlatformKey | 'openrouter' | 'oneapi';
  label: string;
  member_id: string;
  api_key_masked: string;
  base_url: string;
  enabled: boolean;
  last_balance: number | null;
  last_currency: string;
  last_sync_ms: number | null;
  last_error: string;
}

export interface AlertConfig {
  enabled: boolean;
  webhook_type: 'pushplus' | 'serverchan' | 'wecom' | 'qmsg' | 'feishu' | 'dingtalk' | 'telegram' | 'generic';
  webhook_url: string;
  telegram_chat_id?: string;
  low_balance_cny: number;
  daily_cost_usd: number;
  quota_low_pct: number;
}

export interface QuotaInput {
  pool: QuotaPoolKey;
  source: 'auto' | 'manual';
  remaining_pct: number;
  weekly_budget_usd?: number;
  reset_at_ms?: number | null;
  observed_at_ms?: number;
  note?: string;
}

export interface PoolQuotaView {
  guidance?: string;
  stale?: boolean;
  pool: QuotaPoolKey;
  label: string;
  window_label?: string;
  remaining_pct: number;
  source: 'auto' | 'manual' | 'estimated';
  reset_at_ms: number | null;
  reset_label: string;
  weekly_budget_usd: number;
  spent_since_snapshot_usd: number;
  observed_at_ms: number | null;
  burn_rate_per_day_usd?: number;
  estimated_hours_left?: number | null;
  period_tokens?: number;
  period_cost_usd?: number;
}

export interface ModelBreakdownItem {
  model_id: string;
  display_name: string;
  provider: Provider;
  color: string;
  total_tokens: number;
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  cost_usd: number;
  token_share_pct: number;
  cost_share_pct: number;
}

export interface PlatformSummaryItem {
  platform: PlatformKey;
  label: string;
  color: string;
  total_tokens: number;
  cost_usd: number;
  event_count: number;
  share_pct: number;
  provenance?: ProvenanceTag;
  provenance_label?: string;
}

export interface HeatmapDay {
  date: string; // YYYY-MM-DD
  week_index: number; // 1-based
  day_of_week: number; // 1=Mon .. 7=Sun
  total_tokens: number;
  input_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  cost_usd: number;
  event_count: number;
  level: 0 | 1 | 2 | 3 | 4;
  top_model: string | null;
}

export interface MemberBreakdownSegment {
  key: string;
  label: string;
  color: string;
  tokens: number;
  cost_usd: number;
  token_pct: number;
  cost_pct: number;
}

export interface MemberSummary {
  id: string;
  name: string;
  role: 'admin' | 'member';
  color: string;
  is_active: boolean;
  plan_tier: PlanTier;
  plan_setting: PlanTierSetting;
  plan_source: 'manual' | 'inherited';
  total_tokens: number;
  cost_usd: number;
  today_cost_usd: number;
  top_model: string | null;
  segments?: MemberBreakdownSegment[];
  share_pct: number;
  last_seen_at_ms: number | null;
  device_count: number;
}

export interface DeepSeekBalanceView {
  configured: boolean;
  currency: string;
  total_balance: number;
  granted_balance: number;
  topped_up_balance: number;
  is_available: boolean;
  observed_at_ms: number | null;
}

export interface FreeQuotaPoolView {
  id: string;
  label: string;
  tag: string;
  unit: 'requests' | 'usd' | 'status';
  used: number;
  limit: number;
  remaining: number;
  remaining_pct: number;
  reset_label: string;
  status_text: string;
  accent: string;
  source: 'live_api' | 'perk_active';
  detail?: string;
  observed_at_ms: number;
}

export type GrokWeek = {
  start:number; end:number; at:number; used:number; firstAt:number; firstUsed:number;
  bot:number|null; chat:number|null; imagine:number|null;
  total:number; input:number; cached:number; cacheWrite:number; output:number; events:number;
  measured:number; missing:number; priced:number; usd:number|null; closed:boolean;
};
export type GrokReport = {
  history:{events:number;total:number};
  success:number|null; attempt:number|null; error:string|null; stale:boolean; weeks:GrokWeek[];
};

export interface DashboardResponse {
  meter?: unknown;
  grok?: GrokReport;
  updated_at_ms: number;
  platform: PlatformFilter;
  range: RangeKey;
  date?: string;
  member_id: string | 'all';
  is_admin: boolean;
  member_count: number;
  plan: {
    tier: PlanTier;
    setting: PlanTierSetting;
    source: 'manual' | 'inherited';
  };
  deepseek_balance?: DeepSeekBalanceView;
  quotas: {
    codex?: PoolQuotaView;
    gemini: PoolQuotaView;
    claude: PoolQuotaView;
    pi_gemini?: PoolQuotaView;
  };
  quotas_5h?: {
    codex?: PoolQuotaView;
    gemini: PoolQuotaView;
    claude: PoolQuotaView;
  };
  free_pools?: FreeQuotaPoolView[];
  platform_tabs?: PlatformTabsConfig;
  connectors?: ApiConnectorView[];
  totals: {
    total_tokens: number;
    input_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    output_tokens: number;
    thinking_tokens: number;
    cache_hit_pct: number;
    cost_usd: number;
    event_count: number;
  };
  platforms: PlatformSummaryItem[];
  models: ModelBreakdownItem[];
  heatmap: {
    start_date: string;
    total_weeks: number;
    current_week: number;
    days: HeatmapDay[];
  };
  members: MemberSummary[];
}

export const PLATFORM_META: Record<PlatformKey, { label: string; color: string; group?: 'main' | 'cn' }> = {
  antigravity: { label: 'Antigravity', color: '#689f4e', group: 'main' },
  pi: { label: 'Pi', color: '#8b5cf6', group: 'main' },
  claude_code: { label: 'Claude Code', color: '#ea580c', group: 'main' },
  claude: { label: 'Claude', color: '#f97316', group: 'main' },
  codex: { label: 'Codex', color: '#10b981', group: 'main' },
  chatgpt: { label: 'ChatGPT', color: '#14b8a6', group: 'main' },
  deepseek: { label: 'DeepSeek', color: '#3b82f6', group: 'main' },
  gemini: { label: 'Gemini', color: '#0ea5e9', group: 'main' },
  ai_studio: { label: 'AI Studio', color: '#8b5cf6', group: 'main' },
  qwen: { label: '通义千问', color: '#6366f1', group: 'cn' },
  kimi: { label: 'Kimi', color: '#0ea5e9', group: 'cn' },
  zhipu: { label: '智谱 GLM', color: '#2563eb', group: 'cn' },
  doubao: { label: '豆包', color: '#06b6d4', group: 'cn' },
  minimax: { label: 'MiniMax', color: '#ec4899', group: 'cn' },
  hunyuan: { label: '腾讯混元', color: '#14b8a6', group: 'cn' },
  grok: { label: 'Grok', color: '#334155', group: 'cn' },
  mimo: { label: '小米 MiMo', color: '#f97316', group: 'cn' },
  mistral: { label: 'Mistral', color: '#ef4444', group: 'cn' },
  ernie: { label: '文心一言', color: '#2563eb', group: 'cn' },
};

export const DEFAULT_PRICING: Record<string, ModelPricing> = {
  'gemini-4-neon': {
    model_id: 'gemini-4-neon',
    display_name: 'Gemini 4 Neon',
    provider: 'gemini',
    color: '#e87979',
    input_per_m: 1.25,
    cache_read_per_m: 0.125,
    cache_write_per_m: 0.3125,
    output_per_m: 10.0,
  },
  'gemini-4-argon': {
    model_id: 'gemini-4-argon',
    display_name: 'Gemini 4 Argon',
    provider: 'gemini',
    color: '#38bdf8',
    input_per_m: 0.8,
    cache_read_per_m: 0.08,
    cache_write_per_m: 0.2,
    output_per_m: 6.0,
  },
  'gemini-4-carbon': {
    model_id: 'gemini-4-carbon',
    display_name: 'Gemini 4 Carbon',
    provider: 'gemini',
    color: '#a78bfa',
    input_per_m: 1.5,
    cache_read_per_m: 0.15,
    cache_write_per_m: 0.375,
    output_per_m: 12.0,
  },
  'gemini-4-hydrogen': {
    model_id: 'gemini-4-hydrogen',
    display_name: 'Gemini 4 Hydrogen',
    provider: 'gemini',
    color: '#4ade80',
    input_per_m: 0.3,
    cache_read_per_m: 0.03,
    cache_write_per_m: 0.075,
    output_per_m: 2.5,
  },
  'gemini-3-5-flash-lite': {
    model_id: 'gemini-3-5-flash-lite',
    display_name: 'Gemini 3.5 Flash-Lite',
    provider: 'gemini',
    color: '#2dd4bf',
    input_per_m: 0.1,
    cache_read_per_m: 0.01,
    cache_write_per_m: 0.025,
    output_per_m: 0.4,
  },
  'gemini-3-1-pro': {
    model_id: 'gemini-3-1-pro',
    display_name: 'Gemini 3.1 Pro',
    provider: 'gemini',
    color: '#60a5fa',
    input_per_m: 1.25,
    cache_read_per_m: 0.125,
    cache_write_per_m: 0.3125,
    output_per_m: 10.0,
  },
  'gemini-3-pro': {
    model_id: 'gemini-3-pro',
    display_name: 'Gemini 3 Pro',
    provider: 'gemini',
    color: '#22d3ee',
    input_per_m: 1.25,
    cache_read_per_m: 0.125,
    cache_write_per_m: 0.3125,
    output_per_m: 10.0,
  },
  'gemini-3-flash': {
    model_id: 'gemini-3-flash',
    display_name: 'Gemini 3 Flash',
    provider: 'gemini',
    color: '#34d399',
    input_per_m: 0.15,
    cache_read_per_m: 0.015,
    cache_write_per_m: 0.0375,
    output_per_m: 0.6,
  },
  'gemini-2-5-pro': {
    model_id: 'gemini-2-5-pro',
    display_name: 'Gemini 2.5 Pro',
    provider: 'gemini',
    color: '#818cf8',
    input_per_m: 1.25,
    cache_read_per_m: 0.125,
    cache_write_per_m: 0.3125,
    output_per_m: 10.0,
  },
  'gemini-2-5-flash': {
    model_id: 'gemini-2-5-flash',
    display_name: 'Gemini 2.5 Flash',
    provider: 'gemini',
    color: '#2dd4bf',
    input_per_m: 0.15,
    cache_read_per_m: 0.015,
    cache_write_per_m: 0.0375,
    output_per_m: 0.6,
  },
  'claude-opus-5-5': {
    model_id: 'claude-opus-5-5',
    display_name: 'Claude Opus 5.5',
    provider: 'claude',
    color: '#f59e0b',
    input_per_m: 15.0,
    cache_read_per_m: 1.5,
    cache_write_per_m: 18.75,
    output_per_m: 75.0,
  },
  'claude-opus-4-6': {
    model_id: 'claude-opus-4-6',
    display_name: 'Claude Opus 4.6',
    provider: 'claude',
    color: '#fb923c',
    input_per_m: 15.0,
    cache_read_per_m: 1.5,
    cache_write_per_m: 18.75,
    output_per_m: 75.0,
  },
  'claude-sonnet-4-6': {
    model_id: 'claude-sonnet-4-6',
    display_name: 'Claude Sonnet 4.6',
    provider: 'claude',
    color: '#f97316',
    input_per_m: 3.0,
    cache_read_per_m: 0.3,
    cache_write_per_m: 3.75,
    output_per_m: 15.0,
  },
  'claude-haiku-4-5': {
    model_id: 'claude-haiku-4-5',
    display_name: 'Claude Haiku 4.5',
    provider: 'claude',
    color: '#fdba74',
    input_per_m: 0.8,
    cache_read_per_m: 0.08,
    cache_write_per_m: 1.0,
    output_per_m: 4.0,
  },
  // Local cost estimate only. The Codex subscription quota comes from telemetry.
  'gpt-6-3-astra': {
    model_id: 'gpt-6-3-astra',
    display_name: 'GPT-6.3 Astra',
    provider: 'openai',
    color: '#059669',
    input_per_m: 8.0,
    cache_read_per_m: 0.4,
    cache_write_per_m: 0,
    output_per_m: 40.0,
  },
  'gpt-6-2-astra': {
    model_id: 'gpt-6-2-astra',
    display_name: 'GPT-6.2 Astra',
    provider: 'openai',
    color: '#10b981',
    input_per_m: 8.0,
    cache_read_per_m: 0.4,
    cache_write_per_m: 0,
    output_per_m: 40.0,
  },
  'gpt-6-2-sol': {
    model_id: 'gpt-6-2-sol',
    display_name: 'GPT-6.2 Sol',
    provider: 'openai',
    color: '#34d399',
    input_per_m: 2.5,
    cache_read_per_m: 0.25,
    cache_write_per_m: 0,
    output_per_m: 15.0,
  },
  'gpt-6-1-terra': {
    model_id: 'gpt-6-1-terra',
    display_name: 'GPT-6.1 Terra',
    provider: 'openai',
    color: '#2dd4bf',
    input_per_m: 2.5,
    cache_read_per_m: 0.25,
    cache_write_per_m: 0,
    output_per_m: 15.0,
  },
  'gpt-6-1-sol': {
    model_id: 'gpt-6-1-sol',
    display_name: 'GPT-6.1 Sol',
    provider: 'openai',
    color: '#14b8a6',
    input_per_m: 2.0,
    cache_read_per_m: 0.2,
    cache_write_per_m: 0,
    output_per_m: 12.0,
  },
  'gpt-6-astra': {
    model_id: 'gpt-6-astra',
    display_name: 'GPT-6 Astra',
    provider: 'openai',
    color: '#0d9488',
    input_per_m: 6.0,
    cache_read_per_m: 0.3,
    cache_write_per_m: 0,
    output_per_m: 30.0,
  },
  'gpt-6-luna': {
    model_id: 'gpt-6-luna',
    display_name: 'GPT-6 Luna',
    provider: 'openai',
    color: '#5eead4',
    input_per_m: 1.0,
    cache_read_per_m: 0.1,
    cache_write_per_m: 0,
    output_per_m: 5.0,
  },
  'gpt-5-codex': {
    model_id: 'gpt-5-codex',
    display_name: 'GPT-5 Codex',
    provider: 'openai',
    color: '#14b8a6',
    input_per_m: 2.0,
    cache_read_per_m: 0.2,
    cache_write_per_m: 0,
    output_per_m: 10.0,
  },
  'gpt-5': {
    model_id: 'gpt-5',
    display_name: 'GPT-5',
    provider: 'openai',
    color: '#059669',
    input_per_m: 1.25,
    cache_read_per_m: 0.125,
    cache_write_per_m: 0,
    output_per_m: 10.0,
  },
  'gpt-4o': {
    model_id: 'gpt-4o',
    display_name: 'GPT-4o',
    provider: 'openai',
    color: '#34d399',
    input_per_m: 2.5,
    cache_read_per_m: 1.25,
    cache_write_per_m: 0,
    output_per_m: 10.0,
  },
  o3: {
    model_id: 'o3',
    display_name: 'OpenAI o3',
    provider: 'openai',
    color: '#06b6d4',
    input_per_m: 2.0,
    cache_read_per_m: 0.5,
    cache_write_per_m: 0,
    output_per_m: 8.0,
  },
  'o4-mini': {
    model_id: 'o4-mini',
    display_name: 'OpenAI o4-mini',
    provider: 'openai',
    color: '#22d3ee',
    input_per_m: 1.1,
    cache_read_per_m: 0.275,
    cache_write_per_m: 0,
    output_per_m: 4.4,
  },
  'openai-other': {
    model_id: 'openai-other',
    display_name: 'OpenAI 其他',
    provider: 'openai',
    color: '#10b981',
    input_per_m: 2.0,
    cache_read_per_m: 0.25,
    cache_write_per_m: 0,
    output_per_m: 10.0,
  },
  'deepseek-r1': {
    model_id: 'deepseek-r1',
    display_name: 'DeepSeek R1',
    provider: 'deepseek',
    color: '#3b82f6',
    input_per_m: 0.55,
    cache_read_per_m: 0.14,
    cache_write_per_m: 0,
    output_per_m: 2.19,
  },
  'deepseek-v3': {
    model_id: 'deepseek-v3',
    display_name: 'DeepSeek V3',
    provider: 'deepseek',
    color: '#6366f1',
    input_per_m: 0.27,
    cache_read_per_m: 0.07,
    cache_write_per_m: 0,
    output_per_m: 1.1,
  },
  'deepseek-flash': {
    model_id: 'deepseek-flash',
    display_name: 'DeepSeek Flash',
    provider: 'deepseek',
    color: '#06b6d4',
    input_per_m: 0.14,
    cache_read_per_m: 0.035,
    cache_write_per_m: 0,
    output_per_m: 0.56,
  },
  'qwen-max': {
    model_id: 'qwen-max',
    display_name: 'Qwen Max',
    provider: 'qwen',
    color: '#6366f1',
    input_per_m: 0.35,
    cache_read_per_m: 0.08,
    cache_write_per_m: 0,
    output_per_m: 1.4,
  },
  'qwen-plus': {
    model_id: 'qwen-plus',
    display_name: 'Qwen Plus',
    provider: 'qwen',
    color: '#818cf8',
    input_per_m: 0.12,
    cache_read_per_m: 0.03,
    cache_write_per_m: 0,
    output_per_m: 0.36,
  },
  'qwen-coder': {
    model_id: 'qwen-coder',
    display_name: 'Qwen Coder',
    provider: 'qwen',
    color: '#4f46e5',
    input_per_m: 0.15,
    cache_read_per_m: 0.04,
    cache_write_per_m: 0,
    output_per_m: 0.45,
  },
  'kimi-k2': {
    model_id: 'kimi-k2',
    display_name: 'Kimi K2',
    provider: 'kimi',
    color: '#0ea5e9',
    input_per_m: 0.55,
    cache_read_per_m: 0.14,
    cache_write_per_m: 0,
    output_per_m: 2.2,
  },
  'moonshot-v1': {
    model_id: 'moonshot-v1',
    display_name: 'Moonshot v1',
    provider: 'kimi',
    color: '#38bdf8',
    input_per_m: 0.8,
    cache_read_per_m: 0.2,
    cache_write_per_m: 0,
    output_per_m: 1.6,
  },
  'glm-4-5': {
    model_id: 'glm-4-5',
    display_name: 'GLM-4.5',
    provider: 'zhipu',
    color: '#2563eb',
    input_per_m: 0.5,
    cache_read_per_m: 0.1,
    cache_write_per_m: 0,
    output_per_m: 2.0,
  },
  'glm-4-flash': {
    model_id: 'glm-4-flash',
    display_name: 'GLM-4 Flash',
    provider: 'zhipu',
    color: '#60a5fa',
    input_per_m: 0.05,
    cache_read_per_m: 0.01,
    cache_write_per_m: 0,
    output_per_m: 0.15,
  },
  'doubao-1-5-pro': {
    model_id: 'doubao-1-5-pro',
    display_name: 'Doubao 1.5 Pro',
    provider: 'doubao',
    color: '#06b6d4',
    input_per_m: 0.12,
    cache_read_per_m: 0.03,
    cache_write_per_m: 0,
    output_per_m: 0.3,
  },
  'doubao-seed': {
    model_id: 'doubao-seed',
    display_name: 'Doubao Seed',
    provider: 'doubao',
    color: '#22d3ee',
    input_per_m: 0.2,
    cache_read_per_m: 0.05,
    cache_write_per_m: 0,
    output_per_m: 0.8,
  },
  'minimax-m1': {
    model_id: 'minimax-m1',
    display_name: 'MiniMax M1',
    provider: 'minimax',
    color: '#ec4899',
    input_per_m: 0.4,
    cache_read_per_m: 0.1,
    cache_write_per_m: 0,
    output_per_m: 1.6,
  },
  'hunyuan-t1': {
    model_id: 'hunyuan-t1',
    display_name: '混元 T1',
    provider: 'hunyuan',
    color: '#14b8a6',
    input_per_m: 0.15,
    cache_read_per_m: 0.04,
    cache_write_per_m: 0,
    output_per_m: 0.6,
  },
  'grok-4': {
    model_id: 'grok-4',
    display_name: 'Grok 4',
    provider: 'grok',
    color: '#334155',
    input_per_m: 3.0,
    cache_read_per_m: 0.75,
    cache_write_per_m: 0,
    output_per_m: 15.0,
  },
  'grok-3-mini': {
    model_id: 'grok-3-mini',
    display_name: 'Grok 3 Mini',
    provider: 'grok',
    color: '#64748b',
    input_per_m: 0.3,
    cache_read_per_m: 0.08,
    cache_write_per_m: 0,
    output_per_m: 0.5,
  },
  'mimo-v2-pro': {
    model_id: 'mimo-v2-pro',
    display_name: 'MiMo V2.6 Pro',
    provider: 'mimo',
    color: '#f97316',
    input_per_m: 0.4,
    cache_read_per_m: 0.1,
    cache_write_per_m: 0,
    output_per_m: 1.6,
  },
  'mimo-v2-flash': {
    model_id: 'mimo-v2-flash',
    display_name: 'MiMo V2.6 Flash',
    provider: 'mimo',
    color: '#fb923c',
    input_per_m: 0.1,
    cache_read_per_m: 0.03,
    cache_write_per_m: 0,
    output_per_m: 0.4,
  },
  'mistral-large': {
    model_id: 'mistral-large',
    display_name: 'Mistral Large',
    provider: 'mistral',
    color: '#ef4444',
    input_per_m: 2.0,
    cache_read_per_m: 0.5,
    cache_write_per_m: 0,
    output_per_m: 6.0,
  },
  codestral: {
    model_id: 'codestral',
    display_name: 'Codestral',
    provider: 'mistral',
    color: '#f87171',
    input_per_m: 0.3,
    cache_read_per_m: 0.08,
    cache_write_per_m: 0,
    output_per_m: 0.9,
  },
  'ernie-4-5': {
    model_id: 'ernie-4-5',
    display_name: '文心 4.5',
    provider: 'ernie',
    color: '#2563eb',
    input_per_m: 0.55,
    cache_read_per_m: 0.14,
    cache_write_per_m: 0,
    output_per_m: 2.2,
  },
  'ernie-x1': {
    model_id: 'ernie-x1',
    display_name: '文心 X1',
    provider: 'ernie',
    color: '#3b82f6',
    input_per_m: 0.3,
    cache_read_per_m: 0.08,
    cache_write_per_m: 0,
    output_per_m: 1.2,
  },
  'claude-series': {
    model_id: 'claude-series',
    display_name: 'Claude 系列',
    provider: 'claude',
    color: '#fb923c',
    input_per_m: 3.0,
    cache_read_per_m: 0.3,
    cache_write_per_m: 3.75,
    output_per_m: 15.0,
  },
  'gemini-other': {
    model_id: 'gemini-other',
    display_name: 'Gemini 其他',
    provider: 'gemini',
    color: '#60a5fa',
    input_per_m: 0.5,
    cache_read_per_m: 0.05,
    cache_write_per_m: 0.125,
    output_per_m: 3.0,
  },
  // Gemini 网页端独立模型（使用独立会员网页额度，与 Antigravity 完全隔离，费率置 0 避免污染 API/AGY USD 核算）
  // 实证具体模型：Helium（Web）/ Neon（Web）/ Carbon（Web）；保留历史 High（Web）/ Light（Web）不混淆
  'gemini-web-helium': {
    model_id: 'gemini-web-helium',
    display_name: 'Helium（Web）',
    provider: 'gemini',
    color: '#06b6d4',
    input_per_m: 0,
    cache_read_per_m: 0,
    cache_write_per_m: 0,
    output_per_m: 0,
  },
  'gemini-web-neon': {
    model_id: 'gemini-web-neon',
    display_name: 'Neon（Web）',
    provider: 'gemini',
    color: '#0284c7',
    input_per_m: 0,
    cache_read_per_m: 0,
    cache_write_per_m: 0,
    output_per_m: 0,
  },
  'gemini-web-carbon': {
    model_id: 'gemini-web-carbon',
    display_name: 'Carbon（Web）',
    provider: 'gemini',
    color: '#0369a1',
    input_per_m: 0,
    cache_read_per_m: 0,
    cache_write_per_m: 0,
    output_per_m: 0,
  },
  'gemini-web-high': {
    model_id: 'gemini-web-high',
    display_name: 'High（Web）',
    provider: 'gemini',
    color: '#0284c7',
    input_per_m: 0,
    cache_read_per_m: 0,
    cache_write_per_m: 0,
    output_per_m: 0,
  },
  'gemini-web-light': {
    model_id: 'gemini-web-light',
    display_name: 'Light（Web）',
    provider: 'gemini',
    color: '#38bdf8',
    input_per_m: 0,
    cache_read_per_m: 0,
    cache_write_per_m: 0,
    output_per_m: 0,
  },
  'gemini-web-code': {
    model_id: 'gemini-web-code',
    display_name: 'Code（Web）',
    provider: 'gemini',
    color: '#0369a1',
    input_per_m: 0,
    cache_read_per_m: 0,
    cache_write_per_m: 0,
    output_per_m: 0,
  },
  'gemini-web-other': {
    model_id: 'gemini-web-other',
    display_name: '未知（Web）',
    provider: 'gemini',
    color: '#7dd3fc',
    input_per_m: 0,
    cache_read_per_m: 0,
    cache_write_per_m: 0,
    output_per_m: 0,
  },
};

export function normalizeModel(rawModel: string, rawDisplay?: string): {
  model_id: string;
  display_name: string;
  provider: Provider;
} {
  const s = `${rawModel || ''} ${rawDisplay || ''}`.toLowerCase();

  // Gemini 网页端模型优先独立归组（带（Web）后缀，永不与 Antigravity 同名模型合并，保留历史 High/Light 不混淆）
  if (s.includes('gemini-web-') || s.includes('（web）') || s.includes('(web)')) {
    if (s.includes('gemini-web-helium') || s.includes('helium（web）') || s.includes('helium(web)')) {
      return { model_id: 'gemini-web-helium', display_name: 'Helium（Web）', provider: 'gemini' };
    }
    if (s.includes('gemini-web-neon') || s.includes('neon（web）') || s.includes('neon(web)')) {
      return { model_id: 'gemini-web-neon', display_name: 'Neon（Web）', provider: 'gemini' };
    }
    if (s.includes('gemini-web-carbon') || s.includes('carbon（web）') || s.includes('carbon(web)')) {
      return { model_id: 'gemini-web-carbon', display_name: 'Carbon（Web）', provider: 'gemini' };
    }
    if (s.includes('gemini-web-high') || s.includes('high（web）') || s.includes('high(web)')) {
      return { model_id: 'gemini-web-high', display_name: 'High（Web）', provider: 'gemini' };
    }
    if (s.includes('gemini-web-light') || s.includes('light（web）') || s.includes('light(web)')) {
      return { model_id: 'gemini-web-light', display_name: 'Light（Web）', provider: 'gemini' };
    }
    if (s.includes('gemini-web-code') || s.includes('code（web）') || s.includes('code(web)')) {
      return { model_id: 'gemini-web-code', display_name: 'Code（Web）', provider: 'gemini' };
    }
    if (s.includes('gemini-web-other') || s.includes('未知（web）')) {
      return { model_id: 'gemini-web-other', display_name: '未知（Web）', provider: 'gemini' };
    }
    const baseId = (rawModel || 'gemini-web-other')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-');
    const cleanDisp = (rawDisplay || rawModel || '未知（Web）').trim();
    return {
      model_id: baseId.startsWith('gemini-web-') ? baseId : `gemini-web-${baseId}`,
      display_name: cleanDisp.includes('Web') ? cleanDisp : `${cleanDisp}（Web）`,
      provider: 'gemini',
    };
  }

  // Gemini 4 系列按具体模型精确细分
  if (s.includes('helium')) return { model_id: 'gemini-4-helium', display_name: 'Gemini 4 Helium', provider: 'gemini' };
  if (s.includes('neon')) return { model_id: 'gemini-4-neon', display_name: 'Gemini 4 Neon', provider: 'gemini' };
  if (s.includes('argon')) return { model_id: 'gemini-4-argon', display_name: 'Gemini 4 Argon', provider: 'gemini' };
  if (s.includes('carbon')) return { model_id: 'gemini-4-carbon', display_name: 'Gemini 4 Carbon', provider: 'gemini' };
  if (s.includes('hydrogen')) return { model_id: 'gemini-4-hydrogen', display_name: 'Gemini 4 Hydrogen', provider: 'gemini' };

  // Gemini 3.x / 2.5 系列（含 Pi / AI Studio & Gemini 网页版常用模型）
  if (s.includes('3.5') || s.includes('3-5')) {
    return { model_id: 'gemini-3-5-flash-lite', display_name: 'Gemini 3.5 Flash-Lite', provider: 'gemini' };
  }
  if (s.includes('3.1') || s.includes('3-1')) {
    return { model_id: 'gemini-3-1-pro', display_name: 'Gemini 3.1 Pro', provider: 'gemini' };
  }
  if (s.includes('gemini-3') || s.includes('gemini 3')) {
    if (s.includes('flash')) return { model_id: 'gemini-3-flash', display_name: 'Gemini 3 Flash', provider: 'gemini' };
    return { model_id: 'gemini-3-pro', display_name: 'Gemini 3 Pro', provider: 'gemini' };
  }
  if (s.includes('2.5') || s.includes('2-5')) {
    if (s.includes('flash')) return { model_id: 'gemini-2-5-flash', display_name: 'Gemini 2.5 Flash', provider: 'gemini' };
    return { model_id: 'gemini-2-5-pro', display_name: 'Gemini 2.5 Pro', provider: 'gemini' };
  }

  // Claude 系列按具体版本细分
  if (s.includes('claude')) {
    if (s.includes('5.5') || s.includes('5-5')) {
      return { model_id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', provider: 'claude' };
    }
    if (s.includes('opus')) return { model_id: 'claude-opus-4-6', display_name: 'Claude Opus 4.6', provider: 'claude' };
    if (s.includes('haiku')) return { model_id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5', provider: 'claude' };
    if (s.includes('sonnet')) return { model_id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6', provider: 'claude' };
    return { model_id: 'claude-series', display_name: 'Claude 系列', provider: 'claude' };
  }

  // OpenAI / Codex 系列按具体版本细分
  if (/\bgpt[- ]6[.-]3[- ]astra\b/.test(s)) {
    return { model_id: 'gpt-6-3-astra', display_name: 'GPT-6.3 Astra', provider: 'openai' };
  }
  if (s.includes('gpt-6.2-astra') || s.includes('gpt-6-2-astra')) {
    return { model_id: 'gpt-6-2-astra', display_name: 'GPT-6.2 Astra', provider: 'openai' };
  }
  if (s.includes('gpt-6.2-sol') || s.includes('gpt-6-2-sol')) {
    return { model_id: 'gpt-6-2-sol', display_name: 'GPT-6.2 Sol', provider: 'openai' };
  }
  if (s.includes('gpt-6.1-terra') || s.includes('gpt-6-1-terra')) {
    return { model_id: 'gpt-6-1-terra', display_name: 'GPT-6.1 Terra', provider: 'openai' };
  }
  if (s.includes('gpt-6.1-sol') || s.includes('gpt-6-1-sol')) {
    return { model_id: 'gpt-6-1-sol', display_name: 'GPT-6.1 Sol', provider: 'openai' };
  }
  if (s.includes('gpt-6-astra') || s.includes('gpt-6.0-astra')) {
    return { model_id: 'gpt-6-astra', display_name: 'GPT-6 Astra', provider: 'openai' };
  }
  if (s.includes('gpt-6-luna') || s.includes('gpt-6.0-luna')) {
    return { model_id: 'gpt-6-luna', display_name: 'GPT-6 Luna', provider: 'openai' };
  }
  if (s.includes('codex')) {
    const clean = (rawDisplay || rawModel || 'GPT-5 Codex').trim();
    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return { model_id: id || 'gpt-5-codex', display_name: clean.toUpperCase().replace(/^GPT/, 'GPT'), provider: 'openai' };
  }
  if (s.includes('gpt-5') || s.includes('gpt 5')) {
    return { model_id: 'gpt-5', display_name: 'GPT-5', provider: 'openai' };
  }
  if (s.includes('gpt-4o') || s.includes('gpt 4o')) {
    return { model_id: 'gpt-4o', display_name: 'GPT-4o', provider: 'openai' };
  }
  if (/\bo4-mini\b/.test(s)) return { model_id: 'o4-mini', display_name: 'OpenAI o4-mini', provider: 'openai' };
  if (/\bo3\b/.test(s)) return { model_id: 'o3', display_name: 'OpenAI o3', provider: 'openai' };
  if (s.includes('gpt-') || s.includes('openai')) {
    const clean = (rawDisplay || rawModel || 'OpenAI').trim();
    const id = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    return { model_id: id || 'openai-other', display_name: clean, provider: 'openai' };
  }

  // DeepSeek 系列（细分 Flash / R1 / V3 及其他版本）
  if (s.includes('deepseek')) {
    if (s.includes('flash')) return { model_id: 'deepseek-flash', display_name: 'DeepSeek Flash', provider: 'deepseek' };
    if (s.includes('r1') || s.includes('reasoner')) {
      return { model_id: 'deepseek-r1', display_name: 'DeepSeek R1', provider: 'deepseek' };
    }
    return { model_id: 'deepseek-v3', display_name: 'DeepSeek V3', provider: 'deepseek' };
  }

  // 国产主流大模型系列
  if (s.includes('qwen') || s.includes('qwq')) {
    if (s.includes('coder')) return { model_id: 'qwen-coder', display_name: 'Qwen Coder', provider: 'qwen' };
    if (s.includes('plus')) return { model_id: 'qwen-plus', display_name: 'Qwen Plus', provider: 'qwen' };
    return { model_id: 'qwen-max', display_name: 'Qwen Max', provider: 'qwen' };
  }
  if (s.includes('kimi') || s.includes('moonshot')) {
    if (s.includes('k2')) return { model_id: 'kimi-k2', display_name: 'Kimi K2', provider: 'kimi' };
    return { model_id: 'moonshot-v1', display_name: 'Moonshot v1', provider: 'kimi' };
  }
  if (s.includes('glm')) {
    if (s.includes('flash')) return { model_id: 'glm-4-flash', display_name: 'GLM-4 Flash', provider: 'zhipu' };
    return { model_id: 'glm-4-5', display_name: 'GLM-4.5', provider: 'zhipu' };
  }
  if (s.includes('doubao')) {
    if (s.includes('seed')) return { model_id: 'doubao-seed', display_name: 'Doubao Seed', provider: 'doubao' };
    return { model_id: 'doubao-1-5-pro', display_name: 'Doubao 1.5 Pro', provider: 'doubao' };
  }
  if (s.includes('minimax') || s.includes('abab')) {
    return { model_id: 'minimax-m1', display_name: 'MiniMax M1', provider: 'minimax' };
  }
  if (s.includes('hunyuan')) {
    return { model_id: 'hunyuan-t1', display_name: '混元 T1', provider: 'hunyuan' };
  }
  if (s.includes('grok')) {
    if (s.includes('mini')) return { model_id: 'grok-3-mini', display_name: 'Grok 3 Mini', provider: 'grok' };
    return { model_id: 'grok-4', display_name: 'Grok 4', provider: 'grok' };
  }
  if (s.includes('mimo')) {
    if (s.includes('flash')) return { model_id: 'mimo-v2-flash', display_name: 'MiMo V2.6 Flash', provider: 'mimo' };
    return { model_id: 'mimo-v2-pro', display_name: 'MiMo V2.6 Pro', provider: 'mimo' };
  }
  if (s.includes('mistral') || s.includes('codestral') || s.includes('devstral')) {
    if (s.includes('codestral') || s.includes('devstral')) {
      return { model_id: 'codestral', display_name: 'Codestral', provider: 'mistral' };
    }
    return { model_id: 'mistral-large', display_name: 'Mistral Large', provider: 'mistral' };
  }
  if (s.includes('ernie') || s.includes('wenxin') || s.includes('文心')) {
    if (s.includes('x1')) return { model_id: 'ernie-x1', display_name: '文心 X1', provider: 'ernie' };
    return { model_id: 'ernie-4-5', display_name: '文心 4.5', provider: 'ernie' };
  }

  // 其他未知 Gemini 模型：保留原始清晰名称独立归类，不笼统塞进“其他”
  const cleanDisp = (rawDisplay || rawModel || '').replace(/\s*\([^)]*\)\s*/g, '').trim();
  const slug = cleanDisp.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  if (s.includes('gemini')) {
    return {
      model_id: slug || 'gemini-other',
      display_name: cleanDisp || 'Gemini 其他',
      provider: 'gemini',
    };
  }
  return {
    model_id: slug || 'unknown',
    display_name: cleanDisp || 'Unknown Model',
    provider: 'other',
  };
}

export function calculateCostUsd(
  tokens: { input: number; cacheRead: number; cacheWrite?: number; output: number },
  pricing: ModelPricing
): number {
  const M = 1_000_000;
  const cost =
    (tokens.input / M) * pricing.input_per_m +
    (tokens.cacheRead / M) * pricing.cache_read_per_m +
    ((tokens.cacheWrite || 0) / M) * (pricing.cache_write_per_m || 0) +
    (tokens.output / M) * pricing.output_per_m;
  return Math.round(cost * 1000000) / 1000000;
}

export function formatTokens(n: number, mode: UnitMode): string {
  const abs = Math.abs(n);
  if (mode === 'cn') {
    if (abs >= 1e8) return `${(n / 1e8).toFixed(2)} 亿`;
    if (abs >= 1e4) {
      const v = n / 1e4;
      return `${v >= 1000 ? v.toFixed(0) : v >= 100 ? v.toFixed(1) : v.toFixed(2)} 万`;
    }
    return `${Math.round(n)}`;
  }
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return `${Math.round(n)}`;
}

export function formatTokensCompact(n: number, mode: UnitMode): string {
  return formatTokens(n, mode).replace(/\s+/g, '');
}

export function formatResetCountdown(resetAtMs: number | null, nowMs: number, remainingPct: number): string {
  if (remainingPct >= 99.9 && (!resetAtMs || resetAtMs <= nowMs)) {
    return '窗口空闲满额';
  }
  if (!resetAtMs || resetAtMs <= nowMs) {
    return '等待校准';
  }
  const diffMin = Math.max(1, Math.floor((resetAtMs - nowMs) / 60000));
  const days = Math.floor(diffMin / (60 * 24));
  const hours = Math.floor((diffMin % (60 * 24)) / 60);
  const mins = diffMin % 60;
  if (days > 0) return `${days}d ${hours}h 后重置`;
  if (hours > 0) return `${hours}h ${mins}m 后重置`;
  return `${mins}m 后重置`;
}

export function toLocalDateString(tsMs: number, offsetMinutes = 480): string {
  const d = new Date(tsMs + offsetMinutes * 60_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
