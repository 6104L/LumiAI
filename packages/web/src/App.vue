<script setup lang="ts">
import {renderMeter,type Meter} from './usageMeter';




import Activity from './Activity.vue';
import MobileHome from './MobileHome.vue';
import GrokPanel from './GrokPanel.vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { unzipSync } from 'fflate';
import GlassSelect, { type GlassSelectOption } from './components/GlassSelect.vue';
import {
  DEFAULT_PRICING,
  PLATFORM_META,
  formatTokens,
  formatTokensCompact,
  type AiPerkCategory,
  type AiPerkItem,
  type AiPerkStatus,
  type AlertConfig,
  type DashboardResponse,
  type HeatmapDay,
  type PerksResponse,
  type PiOAuthHealth,
  type PlatformFilter,
  type PlatformKey,
  type PlatformTabsConfig,
  type RangeKey,
  type UnitMode,
} from '@agy-monitor/shared';

function getLocalTodayYmd(): string {
  return new Date(Date.now()+28800000).toISOString().slice(0,10);
}

function shiftYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1) + delta * 86400_000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function formatWeekdayShort(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const w = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
  return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][w] || '';
}

const todayYmd = ref(getLocalTodayYmd());
const launchParams = new URLSearchParams(location.search);
const windRange = launchParams.get('windRange');
const fromWind = windRange !== null && ['today', '7d', '30d', 'all'].includes(windRange);
const appLabel = fromWind ? 'Wind 用量' : 'LumiAI';
if (fromWind) document.title = appLabel;
const platform = ref<PlatformFilter>(fromWind ? 'all' : (localStorage.getItem('agy_platform') as PlatformFilter) || 'all');
const range = ref<RangeKey>(fromWind ? windRange as RangeKey : (localStorage.getItem('agy_range') as RangeKey) || 'today');
const selectedDate = ref<string>(
  (() => {
    const saved = localStorage.getItem('agy_selected_date') || '';
    return /^\d{4}-\d{2}-\d{2}$/.test(saved) && saved <= todayYmd.value ? saved : todayYmd.value;
  })()
);
const heatmapView = ref<'heatmap' | 'daily'>(
  (localStorage.getItem('agy_heatmap_view') as 'heatmap' | 'daily') === 'daily' ? 'daily' : 'heatmap'
);
const dailyShowEmpty = ref(false);
const unit = ref<UnitMode>((localStorage.getItem('agy_unit') as UnitMode) || 'cn');
const theme = ref<'light' | 'dark'>((localStorage.getItem('agy_theme') as 'light' | 'dark') || 'light');
const modelMetric = ref<'tokens' | 'usd'>((localStorage.getItem('agy_metric') as 'tokens' | 'usd') || 'tokens');
const showMascotBg = ref<boolean>(localStorage.getItem('agy_mascot_bg') !== '0');
const mascotImgError = ref(false);
const providerFilter = ref<'all' | 'gemini' | 'claude' | 'openai' | 'deepseek'>('all');
const selectedMember = ref<string>('all');
const adminKey = ref<string>(localStorage.getItem('agy_admin_key') || '');
const viewerKey = ref<string>(localStorage.getItem('agy_viewer_key') || '');

const loading = ref(false);
const dsSyncing = ref(false);
const errorMsg = ref('');
const data = ref<DashboardResponse | null>(null);
const mobileQuery=window.matchMedia('(max-width: 680px)')
const narrow=ref(mobileQuery.matches)
const resizeMobile=()=>{narrow.value=mobileQuery.matches}
onMounted(()=>mobileQuery.addEventListener('change',resizeMobile))
onBeforeUnmount(()=>mobileQuery.removeEventListener('change',resizeMobile))
const overview=ref(platform.value==='all'&&range.value==='today')
const phonePanel=ref('')
const primaryPage=ref('')
const currentTab=computed(()=>primaryPage.value||(overview.value?'首页':'统计'))
function switchTab(tab:string){
 phonePanel.value=''
 if(tab==='统计'){
  primaryPage.value=''
  if(!overview.value){calendarOpen.value=true;document.querySelector('.phoneStats')?.scrollTo(0,0);window.scrollTo(0,0);return}
  viewStats('all','today')
 }else{
  primaryPage.value=tab==='首页'?'':tab
  showOverview()
  if(!primaryPage.value)document.querySelector('.lhome .wrap')?.scrollTo(0,0)
 }
}
const calendarOpen=ref(range.value==='today'&&platform.value==='all')
const phoneStats=computed(()=>homeAvailable.value&&!homeActive.value)
const homeAvailable=computed(()=>!fromWind&&narrow.value)
const homeActive=computed(()=>homeAvailable.value&&overview.value&&platform.value==='all'&&range.value==='today'&&selectedMember.value==='all'&&(data.value?.meter as Meter)?.version===2)
const includeRead=ref(true)
let initialModel:string|undefined
function viewStats(p:PlatformFilter,r:RangeKey,date?:string,model?:string) {
  primaryPage.value=''
  calendarOpen.value=!model&&r==='today'&&p==='all'
  initialModel=model
  overview.value=false
  if(date)selectedDate.value=date
  platform.value=p;range.value=r
  document.querySelector('.phoneStats')?.scrollTo(0,0);window.scrollTo(0,0)
}
function showOverview() {
  phonePanel.value=''
  selectedMember.value='all';platform.value='all';range.value='today';overview.value=true;document.querySelector('.phoneStats')?.scrollTo(0,0);window.scrollTo(0,0)
}
function mobileAction(action:string) {
 if(action==='全部平台'||action==='更多'){switchTab(action);return}
 switch(action){
  case 'reload':void fetchDashboard();break
  case 'family':void openFamilyCenter('members');break
  case 'calibrate':if(data.value?.is_admin)openCalibrate();break
  case 'manual':openManualModal('chatgpt');break
  case 'import':openImportModal('gemini');break
  case 'key':showKeyModal.value=true;break
  case 'theme':theme.value=theme.value==='light'?'dark':'light';break
  case 'unit':unit.value=unit.value==='cn'?'en':'cn';break
  case 'tabs':showTabManager.value=true;break
  case 'tier':openTierModal();break
  case 'perks':showPerksModal.value=true;void fetchPerks();break
 }
}
const meterHost=ref<HTMLElement>();
const meterRegion=ref('auto');
const calendarRows=ref<Meter['groups']>()
const calendarFailed=ref(false)
const retryCalendar=ref(0)
watch([data,phoneStats,calendarOpen,retryCalendar],async([dashboard,phone,open],_,cleanup)=>{
  calendarRows.value=undefined
  calendarFailed.value=false
  if(!phone||!open||!dashboard?.meter)return
  const controller=new AbortController()
  cleanup(()=>controller.abort())
  try{
    const params=new URLSearchParams({platform:dashboard.platform,member:dashboard.member_id||'all',range:'all',meter:'2',region:meterRegion.value})
    let history=dashboard
    if(dashboard.range!=='all'){
      const r=await fetch('/api/dashboard?'+params,{headers:authHeaders(),cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(18000)])})
      if(!r.ok)throw Error()
      history=await r.json()
    }
    if(controller.signal.aborted)return
    if(history.platform!==dashboard.platform||history.range!=='all'||history.member_id!==dashboard.member_id||history.is_admin!==dashboard.is_admin||(history.meter as Meter|undefined)?.version!==2)throw Error()
    const groups=(history.meter as Meter).groups
    if(!Array.isArray(groups))throw Error()
    const current=(dashboard.meter as Meter).groups
    calendarRows.value=dashboard.range==='today'?[...groups.filter(g=>g.day<todayYmd.value),...current]:groups
  }catch{if(!controller.signal.aborted)calendarFailed.value=true}
},{immediate:true})
watch(meterRegion,()=>fetchDashboard());
watch([meterHost,()=>data.value?.meter,unit,includeRead],([node,report])=>{
  if(node&&report){
    renderMeter(node,report as Meter,meterRegion.value,v=>{meterRegion.value=v},unit.value,includeRead.value,initialModel,v=>{includeRead.value=v})
    initialModel=undefined
  }
},{flush:'post'});

// 弹窗状态
const showCalibrate = ref(false);
const showFamily = ref(false);
const showKeyModal = ref(false);
const showManualModal = ref(false);
const showImportModal = ref(false);
const showTierModal = ref(false);
const showTabManager = ref(false);
const showPerksModal = ref(false);
const perksItems = ref<AiPerkItem[]>([]);
const perksUnreadCount = ref(0);
const perksLastScanMs = ref<number | null>(null);
const perksPiOAuth = ref<PiOAuthHealth | null>(null);
const perksScanning = ref(false);
const perksFilter = ref<'all' | AiPerkCategory>('all');
const showAddPerkForm = ref(false);
const newPerkTitle = ref('');
const newPerkVendor = ref('');
const newPerkCategory = ref<AiPerkCategory>('independent_quota');
const newPerkSummary = ref('');
const newPerkHowTo = ref('');
const newPerkUrl = ref('');
const newPerkSaving = ref(false);
const showCnPlatforms = ref(false);
const showUnusedSummaryPlatforms = ref(false);
const quotaWindow = ref<'weekly' | '5h'>('weekly');
const familyTab = ref<'members' | 'connectors' | 'alerts'>('members');
const selectedDay = ref<HeatmapDay | null>(null);
const selectedDayModels = ref<any[]>([]);

const ALL_PLATFORM_KEYS: PlatformKey[] = [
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

const DEFAULT_PINNED_KEYS: PlatformKey[] = [
  'antigravity',
  'pi',
  'claude_code',
  'claude',
  'codex',
  'chatgpt',
  'deepseek',
  'gemini',
  'ai_studio',
];

const CN_PLATFORMS: Array<{ key: PlatformKey; label: string; dot: string }> = [
  { key: 'qwen', label: '通义千问', dot: '#6366f1' },
  { key: 'kimi', label: 'Kimi', dot: '#0ea5e9' },
  { key: 'zhipu', label: '智谱 GLM', dot: '#2563eb' },
  { key: 'doubao', label: '豆包', dot: '#06b6d4' },
  { key: 'minimax', label: 'MiniMax', dot: '#ec4899' },
  { key: 'hunyuan', label: '腾讯混元', dot: '#14b8a6' },
  { key: 'grok', label: 'Grok', dot: '#334155' },
  { key: 'mimo', label: '小米 MiMo', dot: '#f97316' },
  { key: 'mistral', label: 'Mistral', dot: '#ef4444' },
  { key: 'ernie', label: '文心一言', dot: '#2563eb' },
];

function loadLocalTabsConfig(): PlatformTabsConfig {
  try {
    const raw = localStorage.getItem('agy_platform_tabs');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.order) && parsed.order.length > 0) {
        const order = [
          ...parsed.order.filter((k: string) => ALL_PLATFORM_KEYS.includes(k as PlatformKey)),
          ...ALL_PLATFORM_KEYS.filter((k) => !parsed.order.includes(k)),
        ] as PlatformKey[];
        const pinned = Array.isArray(parsed.pinned)
          ? (parsed.pinned.filter((k: string) => ALL_PLATFORM_KEYS.includes(k as PlatformKey)) as PlatformKey[])
          : [...DEFAULT_PINNED_KEYS];
        return { order, pinned, hidden: Array.isArray(parsed.hidden) ? parsed.hidden : [] };
      }
    }
  } catch {
    // ignore
  }
  return { order: [...ALL_PLATFORM_KEYS], pinned: [...DEFAULT_PINNED_KEYS], hidden: [] };
}

const tabsConfig = ref<PlatformTabsConfig>(loadLocalTabsConfig());
const tabManagerSaving = ref(false);
const dragFromIdx = ref<number | null>(null);

const pinnedPlatformItems = computed(() => {
  const pinnedSet = new Set(tabsConfig.value.pinned);
  return tabsConfig.value.order
    .filter((k) => pinnedSet.has(k))
    .map((k) => ({ key: k as PlatformFilter, label: PLATFORM_META[k].label, dot: PLATFORM_META[k].color }));
});

const foldedPlatformItems = computed(() => {
  const pinnedSet = new Set(tabsConfig.value.pinned);
  return tabsConfig.value.order
    .filter((k) => !pinnedSet.has(k))
    .map((k) => ({ key: k, label: PLATFORM_META[k].label, dot: PLATFORM_META[k].color }));
});

const isFoldedPlatformActive = computed(() => foldedPlatformItems.value.some((c) => c.key === platform.value));
const activeFoldedLabel = computed(
  () => foldedPlatformItems.value.find((c) => c.key === platform.value)?.label || `更多 (${foldedPlatformItems.value.length})`
);

function moveTab(idx: number, delta: number) {
  const arr = [...tabsConfig.value.order];
  const target = idx + delta;
  if (target < 0 || target >= arr.length) return;
  const [item] = arr.splice(idx, 1);
  arr.splice(target, 0, item);
  tabsConfig.value = { ...tabsConfig.value, order: arr };
}

function toggleTabPinned(key: PlatformKey) {
  const set = new Set(tabsConfig.value.pinned);
  if (set.has(key)) {
    if (set.size <= 1) return; // 至少保留 1 个在主栏
    set.delete(key);
  } else {
    set.add(key);
  }
  tabsConfig.value = { ...tabsConfig.value, pinned: Array.from(set) };
}

function autoSortTabsByUsage() {
  const list = data.value?.platforms || [];
  const usageMap = new Map<string, number>();
  for (const p of list) usageMap.set(p.platform, p.total_tokens);
  const sorted = [...ALL_PLATFORM_KEYS].sort((a, b) => (usageMap.get(b) || 0) - (usageMap.get(a) || 0));
  const used = sorted.filter((k) => (usageMap.get(k) || 0) > 0);
  const pinned = used.length > 0 ? used.slice(0, 8) : [...DEFAULT_PINNED_KEYS];
  tabsConfig.value = { order: sorted, pinned, hidden: [] };
}

function resetDefaultTabs() {
  tabsConfig.value = { order: [...ALL_PLATFORM_KEYS], pinned: [...DEFAULT_PINNED_KEYS], hidden: [] };
}

async function saveTabsConfig() {
  localStorage.setItem('agy_platform_tabs', JSON.stringify(tabsConfig.value));
  if (data.value?.is_admin) {
    tabManagerSaving.value = true;
    try {
      await fetch('/api/settings/platform-tabs', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(tabsConfig.value),
      });
    } finally {
      tabManagerSaving.value = false;
    }
  }
  showTabManager.value = false;
}

function isPlatformUsed(p: { total_tokens: number; cost_usd: number; event_count?: number }): boolean {
  return p.total_tokens > 0 || p.cost_usd > 0 || (p.event_count ?? 0) > 0;
}

const sortedSummaryPlatforms = computed(() => {
  const list = data.value?.platforms || [];
  const orderIndex = new Map(tabsConfig.value.order.map((k, i) => [k, i]));
  return [...list].sort((a, b) => {
    const aUsed = isPlatformUsed(a) ? 1 : 0;
    const bUsed = isPlatformUsed(b) ? 1 : 0;
    if (aUsed !== bUsed) return bUsed - aUsed;
    if (aUsed && bUsed) {
      if (b.total_tokens !== a.total_tokens) return b.total_tokens - a.total_tokens;
      if (b.cost_usd !== a.cost_usd) return b.cost_usd - a.cost_usd;
    }
    return (orderIndex.get(a.platform) ?? 99) - (orderIndex.get(b.platform) ?? 99);
  });
});

const visibleSummaryPlatforms = computed(() => {
  if (showUnusedSummaryPlatforms.value) return sortedSummaryPlatforms.value;
  return sortedSummaryPlatforms.value.filter((p) => isPlatformUsed(p));
});

const hiddenUnusedSummaryCount = computed(() => {
  const list = data.value?.platforms || [];
  return list.filter((p) => !isPlatformUsed(p)).length;
});

const currentPlatformProvenance = computed(() => {
  if (platform.value === 'all') return null;
  const item = data.value?.platforms?.find((p) => p.platform === platform.value);
  return item?.provenance && item.provenance !== 'none'
    ? { tag: item.provenance, label: item.provenance_label || '' }
    : null;
});

const codexQuotas = computed(() => {
  const dashboard = data.value;
  if (!dashboard) return [];
  return [dashboard.quotas.codex, dashboard.quotas_5h?.codex].filter(q => q !== undefined);
});

const activeQuotaPair = computed(() => {
  if (!data.value) return [];
  if (quotaWindow.value === '5h' && data.value.quotas_5h) {
    return [data.value.quotas_5h.gemini, data.value.quotas_5h.claude].filter(Boolean);
  }
  if(quotaWindow.value==='5h')return [];
  return [data.value.quotas.gemini, data.value.quotas.claude].filter(Boolean);
});

// 通用 API 余额连接器表单（模块 A/B）
const connPlatform = ref<'deepseek' | 'kimi' | 'zhipu' | 'openrouter' | 'oneapi'>('kimi');
const connLabel = ref('');
const connMemberId = ref('owner');
const connApiKey = ref('');
const connBaseUrl = ref('');
const connSaving = ref(false);
const connSyncingAll = ref(false);

// Webhook 预警配置表单（模块 B）
const alertCfg = ref<AlertConfig>({
  enabled: false,
  webhook_type: 'pushplus',
  webhook_url: '',
  telegram_chat_id: '',
  low_balance_cny: 10,
  daily_cost_usd: 20,
  quota_low_pct: 15,
});
const alertSaving = ref(false);
const alertTesting = ref(false);
const alertMsg = ref('');
const isDraggingImport = ref(false);
const importDetectedNote = ref('');

// 套餐档位弹窗状态
const tierTargetMemberId = ref('owner');
const tierSetting = ref<'auto' | 'free' | 'pro' | 'ultra'>('auto');
const tierSyncBudget = ref(true);
const tierSaving = ref(false);

// 一键导入状态（Google Takeout JSON / HTML / CSV 纯本地脱敏解析）
const importPlatform = ref<PlatformKey>('gemini');
const importModelId = ref('gemini-3-pro');
const importParsedEvents = ref<any[]>([]);
const importFileName = ref('');
const importStatusMsg = ref('');
const importLoading = ref(false);

// 校准表单
const calPool = ref<'gemini' | 'claude' | 'pi_gemini'>('gemini');
const calRemaining = ref(80);
const calBudget = ref(250);
const calResetHours = ref(120);
const calSaving = ref(false);

// 家庭组表单
const newMemberName = ref('');
const generatedTokenInfo = ref<{ name: string; token: string } | null>(null);
const familySaving = ref(false);

// 密钥表单
const inputAdminKey = ref(adminKey.value);
const inputViewerKey = ref(viewerKey.value);

// Gemini / AI Studio 快捷记账表单
const manualPlatform = ref<PlatformKey>('ai_studio');
const manualModelId = ref('gemini-3-1-pro');
const manualInputTokens = ref(0);
const manualCacheTokens = ref(0);
const manualOutputTokens = ref(0);
const manualCostUsd = ref<string>('');
const manualSaving = ref(false);

const dynamicPricingList = ref(Object.values(DEFAULT_PRICING));

async function fetchPricingCatalog() {
  try {
    const resp = await fetch('/api/pricing', { headers: authHeaders() });
    if (resp.ok) {
      const json = await resp.json();
      if (Array.isArray(json.items) && json.items.length > 0) {
        dynamicPricingList.value = json.items;
      }
    }
  } catch {
    // fallback to DEFAULT_PRICING
  }
}

const selectableModels = computed(() =>
  dynamicPricingList.value.filter(
    (m) => m.model_id !== 'gemini-other' && m.model_id !== 'claude-series' && m.model_id !== 'openai-other'
  )
);

// 实时新增厂家新模型内联表单
const showAddModelFor = ref<'import' | 'manual' | null>(null);
const newModelName = ref('');
const newModelInputPrice = ref<string>('');
const newModelOutputPrice = ref<string>('');
const newModelSaving = ref(false);

function defaultProviderForPlatform(plat: PlatformKey): string {
  const map: Record<PlatformKey, string> = {
    antigravity: 'gemini',
    pi: 'gemini',
    claude_code: 'claude',
    claude: 'claude',
    codex: 'openai',
    chatgpt: 'openai',
    deepseek: 'deepseek',
    gemini: 'gemini',
    ai_studio: 'gemini',
    qwen: 'qwen',
    kimi: 'kimi',
    zhipu: 'zhipu',
    doubao: 'doubao',
    minimax: 'minimax',
    hunyuan: 'hunyuan',
    grok: 'grok',
    mimo: 'mimo',
    mistral: 'mistral',
    ernie: 'ernie',
  };
  return map[plat] || 'other';
}

async function submitNewCustomModel(target: 'import' | 'manual') {
  const name = newModelName.value.trim();
  if (!name) return;
  const plat = target === 'import' ? importPlatform.value : manualPlatform.value;
  const provider = defaultProviderForPlatform(plat);
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
      .replace(/^-|-$/g, '') || `model-${Date.now().toString(36)}`;
  const modelId = `${provider}-${slug}`.slice(0, 48);
  const existingPeer = getModelsForPlatform(plat)[0];
  const inPrice = newModelInputPrice.value.trim() !== '' ? Number(newModelInputPrice.value) : existingPeer?.input_per_m ?? 0.5;
  const outPrice = newModelOutputPrice.value.trim() !== '' ? Number(newModelOutputPrice.value) : existingPeer?.output_per_m ?? 2.0;

  newModelSaving.value = true;
  try {
    const resp = await fetch(`/api/pricing/${encodeURIComponent(modelId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        display_name: name,
        provider,
        color: PLATFORM_META[plat]?.color || '#60a5fa',
        input_per_m: inPrice,
        cache_read_per_m: Math.round(inPrice * 0.2 * 1000) / 1000,
        cache_write_per_m: 0,
        output_per_m: outPrice,
      }),
    });
    if (!resp.ok) {
      alert('添加新模型失败，请确认管理员密钥');
      return;
    }
    await fetchPricingCatalog();
    if (target === 'import') importModelId.value = modelId;
    else manualModelId.value = modelId;
    newModelName.value = '';
    newModelInputPrice.value = '';
    newModelOutputPrice.value = '';
    showAddModelFor.value = null;
  } finally {
    newModelSaving.value = false;
  }
}

function getModelsForPlatform(plat: PlatformKey) {
  const providerMap: Record<PlatformKey, string[]> = {
    antigravity: ['gemini', 'claude'],
    pi: ['gemini', 'claude', 'openai'],
    claude_code: ['claude'],
    claude: ['claude'],
    codex: ['openai'],
    chatgpt: ['openai'],
    deepseek: ['deepseek'],
    gemini: ['gemini'],
    ai_studio: ['gemini'],
    qwen: ['qwen'],
    kimi: ['kimi'],
    zhipu: ['zhipu'],
    doubao: ['doubao'],
    minimax: ['minimax'],
    hunyuan: ['hunyuan'],
    grok: ['grok'],
    mimo: ['mimo'],
    mistral: ['mistral'],
    ernie: ['ernie'],
  };
  const allowed = providerMap[plat] || ['gemini'];
  const matched = selectableModels.value.filter((m) => allowed.includes(m.provider));
  return matched.length > 0 ? matched : selectableModels.value;
}

const importSelectableModels = computed(() => getModelsForPlatform(importPlatform.value));
const manualSelectableModels = computed(() => getModelsForPlatform(manualPlatform.value));
const importModalTab = ref<'file' | 'api'>('file');

const importPlatformOptions: GlassSelectOption[] = [
  { value: 'gemini', label: 'Gemini（Takeout）', dot: '#0ea5e9' },
  { value: 'claude', label: 'Claude（官方导出）', dot: '#f97316' },
  { value: 'chatgpt', label: 'ChatGPT（官方导出）', dot: '#14b8a6' },
  { value: 'deepseek', label: 'DeepSeek', dot: '#3b82f6' },
  { value: 'ai_studio', label: 'AI Studio', dot: '#8b5cf6' },
  { value: 'qwen', label: '通义千问 (Qwen)', dot: '#6366f1' },
  { value: 'kimi', label: 'Kimi', dot: '#0ea5e9' },
  { value: 'zhipu', label: '智谱 GLM', dot: '#2563eb' },
  { value: 'doubao', label: '豆包', dot: '#06b6d4' },
  { value: 'minimax', label: 'MiniMax', dot: '#ec4899' },
  { value: 'hunyuan', label: '腾讯混元', dot: '#14b8a6' },
  { value: 'grok', label: 'Grok (xAI)', dot: '#334155' },
  { value: 'mimo', label: '小米 MiMo', dot: '#f97316' },
  { value: 'mistral', label: 'Mistral AI', dot: '#ef4444' },
  { value: 'ernie', label: '文心一言 (百度)', dot: '#2563eb' },
];

const manualPlatformOptions: GlassSelectOption[] = [
  { value: 'pi', label: 'Pi', dot: '#8b5cf6' },
  { value: 'claude', label: 'Claude', dot: '#f97316' },
  { value: 'claude_code', label: 'Claude Code', dot: '#ea580c' },
  { value: 'chatgpt', label: 'ChatGPT', dot: '#14b8a6' },
  { value: 'deepseek', label: 'DeepSeek', dot: '#3b82f6' },
  { value: 'gemini', label: 'Gemini', dot: '#0ea5e9' },
  { value: 'ai_studio', label: 'AI Studio', dot: '#8b5cf6' },
  { value: 'codex', label: 'Codex', dot: '#10b981' },
  { value: 'qwen', label: '通义千问 (Qwen)', dot: '#6366f1' },
  { value: 'kimi', label: 'Kimi (Moonshot)', dot: '#0ea5e9' },
  { value: 'zhipu', label: '智谱 GLM', dot: '#2563eb' },
  { value: 'doubao', label: '豆包 (Doubao)', dot: '#06b6d4' },
  { value: 'minimax', label: 'MiniMax', dot: '#ec4899' },
  { value: 'hunyuan', label: '腾讯混元', dot: '#14b8a6' },
  { value: 'grok', label: 'Grok (xAI)', dot: '#334155' },
  { value: 'mimo', label: '小米 MiMo', dot: '#f97316' },
  { value: 'mistral', label: 'Mistral AI', dot: '#ef4444' },
  { value: 'ernie', label: '文心一言 (ERNIE)', dot: '#2563eb' },
];

const apiConnectorPlatformOptions: GlassSelectOption[] = [
  { value: 'deepseek', label: 'DeepSeek', dot: '#3b82f6' },
  { value: 'kimi', label: 'Kimi (Moonshot)', dot: '#0ea5e9' },
  { value: 'zhipu', label: '智谱 GLM', dot: '#2563eb' },
  { value: 'openrouter', label: 'OpenRouter', dot: '#8b5cf6' },
  { value: 'oneapi', label: 'One-API / 中转站', dot: '#64748b' },
];

const alertChannelOptions: GlassSelectOption[] = [
  { value: 'pushplus', label: '微信 - PushPlus 推送加（推荐，200条/天）', dot: '#22c55e' },
  { value: 'serverchan', label: '微信 - Server酱（个人微信服务号）', dot: '#10b981' },
  { value: 'wecom', label: '微信 - 企业微信群机器人 Webhook', dot: '#0ea5e9' },
  { value: 'qmsg', label: 'QQ - Qmsg 酱（个人 QQ / QQ 群）', dot: '#3b82f6' },
  { value: 'feishu', label: '飞书机器人 Webhook', dot: '#6366f1' },
  { value: 'dingtalk', label: '钉钉机器人 Webhook', dot: '#06b6d4' },
  { value: 'telegram', label: 'Telegram Bot API', dot: '#38bdf8' },
  { value: 'generic', label: '通用 JSON Webhook', dot: '#94a3b8' },
];

const importModelOptions = computed<GlassSelectOption[]>(() =>
  importSelectableModels.value.map((m) => ({ value: m.model_id, label: m.display_name, dot: m.color }))
);
const manualModelOptions = computed<GlassSelectOption[]>(() =>
  manualSelectableModels.value.map((m) => ({ value: m.model_id, label: m.display_name, dot: m.color }))
);
const memberSelectOptions = computed<GlassSelectOption[]>(() =>
  (data.value?.members?.length ? data.value.members : [{ id: 'owner', name: '我（管理员）', color: '#4ade80' }]).map((m) => ({
    value: m.id,
    label: m.name,
    dot: m.color,
  }))
);

const PLATFORM_IMPORT_GUIDE: Record<
  PlatformKey,
  { guide: string; supportsApi: boolean; apiPlat?: 'deepseek' | 'kimi' | 'zhipu' | 'openrouter' | 'oneapi' }
> = {
  antigravity: {
    guide: 'Antigravity 建议直接在本机运行采集器自动同步，也可导入标准 JSON / CSV 用量表。',
    supportsApi: false,
  },
  pi: {
    guide: 'Pi 已接入本机 ~/.pi/agent/sessions 后台自动精准同步（含 Google AI Ultra 月度池消耗），无需手动导入。',
    supportsApi: false,
  },
  claude_code: {
    guide: 'Claude Code 建议本机运行采集器自动读取 ~/.claude/projects，也可导入 JSON / CSV。',
    supportsApi: false,
  },
  claude: {
    guide: '获取方式：打开 claude.ai → 左下角 Settings → Privacy → Export Data，将收到的 .zip 或 conversations.json 直接拖入上方即可。',
    supportsApi: false,
  },
  codex: {
    guide: 'Codex 建议本机运行采集器自动读取 ~/.codex/sessions，也可导入标准 JSON / CSV。',
    supportsApi: false,
  },
  chatgpt: {
    guide: '获取方式：打开 chatgpt.com → 设置 → 数据控制 (Data Controls) → 导出数据 (Export data)，将邮件收到的 .zip 或 conversations.json 直接拖入上方即可。',
    supportsApi: false,
  },
  deepseek: {
    guide: '获取方式：打开 platform.deepseek.com → 用量信息 → 点「导出」下载 CSV 拖入上方；或直接切到上方「🔑 API Key 同步」粘贴 Key 每 30 分钟自动同步余额。',
    supportsApi: true,
    apiPlat: 'deepseek',
  },
  gemini: {
    guide: '获取方式：打开 takeout.google.com → 取消全选 → 仅勾选「我的活动记录」里的 Gemini 应用 → 格式选 JSON 导出，把 .zip 直接拖入上方即可（含手机 App 记录）。',
    supportsApi: false,
  },
  ai_studio: {
    guide: '获取方式：在浏览器安装五合一扩展自动记录 aistudio.google.com，或从 Google Cloud 账单导出 CSV 拖入上方。',
    supportsApi: false,
  },
  qwen: {
    guide: '获取方式：打开阿里云百炼 (bailian.console.aliyun.com) → 费用账单导出 CSV 拖入上方（阿里云暂未开放单 Key 余额直连，也可用 One-API 中转站接入）。',
    supportsApi: false,
  },
  kimi: {
    guide: '获取方式：可直接切到上方「🔑 API Key 同步」粘贴 Moonshot API Key 自动同步余额，或从 platform.moonshot.cn 导出 CSV 账单拖入。',
    supportsApi: true,
    apiPlat: 'kimi',
  },
  zhipu: {
    guide: '获取方式：可直接切到上方「🔑 API Key 同步」粘贴智谱 API Key 自动同步，或从 open.bigmodel.cn 导出 CSV 账单拖入。',
    supportsApi: true,
    apiPlat: 'zhipu',
  },
  doubao: {
    guide: '获取方式：打开火山方舟 (console.volcengine.com/ark) → 费用账单导出 CSV 拖入上方（火山引擎暂未开放单 Key 余额直连，也可用「+ 记一笔」或 One-API 中转接入）。',
    supportsApi: false,
  },
  minimax: {
    guide: '获取方式：打开 platform.minimaxi.com → 账单中心导出 CSV 拖入上方，或使用「+ 记一笔」快捷记录。',
    supportsApi: false,
  },
  hunyuan: {
    guide: '获取方式：打开腾讯云混元控制台 → 费用中心导出 CSV 拖入上方，或使用「+ 记一笔」快捷记录。',
    supportsApi: false,
  },
  grok: {
    guide: '获取方式：打开 xAI 控制台 (console.x.ai) → Billing / Usage 导出账单 CSV 拖入上方；若通过 OpenRouter / One-API 调用 Grok，可直接在「🔑 API Key 自动同步」接入。',
    supportsApi: false,
  },
  mimo: {
    guide: '获取方式：打开小米 MiMo 开放平台 (platform.xiaomimimo.com) → 用量/账单明细导出 CSV 拖入上方；若通过 OpenRouter 或 One-API 中转调用，也可在「🔑 API Key 自动同步」接入。',
    supportsApi: false,
  },
  mistral: {
    guide: '获取方式：打开 Mistral 控制台 (console.mistral.ai) → Billing & Usage 导出 CSV 拖入上方，或通过 OpenRouter / One-API 中转在「🔑 API Key 自动同步」接入。',
    supportsApi: false,
  },
  ernie: {
    guide: '获取方式：打开百度智能云千帆平台 (qianfan.baidubce.com) → 费用中心导出账单 CSV 拖入上方，或使用「+ 记一笔」快捷记录。',
    supportsApi: false,
  },
};

const currentImportGuide = computed(() => PLATFORM_IMPORT_GUIDE[importPlatform.value] || PLATFORM_IMPORT_GUIDE.gemini);

watch(importPlatform, (p) => {
  const list = getModelsForPlatform(p);
  if (!list.some((m) => m.model_id === importModelId.value)) {
    importModelId.value = list[0]?.model_id || 'gemini-3-pro';
  }
  const g = PLATFORM_IMPORT_GUIDE[p];
  if (g?.apiPlat) connPlatform.value = g.apiPlat;
});

watch(manualPlatform, (p) => {
  const list = getModelsForPlatform(p);
  if (!list.some((m) => m.model_id === manualModelId.value)) {
    manualModelId.value = list[0]?.model_id || 'gemini-3-1-pro';
  }
});

watch(platform, (v) => {
  localStorage.setItem('agy_platform', v);
  selectedDay.value = null;
  providerFilter.value = 'all';
  fetchDashboard();
});
watch(range, (v) => {
  localStorage.setItem('agy_range', v);
  fetchDashboard();
});
watch(selectedDate, (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
  localStorage.setItem('agy_selected_date', v);
  if (range.value === 'day') fetchDashboard();
});
watch(heatmapView, (v) => localStorage.setItem('agy_heatmap_view', v));
watch(unit, (v) => localStorage.setItem('agy_unit', v));
watch(modelMetric, (v) => localStorage.setItem('agy_metric', v));
watch(showMascotBg, (v) => localStorage.setItem('agy_mascot_bg', v ? '1' : '0'));
watch([platform, providerFilter], () => {
  mascotImgError.value = false;
});
watch(selectedMember, () => fetchDashboard());
watch(
  theme,
  (v) => {
    localStorage.setItem('agy_theme', v);
    document.documentElement.setAttribute('data-theme', v);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', v === 'light' ? '#ececef' : '#0a0b0d');
  },
  { immediate: true }
);

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  if (adminKey.value) h['x-admin-key'] = adminKey.value;
  if (viewerKey.value) h['x-viewer-key'] = viewerKey.value;
  return h;
}

async function syncDeepSeekNow() {
  dsSyncing.value = true;
  try {
    const resp = await fetch('/api/deepseek/sync', {
      method: 'POST',
      headers: authHeaders(),
    });
    const res = await resp.json().catch(() => ({}));
    if (!resp.ok || !res.ok) {
      alert(res.error || '同步失败，请先配置 DEEPSEEK_API_KEY');
      return;
    }
    await fetchDashboard();
  } finally {
    dsSyncing.value = false;
  }
}

let dashboardRequest: AbortController | undefined;
let lastQuery = '';
let refreshTimer: number | undefined;

async function fetchDashboard() {
  dashboardRequest?.abort();
  const request = new AbortController();
  dashboardRequest = request;
  todayYmd.value = getLocalTodayYmd();
  lastFetchAtMs = Date.now();
  loading.value = true;
  errorMsg.value = '';
  try {
    const qs = new URLSearchParams({
      platform: platform.value,
      range: range.value,
      member: selectedMember.value, meter:'2',region:meterRegion.value,
    });
    if (range.value === 'day' && selectedDate.value) {
      qs.set('date', selectedDate.value);
    }
    const query = qs.toString();
    // A region change reprices the same rows. Keep filter state and the open details panel.
      qs.delete('region');
      const selection = qs.toString();
      if (selection !== lastQuery) {
      data.value = null;
      selectedDay.value = null;
      lastQuery = selection;
    }
    const resp = await fetch(`/api/dashboard?${query}`, {
      headers: authHeaders(), cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
    });
    if (request.signal.aborted) return;
    if (resp.status === 401) {
      data.value = null;
      errorMsg.value = '需要访问密钥，请点击右上角钥匙图标输入。';
      showKeyModal.value = true;
      return;
    }
    if (!resp.ok) throw new Error(`请求失败 (${resp.status})`);
    const json = (await resp.json()) as DashboardResponse;
    if (request.signal.aborted) return;
    data.value = json;
    if (json.platform_tabs && Array.isArray(json.platform_tabs.order) && json.platform_tabs.order.length > 0 && !localStorage.getItem('agy_platform_tabs')) {
      const mergedOrder = [
        ...json.platform_tabs.order.filter((k) => ALL_PLATFORM_KEYS.includes(k)),
        ...ALL_PLATFORM_KEYS.filter((k) => !json.platform_tabs!.order.includes(k)),
      ];
      tabsConfig.value = {
        order: mergedOrder,
        pinned: json.platform_tabs.pinned?.length ? json.platform_tabs.pinned : [...DEFAULT_PINNED_KEYS],
        hidden: json.platform_tabs.hidden || [],
      };
    }
  } catch (e: any) {
    if (!request.signal.aborted) errorMsg.value = (e?.message || '无法连接服务') + (data.value ? ' · 显示上次数据' : '');
  } finally {
    if (request === dashboardRequest) {
      loading.value = false;
      window.clearTimeout(refreshTimer);
      const resets = codexQuotas.value.map(q => q.reset_at_ms ?? 0).filter(t => t > Date.now());
      refreshTimer = window.setTimeout(handleVisibilityChange,
        Math.min(180_000, ...resets.map(t => t - Date.now() + 500)));
    }
  }
}

const dayStatus=ref('')
let dayRequest=0
function chooseDate(day:HeatmapDay){
 if(selectedDay.value?.date===day.date){selectedDay.value=null;dayRequest++;return}
 void openDayDetail(day)
}
async function openDayDetail(day: HeatmapDay) {
  const id=++dayRequest
  dayStatus.value=day.total_tokens?'加载模型中…':'当日无用量记录'
  selectedDay.value = day;
  selectedDayModels.value = [];
  if (day.total_tokens <= 0) return;
  try {
    const qs = new URLSearchParams({ platform: platform.value, member: selectedMember.value });
    const resp = await fetch(`/api/day/${day.date}?${qs.toString()}`, { headers: authHeaders() });
    if (resp.ok) {
      const json = await resp.json();
      if (json.date!==day.date)throw Error()
      if (id===dayRequest && selectedDay.value?.date === day.date){
        selectedDayModels.value=json.models||[]
        dayStatus.value=selectedDayModels.value.length?'':'无模型明细'
      }
    }else throw Error()
  } catch {
    if(id===dayRequest)dayStatus.value='模型明细未同步'
  }
}

function openTierModal(memberId?: string) {
  if (!data.value?.is_admin) return;
  const targetId = memberId || (selectedMember.value !== 'all' ? selectedMember.value : 'owner');
  tierTargetMemberId.value = targetId;
  const m = data.value.members.find((x) => x.id === targetId);
  tierSetting.value = m ? m.plan_setting : data.value.plan.setting;
  tierSyncBudget.value = true;
  showTierModal.value = true;
}

async function submitTierSetting() {
  tierSaving.value = true;
  try {
    const resp = await fetch(`/api/family/members/${tierTargetMemberId.value}/tier`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        plan_tier: tierSetting.value,
        sync_budget: tierSyncBudget.value,
      }),
    });
    if (!resp.ok) {
      alert('更新套餐档位失败，请确认管理员密钥');
      return;
    }
    showTierModal.value = false;
    await fetchDashboard();
  } finally {
    tierSaving.value = false;
  }
}

function tierBadgeClass(tier?: string): string {
  if (tier === 'ultra') {
    return 'agy-btn-primary';
  }
  if (tier === 'pro') {
    return 'agy-seg text-main font-semibold';
  }
  return 'agy-seg text-sub';
}

function openCalibrate(pool: 'gemini' | 'claude' | 'pi_gemini' = 'gemini') {
  calPool.value = pool;
  const q = data.value?.quotas[pool];
  calRemaining.value = q ? q.remaining_pct : 100;
  calBudget.value = q ? q.weekly_budget_usd : pool === 'gemini' ? 250 : 100;
  if (q?.reset_at_ms && q.reset_at_ms > Date.now()) {
    calResetHours.value = Math.max(1, Math.round((q.reset_at_ms - Date.now()) / 3600_000));
  } else {
    calResetHours.value = pool === 'pi_gemini' ? 720 : 120;
  }
  showCalibrate.value = true;
}

function openManualModal(targetPlat?: PlatformKey) {
  manualPlatform.value =
    targetPlat || (platform.value !== 'all' ? platform.value : 'ai_studio');
  const list = getModelsForPlatform(manualPlatform.value);
  manualModelId.value = list[0]?.model_id || 'gemini-3-1-pro';
  manualInputTokens.value = 0;
  manualCacheTokens.value = 0;
  manualOutputTokens.value = 0;
  manualCostUsd.value = '';
  showManualModal.value = true;
}

function openImportModal(targetPlat?: PlatformKey) {
  importPlatform.value =
    targetPlat || (platform.value !== 'all' ? platform.value : 'gemini');
  const list = getModelsForPlatform(importPlatform.value);
  importModelId.value = list[0]?.model_id || 'gemini-3-pro';
  const g = PLATFORM_IMPORT_GUIDE[importPlatform.value];
  if (g?.apiPlat) connPlatform.value = g.apiPlat;
  importModalTab.value = 'file';
  importParsedEvents.value = [];
  importFileName.value = '';
  importStatusMsg.value = '';
  importDetectedNote.value = '';
  showImportModal.value = true;
}

async function openFamilyCenter(tab: 'members' | 'connectors' | 'alerts' = 'members') {
  familyTab.value = tab;
  showFamily.value = true;
  if (tab === 'alerts' && data.value?.is_admin) {
    try {
      const resp = await fetch('/api/settings/alerts', { headers: authHeaders() });
      if (resp.ok) alertCfg.value = await resp.json();
    } catch {
      // ignore
    }
  }
}

async function addConnector() {
  if (!connApiKey.value.trim()) return;
  connSaving.value = true;
  try {
    const resp = await fetch('/api/connectors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        platform: connPlatform.value,
        label: connLabel.value.trim() || `${connPlatform.value.toUpperCase()} API`,
        member_id: connMemberId.value || 'owner',
        api_key: connApiKey.value.trim(),
        base_url: connBaseUrl.value.trim(),
      }),
    });
    const res = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      alert(res.error || '添加失败');
      return;
    }
    connApiKey.value = '';
    connLabel.value = '';
    connBaseUrl.value = '';
    await fetchDashboard();
  } finally {
    connSaving.value = false;
  }
}

async function removeConnector(id: string) {
  if (!confirm('确定删除该 API 余额连接器吗？')) return;
  await fetch(`/api/connectors/${id}`, { method: 'DELETE', headers: authHeaders() });
  await fetchDashboard();
}

async function syncConnectorsNow() {
  connSyncingAll.value = true;
  try {
    await fetch('/api/connectors/sync', { method: 'POST', headers: authHeaders() });
    await fetchDashboard();
  } finally {
    connSyncingAll.value = false;
  }
}

async function saveAlertConfig() {
  alertSaving.value = true;
  alertMsg.value = '';
  try {
    const resp = await fetch('/api/settings/alerts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(alertCfg.value),
    });
    alertMsg.value = resp.ok ? '预警设置已保存（每 30 分钟随 Cron 自动检测）' : '保存失败，请检查管理员密钥';
  } finally {
    alertSaving.value = false;
  }
}

async function testAlertWebhook() {
  alertTesting.value = true;
  alertMsg.value = '';
  try {
    const resp = await fetch('/api/settings/alerts/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(alertCfg.value),
    });
    const res = await resp.json().catch(() => ({}));
    alertMsg.value = resp.ok && res.ok ? '测试消息已发送成功！' : `发送失败：${res.error || resp.status}`;
  } finally {
    alertTesting.value = false;
  }
}

function buildOneLineInstallCmd(token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `powershell -NoProfile -Command "$d=Join-Path $HOME '.agy-monitor'; New-Item -ItemType Directory -Force $d|Out-Null; @{serverUrl='${origin}';deviceToken='${token}';intervalSec=180;timezoneOffsetMinutes=480}|ConvertTo-Json|Set-Content -Encoding UTF8 (Join-Path $d 'config.json'); Write-Host '${appLabel} 配置已写入！请运行采集器启动后台同步。'"`;
}

function estimateWebTokens(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
  const other = Math.max(0, text.length - cjk);
  return Math.max(1, Math.round(cjk * 1.45 + other * 0.28));
}

function toLocalYmd(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function simpleHashKey(seed: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(seed));
  return Array.from(new Uint8Array(buf))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function handleImportDrop(e: DragEvent) {
  isDraggingImport.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) parseImportFile(file);
}

async function handleImportFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await parseImportFile(file);
}

async function parseImportFile(file: File) {
  importFileName.value = file.name;
  importStatusMsg.value = '正在本地解析文件（对话原文不会上传）...';
  importParsedEvents.value = [];
  importDetectedNote.value = '';

  try {
    let text = '';
    let lowerName = file.name.toLowerCase();

    if (lowerName.endsWith('.zip')) {
      importStatusMsg.value = '正在本地解压 .zip（自动跳过图片附件）...';
      const buf = new Uint8Array(await file.arrayBuffer());
      const extracted = unzipSync(buf, {
        filter(f) {
          const n = f.name.toLowerCase();
          if (n.includes('__macosx') || n.endsWith('archive_browser.html')) return false;
          return n.endsWith('.json') || n.endsWith('.html') || n.endsWith('.htm');
        },
      });
      const names = Object.keys(extracted);
      // 优先找 MyActivity.json / 我的活动记录.json，其次 MyActivity.html，排除索引页
      const preferred =
        names.find((n) => /conversations\.json$/i.test(n)) ||
        names.find((n) => /myactivity\.json$|我的活动记录\.json$/i.test(n)) ||
        names.find((n) => n.toLowerCase().endsWith('.json') && /gemini|chatgpt|activity|活动/i.test(n)) ||
        names.find((n) => /myactivity\.html?$|我的活动记录\.html?$/i.test(n)) ||
        names.find((n) => (n.toLowerCase().endsWith('.html') || n.toLowerCase().endsWith('.htm')) && /gemini|activity|活动/i.test(n)) ||
        names.find((n) => n.toLowerCase().endsWith('.json')) ||
        names[0];

      if (!preferred) {
        importStatusMsg.value = '这个 .zip 里没有对话活动记录（可能是纯附件或索引包），请换另一个 .zip 试试！';
        return;
      }
      lowerName = preferred.toLowerCase();
      text = new TextDecoder('utf-8').decode(extracted[preferred]);
      importStatusMsg.value = `已提取 ${preferred.split('/').pop()}（包内共 ${names.length} 个文本文件），正在解析...`;
    } else {
      text = await file.text();
    }

    const events: any[] = [];

    if (lowerName.endsWith('.json')) {
      const json = JSON.parse(text);
      const arr = Array.isArray(json) ? json : Array.isArray(json.events) ? json.events : [];
      for (let i = 0; i < arr.length; i++) {
        const item = arr[i];
        if (!item || typeof item !== 'object') continue;
        // 情况 A：标准用量 JSON（已有 input_tokens / output_tokens）
        if (item.input_tokens != null || item.output_tokens != null) {
          const ts = Number(item.occurred_at_ms || (item.time ? Date.parse(item.time) : Date.now())) || Date.now();
          const key = item.event_key || `imp_${await simpleHashKey(`json:${ts}:${i}:${item.input_tokens}:${item.output_tokens}`)}`;
          events.push({
            event_key: key,
            occurred_at_ms: ts,
            local_date: item.local_date || toLocalYmd(ts),
            platform: item.platform || importPlatform.value,
            model_id: item.model_id || importModelId.value,
            input_tokens: Number(item.input_tokens || 0),
            cache_read_tokens: Number(item.cache_read_tokens || 0),
            output_tokens: Number(item.output_tokens || 0),
          });
          continue;
        }
        // 情况 A2：ChatGPT 官方导出 conversations.json（带 mapping 树结构）
        if (item.mapping && typeof item.mapping === 'object') {
          importPlatform.value = 'chatgpt';
          importDetectedNote.value = '自动识别：ChatGPT 官方导出';
          const nodes = Object.values(item.mapping) as any[];
          let lastUserText = '';
          for (const node of nodes) {
            const msg = node?.message;
            if (!msg || !msg.author?.role) continue;
            const parts = Array.isArray(msg.content?.parts) ? msg.content.parts : [];
            const txt = parts.filter((x: any) => typeof x === 'string').join(' ').trim();
            if (!txt) continue;
            if (msg.author.role === 'user') {
              lastUserText = txt;
            } else if (msg.author.role === 'assistant') {
              const sec = Number(msg.create_time || item.create_time || Date.now() / 1000);
              const ts = sec > 1e12 ? sec : Math.round(sec * 1000);
              const slug = String(msg.metadata?.model_slug || item.default_model_slug || 'gpt-4o');
              const inTok = lastUserText ? estimateWebTokens(lastUserText) : 40;
              const outTok = estimateWebTokens(txt);
              const key = `cgpt_${await simpleHashKey(`${item.id || i}|${msg.id || ts}|${outTok}`)}`;
              events.push({
                event_key: key,
                occurred_at_ms: ts,
                local_date: toLocalYmd(ts),
                platform: 'chatgpt',
                model_id: slug,
                input_tokens: inTok,
                cache_read_tokens: 0,
                output_tokens: outTok,
              });
              lastUserText = '';
            }
          }
          continue;
        }
        // 情况 A3：Claude 官方导出 conversations.json（带 chat_messages 数组）
        if (Array.isArray(item.chat_messages)) {
          importPlatform.value = 'claude';
          importDetectedNote.value = '自动识别：Claude 官方导出';
          let lastHumanText = '';
          for (const msg of item.chat_messages) {
            const txt = String(msg?.text || '').trim();
            if (!txt) continue;
            if (msg.sender === 'human') {
              lastHumanText = txt;
            } else if (msg.sender === 'assistant') {
              const ts = msg.created_at ? Date.parse(msg.created_at) : Date.now();
              const validTs = Number.isFinite(ts) ? ts : Date.now();
              const inTok = lastHumanText ? estimateWebTokens(lastHumanText) : 40;
              const outTok = estimateWebTokens(txt);
              const key = `claude_${await simpleHashKey(`${item.uuid || i}|${msg.uuid || validTs}|${outTok}`)}`;
              events.push({
                event_key: key,
                occurred_at_ms: validTs,
                local_date: toLocalYmd(validTs),
                platform: 'claude',
                model_id: importModelId.value.includes('claude') ? importModelId.value : 'claude-sonnet-4-6',
                input_tokens: inTok,
                cache_read_tokens: 0,
                output_tokens: outTok,
              });
              lastHumanText = '';
            }
          }
          continue;
        }
        // 情况 B：Google Takeout MyActivity.json
        const ts = item.time ? Date.parse(item.time) : NaN;
        if (!Number.isFinite(ts)) continue;
        if (!importDetectedNote.value) {
          importPlatform.value = 'gemini';
          importDetectedNote.value = '自动识别：Google Takeout (Gemini)';
        }
        const promptRaw = String(item.title || '').replace(/^(Prompted|已提示|向 Gemini 提问)\s*/i, '');
        const htmlRaw = Array.isArray(item.safeHtmlItem)
          ? item.safeHtmlItem.map((x: any) => String(x?.html || '')).join(' ')
          : '';
        const respText = htmlRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const inTok = estimateWebTokens(promptRaw);
        const outTok = respText ? estimateWebTokens(respText) : Math.max(120, Math.round(inTok * 2.5));
        const key = `takeout_${await simpleHashKey(`${item.time}|${promptRaw.slice(0, 40)}|${respText.length}`)}`;
        events.push({
          event_key: key,
          occurred_at_ms: ts,
          local_date: toLocalYmd(ts),
          platform: importPlatform.value,
          model_id: importModelId.value,
          input_tokens: inTok,
          cache_read_tokens: 0,
          output_tokens: outTok,
        });
      }
    } else if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
      // Google Takeout MyActivity.html 本地 DOM 解析（兼容多种导出结构与中英文日期）
      const doc = new DOMParser().parseFromString(text, 'text/html');
      let cells = Array.from(doc.querySelectorAll('.outer-cell'));
      if (cells.length === 0) cells = Array.from(doc.querySelectorAll('.content-cell'));
      if (cells.length === 0) cells = Array.from(doc.querySelectorAll('div.mdl-grid, article, section'));
      for (let i = 0; i < cells.length; i++) {
        const cellText = (cells[i].textContent || '').replace(/\s+/g, ' ').trim();
        if (cellText.length < 15) continue;
        // 跳过纯产品说明/页头
        if (/^(Products|产品|Google Takeout)/i.test(cellText) && cellText.length < 120) continue;
        const cnDate = cellText.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
        const isoDate = cellText.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        const enDate = cellText.match(/([A-Z][a-z]{2}\s+\d{1,2},\s+\d{4})/);
        let validTs = Date.now();
        if (cnDate) {
          validTs = Date.UTC(Number(cnDate[1]), Number(cnDate[2]) - 1, Number(cnDate[3]), 4, 0, 0);
        } else if (isoDate) {
          validTs = Date.UTC(Number(isoDate[1]), Number(isoDate[2]) - 1, Number(isoDate[3]), 4, 0, 0);
        } else if (enDate) {
          const parsed = Date.parse(enDate[1]);
          if (Number.isFinite(parsed)) validTs = parsed;
        }
        const totalEst = estimateWebTokens(cellText);
        const inTok = Math.max(10, Math.round(totalEst * 0.25));
        const outTok = Math.max(20, totalEst - inTok);
        const key = `takeout_html_${await simpleHashKey(`${validTs}|${i}|${cellText.slice(0, 60)}`)}`;
        events.push({
          event_key: key,
          occurred_at_ms: validTs,
          local_date: toLocalYmd(validTs),
          platform: importPlatform.value,
          model_id: importModelId.value,
          input_tokens: inTok,
          cache_read_tokens: 0,
          output_tokens: outTok,
        });
      }
    } else if (lowerName.endsWith('.csv')) {
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      const header = (lines[0] || '').toLowerCase();
      if (header.includes('deepseek')) {
        importPlatform.value = 'deepseek';
        importDetectedNote.value = '自动识别：DeepSeek CSV 账单';
      } else if (header.includes('qwen') || header.includes('dashscope')) {
        importPlatform.value = 'qwen';
        importDetectedNote.value = '自动识别：通义千问 CSV 账单';
      } else if (!importDetectedNote.value) {
        importDetectedNote.value = '自动识别：CSV 用量表';
      }
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
        if (cols.length < 3) continue;
        const dateStr = cols[0];
        const ts = Date.parse(dateStr) || Date.now();
        const model = cols[1] || importModelId.value;
        const inTok = Number(cols[2] || 0);
        const outTok = Number(cols[3] || 0);
        if (inTok + outTok <= 0) continue;
        const key = `csv_${await simpleHashKey(`${dateStr}|${model}|${inTok}|${outTok}|${i}`)}`;
        events.push({
          event_key: key,
          occurred_at_ms: ts,
          local_date: toLocalYmd(ts),
          platform: importPlatform.value,
          model_id: model,
          input_tokens: inTok,
          cache_read_tokens: 0,
          output_tokens: outTok,
        });
      }
    }

    importParsedEvents.value = events;
    const totalEstTok = events.reduce((a, b) => a + b.input_tokens + b.cache_read_tokens + b.output_tokens, 0);
    importStatusMsg.value =
      events.length > 0
        ? `解析成功（${lowerName.split('/').pop()}）：共 ${events.length} 条记录，预计 ${formatTokens(totalEstTok, unit.value)} Tokens（将自动去重入库）`
        : `未识别到有效记录（已检查文件：${lowerName.split('/').pop()}）。如果这是附件分卷，请换另一个 .zip 试试！`;
  } catch (err: any) {
    importStatusMsg.value = `解析失败：${err?.message || '文件格式有误'}`;
  }
}

async function submitBatchImport() {
  if (importParsedEvents.value.length === 0) return;
  importLoading.value = true;
  let totalInserted = 0;
  let totalSkipped = 0;
  try {
    // 将用户当前选择的平台与模型应用到解析列表
    const all = importParsedEvents.value.map((e) => ({
      ...e,
      platform: importPlatform.value,
      model_id: e.model_id || importModelId.value,
    }));
    const batchSize = 300;
    for (let i = 0; i < all.length; i += batchSize) {
      const chunk = all.slice(i, i + batchSize);
      importStatusMsg.value = `正在导入 ${Math.min(i + batchSize, all.length)} / ${all.length}...`;
      const resp = await fetch('/api/import-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          member_id: selectedMember.value === 'all' ? 'owner' : selectedMember.value,
          events: chunk,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${resp.status}`);
      }
      const res = await resp.json();
      totalInserted += Number(res.inserted || 0);
      totalSkipped += Number(res.skipped || 0);
    }
    importStatusMsg.value = `导入完成！新增 ${totalInserted} 条，自动去重跳过 ${totalSkipped} 条。`;
    importParsedEvents.value = [];
    await fetchDashboard();
  } catch (err: any) {
    importStatusMsg.value = `导入失败：${err?.message || '请检查管理员密钥'}`;
  } finally {
    importLoading.value = false;
  }
}

async function submitManualUsage() {
  manualSaving.value = true;
  try {
    const resp = await fetch('/api/manual-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        platform: manualPlatform.value,
        member_id: selectedMember.value === 'all' ? 'owner' : selectedMember.value,
        model_id: manualModelId.value,
        input_tokens: Number(manualInputTokens.value || 0),
        cache_read_tokens: Number(manualCacheTokens.value || 0),
        output_tokens: Number(manualOutputTokens.value || 0),
        cost_usd: manualCostUsd.value.trim() !== '' ? Number(manualCostUsd.value) : null,
      }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      alert(err.error || '记录失败，请检查管理员密钥');
      return;
    }
    showManualModal.value = false;
    await fetchDashboard();
  } finally {
    manualSaving.value = false;
  }
}

async function submitCalibrate() {
  calSaving.value = true;
  try {
    const resp = await fetch('/api/quota/calibrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        pool: calPool.value,
        remaining_pct: Number(calRemaining.value),
        weekly_budget_usd: Number(calBudget.value),
        reset_in_hours: Number(calResetHours.value),
      }),
    });
    if (!resp.ok) {
      alert('校准失败，请确认管理员密钥是否正确');
      return;
    }
    showCalibrate.value = false;
    await fetchDashboard();
  } finally {
    calSaving.value = false;
  }
}

async function addMember() {
  const name = newMemberName.value.trim();
  if (!name) return;
  familySaving.value = true;
  try {
    const resp = await fetch('/api/family/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ name }),
    });
    if (!resp.ok) {
      alert('添加成员失败，请检查管理员密钥');
      return;
    }
    const res = await resp.json();
    generatedTokenInfo.value = { name, token: res.device_token };
    newMemberName.value = '';
    await fetchDashboard();
  } finally {
    familySaving.value = false;
  }
}

async function generateExtraToken(memberId: string, memberName: string) {
  const resp = await fetch(`/api/family/members/${memberId}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ device_name: `${memberName} 新设备` }),
  });
  if (resp.ok) {
    const res = await resp.json();
    generatedTokenInfo.value = { name: memberName, token: res.device_token };
    await fetchDashboard();
  }
}

async function disableMember(memberId: string) {
  if (!confirm('确定停用该家庭成员吗？')) return;
  const resp = await fetch(`/api/family/members/${memberId}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  if (resp.ok) {
    if (selectedMember.value === memberId) selectedMember.value = 'all';
    await fetchDashboard();
  }
}

function saveKeys() {
  adminKey.value = inputAdminKey.value.trim();
  viewerKey.value = inputViewerKey.value.trim();
  localStorage.setItem('agy_admin_key', adminKey.value);
  localStorage.setItem('agy_viewer_key', viewerKey.value);
  showKeyModal.value = false;
  fetchDashboard();
}

function copyText(t: string) {
  navigator.clipboard?.writeText(t);
}

const formattedUpdateTime = computed(() => {
  const ts = data.value?.updated_at_ms;
  if (!ts) return '--';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}:${ss}`;
});

const filteredModels = computed(() => {
  const list = data.value?.models || [];
  const filtered =
    providerFilter.value === 'all' ? [...list] : list.filter((m) => m.provider === providerFilter.value);
  return filtered.sort((a, b) =>
    modelMetric.value === 'usd' ? b.cost_usd - a.cost_usd : b.total_tokens - a.total_tokens
  );
});

const activeMascotBg = computed<{ src: string; label: string; isGroup?: boolean } | null>(() => {
  if (!showMascotBg.value) return null;
  // 1. 优先响应模型消耗内的系别筛选
  if (providerFilter.value === 'gemini') return { src: '/themes/gemini-girl.webp?v=2', label: 'Gemini' };
  if (providerFilter.value === 'openai') return { src: '/themes/gpt-dragon.webp?v=2', label: 'GPT 龙娘' };
  if (providerFilter.value === 'claude') return { src: '/themes/claude-girl.webp?v=2', label: 'Claude' };
  if (providerFilter.value === 'deepseek') return { src: '/themes/deepseek-whale.webp?v=2', label: 'DeepSeek' };

  // 2. 全部平台下展示全员 14 位 AI 娘大合照！
  if (platform.value === 'all') {
    return { src: '/themes/all-mascots-group.webp?v=3', label: '全员合照', isGroup: true };
  }

  // 3. 按当前选中的平台自动匹配二创背景
  if (platform.value === 'antigravity' || platform.value === 'pi' || platform.value === 'gemini' || platform.value === 'ai_studio') {
    return { src: '/themes/gemini-girl.webp?v=2', label: 'Gemini' };
  }
  if (platform.value === 'chatgpt' || platform.value === 'codex') {
    return { src: '/themes/gpt-dragon.webp?v=2', label: 'GPT 龙娘' };
  }
  if (platform.value === 'claude' || platform.value === 'claude_code') {
    return { src: '/themes/claude-girl.webp?v=2', label: 'Claude' };
  }
  if (platform.value === 'deepseek') {
    return { src: '/themes/deepseek-whale.webp?v=2', label: 'DeepSeek' };
  }
  if (platform.value === 'qwen') return { src: '/themes/qwen-girl.webp?v=2', label: '通义千问' };
  if (platform.value === 'kimi') return { src: '/themes/kimi-girl.webp?v=2', label: 'Kimi' };
  if (platform.value === 'zhipu') return { src: '/themes/zhipu-girl.webp?v=2', label: '智谱 GLM' };
  if (platform.value === 'doubao') return { src: '/themes/doubao-girl.webp?v=2', label: 'Seed 豆包' };
  if (platform.value === 'minimax') return { src: '/themes/minimax-girl.webp?v=2', label: 'MiniMax' };
  if (platform.value === 'hunyuan') return { src: '/themes/hunyuan-girl.webp?v=2', label: '混元' };
  if (platform.value === 'grok') return { src: '/themes/grok-girl.webp?v=3', label: 'Grok' };
  if (platform.value === 'mimo') return { src: '/themes/mimo-girl.webp?v=3', label: '小米 MiMo' };
  if (platform.value === 'mistral') return { src: '/themes/mistral-girl.webp?v=3', label: 'Mistral' };
  if (platform.value === 'ernie') return { src: '/themes/ernie-girl.webp?v=3', label: '文心一言' };

  // 3. 全部平台下按当前排第一的模型系别匹配
  const topProv = filteredModels.value[0]?.provider;
  if (topProv === 'openai') return { src: '/themes/gpt-dragon.webp?v=2', label: 'GPT 龙娘' };
  if (topProv === 'claude') return { src: '/themes/claude-girl.webp?v=2', label: 'Claude' };
  if (topProv === 'deepseek') return { src: '/themes/deepseek-whale.webp?v=2', label: 'DeepSeek' };
  if (topProv === 'qwen') return { src: '/themes/qwen-girl.webp?v=2', label: '通义千问' };
  if (topProv === 'kimi') return { src: '/themes/kimi-girl.webp?v=2', label: 'Kimi' };
  if (topProv === 'zhipu') return { src: '/themes/zhipu-girl.webp?v=2', label: '智谱 GLM' };
  if (topProv === 'doubao') return { src: '/themes/doubao-girl.webp?v=2', label: 'Seed 豆包' };
  if (topProv === 'minimax') return { src: '/themes/minimax-girl.webp?v=2', label: 'MiniMax' };
  if (topProv === 'hunyuan') return { src: '/themes/hunyuan-girl.webp?v=2', label: '混元' };
  if (topProv === 'grok') return { src: '/themes/grok-girl.webp?v=3', label: 'Grok' };
  if (topProv === 'mimo') return { src: '/themes/mimo-girl.webp?v=3', label: '小米 MiMo' };
  if (topProv === 'mistral') return { src: '/themes/mistral-girl.webp?v=3', label: 'Mistral' };
  if (topProv === 'ernie') return { src: '/themes/ernie-girl.webp?v=3', label: '文心一言' };
  return { src: '/themes/gemini-girl.webp?v=2', label: 'Gemini' };
});

const tokenBarWidths = computed(() => {
  const t = data.value?.totals;
  if (!t || t.total_tokens <= 0) return { input: 0, cache: 0, output: 0 };
  const total = t.total_tokens;
  return {
    input: Math.max(2, (t.input_tokens / total) * 100),
    cache: Math.max(2, (t.cache_read_tokens / total) * 100),
    output: Math.max(1, (t.output_tokens / total) * 100),
  };
});

const heatmapWeeks = computed(() => {
  const days = data.value?.heatmap.days || [];
  const map = new Map<number, HeatmapDay[]>();
  for (const d of days) {
    if (!map.has(d.week_index)) map.set(d.week_index, []);
    map.get(d.week_index)!.push(d);
  }
  return Array.from(map.entries()).map(([weekIndex, list]) => ({
    weekIndex,
    days: list.sort((a, b) => a.day_of_week - b.day_of_week),
  }));
});

const heatmapStartShort = computed(() => {
  const s = data.value?.heatmap.start_date || '';
  return s ? s.slice(5) : '--';
});

const dailyUsageStats = computed(() => {
  const allDays = (data.value?.heatmap.days || [])
    .filter((d) => d.date <= todayYmd.value)
    .slice()
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const activeDays = allDays.filter((d) => d.total_tokens > 0 || d.cost_usd > 0);
  const list = dailyShowEmpty.value ? allDays.slice(0, 30) : activeDays;
  const useUsd = modelMetric.value === 'usd';
  const maxVal = list.reduce((mx, d) => Math.max(mx, useUsd ? d.cost_usd : d.total_tokens), 0);
  const sumTokens = activeDays.reduce((s, d) => s + d.total_tokens, 0);
  const sumUsd = activeDays.reduce((s, d) => s + d.cost_usd, 0);
  const avgTokens = activeDays.length > 0 ? Math.round(sumTokens / activeDays.length) : 0;
  const avgUsd = activeDays.length > 0 ? sumUsd / activeDays.length : 0;
  return { list, activeCount: activeDays.length, maxVal, avgTokens, avgUsd };
});

function stepSelectedDate(delta: number) {
  const next = shiftYmd(selectedDate.value || todayYmd.value, delta);
  if (next > todayYmd.value) return;
  selectedDate.value = next;
}

function jumpToDayDashboard(ymd: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
  calendarOpen.value=false
  document.querySelector('.phoneStats')?.scrollTo(0,0);window.scrollTo(0,0);
  selectedDate.value = ymd;
  if (range.value !== 'day') {
    range.value = 'day';
  } else {
    fetchDashboard();
  }
}

function heatCellClass(level: number): string {
  if (theme.value === 'light') {
    switch (level) {
      case 1:
        return 'bg-[#c9ebdc] border-[#b3e0cc]';
      case 2:
        return 'bg-[#86d4b3] border-[#71c5a1]';
      case 3:
        return 'bg-[#3db382] border-[#2ea071]';
      case 4:
        return 'bg-[#178259] border-[#116d49]';
      default:
        return 'bg-black/[0.045] border-black/[0.06]';
    }
  }
  switch (level) {
    case 1:
      return 'bg-[#173c32] border-[#215144]';
    case 2:
      return 'bg-[#1f624f] border-[#2b7a63]';
    case 3:
      return 'bg-[#2a9474] border-[#39ac89]';
    case 4:
      return 'bg-[#43cc9e] border-[#66ddb5]';
    default:
      return 'bg-white/[0.055] border-white/[0.08]';
  }
}

function isOnline(lastSeen: number | null): boolean {
  if (!lastSeen) return false;
  return Date.now() - lastSeen < 15 * 60_000;
}

function fmtUsd(v: number): string {
  return `$${v.toFixed(2)}`;
}

function getMemberSegments(m: any): Array<{ key: string; label: string; color: string; pct: number }> {
  const list = Array.isArray(m?.segments) ? m.segments : [];
  const isUsd = modelMetric.value === 'usd';
  return list
    .map((s: any) => ({
      key: s.key,
      label: s.label,
      color: s.color,
      pct: isUsd ? Number(s.cost_pct || 0) : Number(s.token_pct || 0),
    }))
    .filter((s: any) => s.pct > 0)
    .sort((a: any, b: any) => b.pct - a.pct);
}

function getMemberTopAi(m: any): { label: string; color: string | null } {
  const segs = getMemberSegments(m);
  if (segs.length > 0) return { label: segs[0].label, color: segs[0].color };
  return { label: m?.top_model || '暂无调用', color: null };
}

const RANGE_TABS: Array<{ key: RangeKey; label: string }> = [
  { key: 'today', label: '今日' },
  { key: 'day', label: '按日' },
  { key: '7d', label: '近 7 天' },
  { key: '30d', label: '近 30 天' },
  { key: 'all', label: '全部' },
];
const rangeTabIndex = computed(() => {
  const idx = RANGE_TABS.findIndex((t) => t.key === range.value);
  return idx >= 0 ? idx : 0;
});

const isScrolled = ref(false);
let lastFetchAtMs = 0;

const hasAnyModalOpen = computed(
  () =>
    showCalibrate.value ||
    showFamily.value ||
    showManualModal.value ||
    showImportModal.value ||
    showTierModal.value ||
    showTabManager.value ||
    showKeyModal.value
);

function closeAllModals() {
  showCalibrate.value = false;
  showFamily.value = false;
  showManualModal.value = false;
  showImportModal.value = false;
  showTierModal.value = false;
  showTabManager.value = false;
  showKeyModal.value = false;
}

watch(hasAnyModalOpen, (open) => {
  if (typeof document !== 'undefined') {
    document.body.style.overflow = open ? 'hidden' : '';
  }
});

function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && hasAnyModalOpen.value) {
    closeAllModals();
  }
}

function handleVisibilityChange() {
  if (document.visibilityState === 'visible' && !loading.value &&
      (getLocalTodayYmd() !== todayYmd.value || Date.now() - lastFetchAtMs > 60_000 || codexQuotas.value.some(q => q.reset_at_ms && q.reset_at_ms <= Date.now()))) {
    fetchDashboard();
  }
}

function handleWindowScroll() {
  isScrolled.value = window.scrollY > 10;
}
function handleGlassPointerMove(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${e.clientX - rect.left}px`);
  el.style.setProperty('--my', `${e.clientY - rect.top}px`);
}

async function fetchPerks() {
  try {
    const resp = await fetch('/api/perks', { headers: authHeaders() });
    if (!resp.ok) return;
    const json = (await resp.json()) as PerksResponse;
    perksItems.value = json.items || [];
    perksUnreadCount.value = Number(json.unread_count || 0);
    perksLastScanMs.value = json.last_scan_at_ms ?? null;
    perksPiOAuth.value = json.pi_oauth ?? null;
  } catch {
    // ignore
  }
}

async function scanPerksNow() {
  perksScanning.value = true;
  try {
    const resp = await fetch('/api/perks/scan', { method: 'POST', headers: authHeaders() });
    if (resp.ok) {
      const json = (await resp.json()) as PerksResponse;
      perksItems.value = json.items || [];
      perksUnreadCount.value = Number(json.unread_count || 0);
      perksLastScanMs.value = json.last_scan_at_ms ?? null;
      perksPiOAuth.value = json.pi_oauth ?? null;
    }
  } finally {
    perksScanning.value = false;
  }
}

async function setPerkStatus(id: string, status: AiPerkStatus) {
  const resp = await fetch(`/api/perks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ status }),
  });
  if (resp.ok) await fetchPerks();
}

async function submitNewPerk() {
  const title = newPerkTitle.value.trim();
  if (!title) return;
  newPerkSaving.value = true;
  try {
    const resp = await fetch('/api/perks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({
        title,
        vendor: newPerkVendor.value.trim() || '自定义来源',
        category: newPerkCategory.value,
        is_independent: true,
        summary: newPerkSummary.value.trim(),
        how_to_use: newPerkHowTo.value.trim(),
        url: newPerkUrl.value.trim(),
        status: 'unread',
      }),
    });
    if (resp.ok) {
      newPerkTitle.value = '';
      newPerkVendor.value = '';
      newPerkSummary.value = '';
      newPerkHowTo.value = '';
      newPerkUrl.value = '';
      showAddPerkForm.value = false;
      await fetchPerks();
    }
  } finally {
    newPerkSaving.value = false;
  }
}

const filteredPerks = computed(() =>
  perksItems.value.filter(
    (p) => p.status !== 'dismissed' && (perksFilter.value === 'all' || p.category === perksFilter.value)
  )
);

onMounted(() => {
  lastFetchAtMs = Date.now();
  fetchDashboard();
  fetchPricingCatalog();
  fetchPerks();
  handleWindowScroll();
  window.addEventListener('scroll', handleWindowScroll, { passive: true });
  window.addEventListener('keydown', handleGlobalKeydown);
  document.addEventListener('visibilitychange', handleVisibilityChange);
});

onBeforeUnmount(() => {
  dashboardRequest?.abort();
  dashboardRequest = undefined;
  window.clearTimeout(refreshTimer);
  window.removeEventListener('scroll', handleWindowScroll);
  window.removeEventListener('keydown', handleGlobalKeydown);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  document.body.style.overflow = '';
});
</script>

<template>
  <div :class="['relative min-h-screen bg-transparent text-main',!homeActive && 'pb-14']">
    <!-- 雕塑级静态中性丝绸光影背景（零耗电动画，为高透液态玻璃提供真实折射层次） -->
    <div class="liquid-bg" aria-hidden="true">
      <div class="liquid-silk liquid-silk-1" />
      <div class="liquid-silk liquid-silk-2" />
      <div class="liquid-silk liquid-silk-3" />
    </div>

    <!-- 顶部滚动边缘渐隐层（Scroll Edge Effect） -->
    <div v-if="!phoneStats" :class="['lg-scroll-edge', isScrolled && 'is-scrolled']" aria-hidden="true" />

    <nav v-if="homeAvailable" class="dock mainDock" aria-label="主导航">
 <button :aria-current="currentTab==='首页'?'page':undefined" @click="switchTab('首页')"><svg viewBox="0 0 24 24"><path d="M3 10 12 3l9 7v10H15v-7H9v7H3Z" fill="currentColor"/></svg>首页</button>
 <button :aria-current="currentTab==='统计'?'page':undefined" @click="switchTab('统计')"><svg viewBox="0 0 24 24"><path d="M5 20v-8m7 8V4m7 16V9" stroke-width="3.7"/></svg>统计</button>
 <button :aria-current="currentTab==='全部平台'?'page':undefined" @click="switchTab('全部平台')"><svg viewBox="0 0 24 24"><path d="M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z"/></svg>平台</button>
 <button :aria-current="currentTab==='更多'?'page':undefined" @click="switchTab('更多')"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.3"/><path d="M8 12h.01M12 12h.01M16 12h.01" stroke-width="2.6"/></svg>更多{{perksUnreadCount?' · '+perksUnreadCount:''}}</button>
</nav>
    <MobileHome :page="primaryPage" v-if="homeActive && data" :data="data" :headers="authHeaders" :dark="theme==='dark'" :unit="unit" :unread="perksUnreadCount" :error="errorMsg" :loading="loading" :region="meterRegion" :order="tabsConfig.order" :include="includeRead" @action="mobileAction" @detail="viewStats" @toggle="includeRead=!includeRead"/>
    <div v-else :class="{phoneStats}" class="relative z-10 mx-auto max-w-[1180px] px-3 sm:px-6 pt-2.5 sm:pt-5">
      <div v-if="phoneStats" class="phTools">
        <div class="phLine">
          <strong>用量统计</strong>
          <button aria-label="切换外观" @click="mobileAction('theme')">{{theme==='dark'?'☼':'☾'}}</button>
          <button aria-label="刷新统计" @click="fetchDashboard">↻</button>
        </div>
        <div class="phFilters">
          <button v-if="!calendarOpen" @click="calendarOpen=true">显示日历</button>
          <button @click="phonePanel=phonePanel==='platform'?'':'platform'">{{platform==='all'?'全部平台':PLATFORM_META[platform].label}} ﹀</button>
          <button v-if="data?.is_admin" @click="phonePanel=phonePanel==='member'?'':'member'">{{selectedMember==='all'?'全家庭组':data.members.find(m=>m.id===selectedMember)?.name||'成员'}} ﹀</button>

        </div>
        <div class="phList" v-if="phonePanel==='platform'">
          <button @click="platform='all';phonePanel=''">全部平台</button>
          <button v-for="k in tabsConfig.order" :key="k" @click="platform=k;phonePanel=''">{{PLATFORM_META[k]?.label}}</button>
        </div>
        <div class="phList" v-if="phonePanel==='member'&&data?.is_admin">
          <button @click="selectedMember='all';phonePanel=''">全家庭组</button>
          <button v-for="m in data.members" :key="m.id" @click="selectedMember=m.id;phonePanel=''">{{m.name}}</button>
        </div>

      </div>
      <template v-else>
      <!-- 悬浮光学 Liquid Glass 顶部导航透镜 Dock -->
      <header
        @pointermove="handleGlassPointerMove"
        :class="[
          'sticky top-2.5 z-30 lg-chrome px-3 sm:px-4 py-1.5 sm:py-2 flex items-center justify-between gap-2 mb-3',
          isScrolled && 'is-scrolled',
        ]"
      >
        <div class="flex items-center gap-2 min-w-0">
          <img
            src="/icon-192.png?v=2"
            :alt="appLabel"
            class="w-6 h-6 sm:w-[26px] sm:h-[26px] rounded-full shrink-0"
          />
          <div class="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <h1 class="text-[15px] sm:text-[16px] font-semibold tracking-tight text-main shrink-0 leading-none">
              {{ appLabel }}
            </h1>
            <button
              v-if="data?.plan"
              @click="openTierModal()"
              :title="data.is_admin ? '点击切换/锁定套餐档位' : '当前套餐'"
              :class="[
                'px-2 py-0.5 rounded-full text-[9px] sm:text-[10px] font-semibold tracking-wider uppercase shrink-0 transition active:scale-95',
                tierBadgeClass(data.plan.tier),
              ]"
            >
              {{ data.plan.tier }}
            </button>
            <span class="hidden sm:inline text-[11px] text-muted tabular-nums whitespace-nowrap ml-0.5">
              {{ formattedUpdateTime }} 更新
            </span>
          </div>
        </div>

        <div class="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <!-- 手机端超紧凑单胶囊单位切换，为顶栏留出呼吸感 -->
          <button
            @click="unit = unit === 'en' ? 'cn' : 'en'"
            title="切换数字单位（M/B ↔ 万/亿）"
            class="sm:hidden h-6 px-2.5 rounded-full agy-seg text-[10.5px] font-medium text-main active:scale-95 transition whitespace-nowrap"
          >
            {{ unit === 'en' ? 'M/B' : '万/亿' }}
          </button>

          <!-- 桌面端双段弹性滑块单位切换 -->
          <div class="hidden sm:grid relative grid-cols-2 rounded-full agy-seg p-[3px] text-[11px] lg-slider-track">
            <span
              class="lg-slider-thumb"
              :style="{
                width: 'calc((100% - 6px) / 2)',
                transform: `translateX(${unit === 'en' ? '0%' : '100%'})`,
              }"
            />
            <button
              @click="unit = 'en'"
              :class="[
                'relative z-10 px-2.5 py-0.5 rounded-full transition-colors text-center whitespace-nowrap',
                unit === 'en' ? 'lg-seg-active' : 'text-sub hover:text-main',
              ]"
            >
              M/B
            </button>
            <button
              @click="unit = 'cn'"
              :class="[
                'relative z-10 px-2.5 py-0.5 rounded-full transition-colors text-center whitespace-nowrap',
                unit === 'cn' ? 'lg-seg-active' : 'text-sub hover:text-main',
              ]"
            >
              万/亿
            </button>
          </div>

          <button
            @click="theme = theme === 'light' ? 'dark' : 'light'"
            :title="theme === 'light' ? '切换为夜间黑钛液态玻璃' : '切换为日间钛银液态玻璃'"
            class="h-7 w-7 sm:h-8 sm:w-8 lg-icon-bare"
          >
            <svg
              v-if="theme === 'light'"
              class="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
            </svg>
            <svg
              v-else
              class="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2" />
              <path d="M12 20v2" />
              <path d="m4.93 4.93 1.41 1.41" />
              <path d="m17.66 17.66 1.41 1.41" />
              <path d="M2 12h2" />
              <path d="M20 12h2" />
              <path d="m6.34 17.66-1.41 1.41" />
              <path d="m19.07 4.93-1.41 1.41" />
            </svg>
          </button>

          <button
            @click="showPerksModal = true; fetchPerks()"
            title="AI 独立额度 & 羊毛雷达"
            class="relative h-7 w-7 sm:h-8 sm:w-8 lg-icon-bare"
          >
            <svg
              class="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 3l1.9 5.1 5.1 1.9-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
              <path d="M19 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
            </svg>
            <span
              v-if="perksUnreadCount > 0"
              class="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-1 rounded-full bg-[#ef4444] text-white text-[9px] font-bold flex items-center justify-center leading-none"
            >
              {{ perksUnreadCount }}
            </span>
          </button>

          <button
            @click="fetchDashboard"
            title="刷新数据"
            class="h-7 w-7 sm:h-8 sm:w-8 lg-icon-bare"
          >
            <svg
              :class="['w-4 h-4', loading && 'animate-spin']"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </button>

          <button
            @click="openFamilyCenter('members')"
            title="共享组 / API 余额池 / 预警管理"
            class="h-7 w-7 sm:h-8 sm:w-8 lg-icon-bare"
          >
            <svg
              class="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </button>

          <button
            @click="showKeyModal = true"
            title="密钥与权限设置"
            class="h-7 w-7 sm:h-8 sm:w-8 lg-icon-bare"
          >
            <svg
              class="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="7.5" cy="15.5" r="5.5" />
              <path d="m21 2-9.6 9.6" />
              <path d="m15.5 7.5 3 3L22 7l-3-3" />
            </svg>
          </button>
        </div>
      </header>

      <!-- 独立平台分栏：26–28px 纤细微透胶囊 + 自定义排序与折叠 -->
      <div class="mb-2.5 flex flex-col gap-1.5">
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          <button
            @click="platform = 'all'"
            :class="[
              'h-7 px-3 rounded-full text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 active:scale-[0.97]',
              platform === 'all' ? 'lg-pill-active' : 'agy-pill',
            ]"
          >
            <span>全部平台</span>
          </button>

          <button
            v-for="p in pinnedPlatformItems"
            :key="p.key"
            @click="platform = p.key"
            :class="[
              'h-7 px-3 rounded-full text-[11.5px] sm:text-xs flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 active:scale-[0.97]',
              platform === p.key ? 'lg-pill-active' : 'agy-pill',
            ]"
          >
            <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: p.dot }" />
            <span>{{ p.label }}</span>
          </button>

          <!-- 折叠区展开开关 -->
          <button
            v-if="foldedPlatformItems.length > 0"
            @click="showCnPlatforms = !showCnPlatforms"
            :class="[
              'h-7 px-3 rounded-full text-[11.5px] sm:text-xs flex items-center justify-center gap-1 transition-all whitespace-nowrap shrink-0 active:scale-[0.97]',
              isFoldedPlatformActive || showCnPlatforms ? 'lg-pill-active' : 'agy-pill',
            ]"
          >
            <span>{{ activeFoldedLabel }}</span>
            <span class="text-[10px] opacity-75">{{ showCnPlatforms ? '▴' : '▾' }}</span>
          </button>

          <!-- 自定义排序 / 置顶折叠设置按钮（裸放细线齿轮） -->
          <button
            @click="showTabManager = true"
            title="自定义平台标签顺序与折叠"
            class="ml-auto h-7 w-7 lg-icon-bare shrink-0"
          >
            <svg
              class="w-3.5 h-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </button>
        </div>

        <!-- 折叠展开的次要平台行 -->
        <Transition name="lg-slide">
          <div
            v-if="showCnPlatforms && foldedPlatformItems.length > 0"
            class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
          >
            <span class="text-[10px] text-muted px-1 shrink-0">更多</span>
            <button
              v-for="c in foldedPlatformItems"
              :key="c.key"
              @click="platform = c.key"
              :class="[
                'h-[26px] px-2.5 rounded-full text-[11px] flex items-center justify-center gap-1.5 transition-all whitespace-nowrap shrink-0 active:scale-[0.97]',
                platform === c.key ? 'lg-pill-active' : 'agy-pill',
              ]"
            >
              <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: c.dot }" />
              <span>{{ c.label }}</span>
            </button>
          </div>
        </Transition>
      </div>

      <!-- 时间维度切换条 + 管理员家庭成员视角条（桌面端同行左右分布，手机端自然堆叠） -->
      <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 mb-3">
        <div class="relative grid grid-cols-5 rounded-full agy-seg-glass p-[3px] lg-slider-track lg:min-w-[300px]">
          <span
            class="lg-slider-thumb"
            :style="{
              width: 'calc((100% - 6px) / 5)',
              transform: `translateX(${rangeTabIndex * 100}%)`,
            }"
          />
          <button
            v-for="tab in RANGE_TABS"
            :key="tab.key"
            @click="range = tab.key"
            :class="[
              'relative z-10 h-6 sm:h-[26px] rounded-full text-[11.5px] sm:text-xs transition-colors flex items-center justify-center',
              range === tab.key ? 'lg-seg-active' : 'text-sub hover:text-main',
            ]"
          >
            {{ tab.label }}
          </button>
        </div>

        <!-- 管理员专属：家庭组成员独立视角切换条（仅管理员可见，普通成员彻底隐藏） -->
        <div
          v-if="data && data.is_admin && data.members.length > 0"
          class="flex items-center gap-1.5 overflow-x-auto no-scrollbar"
        >
          <button
            @click="selectedMember = 'all'"
            :class="[
              'h-7 px-3 rounded-full text-[11.5px] sm:text-xs whitespace-nowrap transition active:scale-95 shrink-0',
              selectedMember === 'all' ? 'lg-tint-active' : 'agy-pill',
            ]"
          >
            全家庭组 ({{ data.member_count }})
          </button>
          <button
            v-for="m in data.members"
            :key="m.id"
            @click="selectedMember = m.id"
            :class="[
              'h-7 px-2.5 rounded-full text-[11.5px] sm:text-xs whitespace-nowrap flex items-center gap-1.5 transition active:scale-95 shrink-0',
              selectedMember === m.id ? 'lg-pill-active' : 'agy-pill',
            ]"
          >
            <span
              class="w-1.5 h-1.5 rounded-full shrink-0"
              :style="{ backgroundColor: isOnline(m.last_seen_at_ms) ? '#10b981' : '#868a92' }"
            />
            <span>{{ m.name }}</span>
            <span class="text-[9px] uppercase opacity-70">{{ m.plan_tier }}</span>
          </button>
        </div>
      </div>

      </template>
          <button v-if="phoneStats && data?.meter && calendarOpen && !calendarRows" class="w-full py-4 text-sm" @click="retryCalendar++">{{calendarFailed?'历史未同步 · 点击重试':'正在读取使用日历…'}}</button>
          <Activity v-if="phoneStats && data?.meter && calendarOpen && calendarRows" :groups="calendarRows" :include="includeRead" @toggle="includeRead=!includeRead" :days="data.heatmap.days" :today="todayYmd" :unit="unit" :daily="heatmapView==='daily'" :metric="modelMetric" :selected="selectedDay?.date" :models="selectedDayModels" :status="dayStatus" @choose="chooseDate" @jump="jumpToDayDashboard" @mode="heatmapView=$event?'daily':'heatmap'" @metric="modelMetric=$event" />
        <div v-if="phoneStats" class="phRange"><button v-for="tab of RANGE_TABS" :key="tab.key" :aria-pressed="range===tab.key" @click="range=tab.key;phonePanel=''">{{tab.label}}</button></div>
      <!-- 按日选择器（仅在「按日」模式下弹性展开） -->
      <Transition name="lg-slide">
        <div
          v-if="range === 'day'"
          class="pickerDay flex flex-wrap items-center justify-between gap-2 agy-card px-3.5 py-2 mb-3"
        >
          <div class="flex items-center gap-1.5">
            <button
              @click="stepSelectedDate(-1)"
              class="h-7 px-3 rounded-full agy-seg text-xs text-sub hover:text-main active:scale-95 transition"
              title="前一天"
            >
              ‹ 前一天
            </button>
            <input
              type="date"
              v-model="selectedDate"
              :max="todayYmd"
              class="agy-input rounded-full h-7 px-3 text-xs font-medium text-main tabular-nums"
            />
            <button
              @click="stepSelectedDate(1)"
              :disabled="selectedDate >= todayYmd"
              class="h-7 px-3 rounded-full agy-seg text-xs text-sub hover:text-main disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition"
              title="后一天"
            >
              后一天 ›
            </button>
          </div>
          <div class="flex items-center gap-1.5 text-[11px] text-sub">
            <span class="px-2.5 py-0.5 rounded-full agy-seg text-muted">{{ formatWeekdayShort(selectedDate) }}</span>
            <button
              v-if="selectedDate !== shiftYmd(todayYmd, -1)"
              @click="selectedDate = shiftYmd(todayYmd, -1)"
              class="px-2.5 py-0.5 rounded-full agy-seg hover:text-main active:scale-95 transition"
            >
              昨天
            </button>
            <button
              v-if="selectedDate !== todayYmd"
              @click="selectedDate = todayYmd"
              class="px-2.5 py-0.5 rounded-full agy-btn-primary text-[11px] active:scale-95 transition"
            >
              回今天
            </button>
          </div>
        </div>
      </Transition>

      <div v-if="errorMsg" class="mb-3 rounded-2xl agy-error-banner px-3.5 py-2.5 text-xs">
        {{ errorMsg }}
      </div>


      <!-- 主内容区 -->
      <div v-if="data" class="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <!-- 左列 -->
        <div class="lg:col-span-7 flex flex-col gap-3.5">
          <div v-if="platform==='grok'&&!data.grok" class="agy-card p-4 text-sm">Grok · 暂无官方周额度及账单读数。下方只统计已同步的用量记录。</div>

          <div v-if="data.meter" ref="meterHost" :class="{phoneMeter:phoneStats}" class="min-w-0 text-main"></div>
          <GrokPanel v-if="data.grok" :report="data.grok" :headers="authHeaders" :offline="Boolean(errorMsg)" />
          <div v-if="['all', 'codex', 'antigravity'].includes(platform)" class="agy-card quota-sheet">
            <section v-if="platform !== 'antigravity'" aria-label="Codex 额度" class="quota-block">
              <div v-if="!codexQuotas.length" class="quota-line">
                <h2>Codex</h2><span class="quota-note">等待同步额度</span>
              </div>
              <div v-for="q in codexQuotas" :key="q.pool" class="quota-meter">
                <div class="quota-line">
                  <h2>Codex <span class="quota-tag">{{ q.pool === 'codex' ? '7 天剩余' : '5 小时剩余' }}</span></h2>
                  <strong>{{ Number(q.remaining_pct.toFixed(1)) }}%</strong>
                </div>
                <div class="quota-track agy-track"><span :style="{ width: q.remaining_pct + '%' }" :class="{ low: q.remaining_pct <= 20 }" /></div>
                <div class="quota-line quota-note">
                  <span v-if="q.reset_at_ms">{{ q.reset_label }}</span>
                  <span v-if="q.observed_at_ms">{{ new Date(q.observed_at_ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) }} 采集</span>
                </div>
                <div v-if="q.guidance" class="quota-guidance" :class="{ stale: q.stale }">{{ q.guidance }}</div>
              </div>
            </section>
            <section v-if="platform !== 'codex'" aria-label="Antigravity 额度" class="quota-block">
              <div class="quota-line quota-heading">
                <h2>Antigravity <span class="quota-source">{{ activeQuotaPair.length ? '官方读数' : '暂无读数' }}</span></h2>
                <div class="flex items-center gap-1">
                  <div class="relative grid grid-cols-2 rounded-full agy-seg p-[3px] text-xs lg-slider-track">
                    <span
                      class="lg-slider-thumb"
                      :style="{
                        width: 'calc((100% - 6px) / 2)',
                        transform: `translateX(${quotaWindow === 'weekly' ? '0%' : '100%'})`,
                      }"
                    />
                    <button
                      :aria-pressed="quotaWindow === 'weekly'"
                      @click="quotaWindow = 'weekly'"
                      :class="['relative z-10 px-2 py-1 rounded-full transition-colors whitespace-nowrap', quotaWindow === 'weekly' ? 'lg-seg-active' : 'text-sub hover:text-main']"
                    >
                      本周
                    </button>
                    <button
                      :aria-pressed="quotaWindow === '5h'"
                      @click="quotaWindow = '5h'"
                      :class="['relative z-10 px-2 py-1 rounded-full transition-colors whitespace-nowrap', quotaWindow === '5h' ? 'lg-seg-active' : 'text-sub hover:text-main']"
                    >
                      5小时
                    </button>
                  </div>

                </div>
              </div>
              <small v-if="!activeQuotaPair.length">该窗口暂无有效读数</small>
              <div class="quota-pair">
                <div v-for="q in activeQuotaPair" :key="q.pool" class="quota-meter">
                  <span class="quota-line">
                    <span>{{ q.label }}{{q.stale?" · 陈旧":""}}</span>
                    <strong>{{ Number(q.remaining_pct.toFixed(1)) }}%</strong>
                  </span>
                  <span class="quota-track agy-track"><span :style="{width: q.remaining_pct + '%'}" :class="{low: q.remaining_pct <= 25}" /></span>
                  <span class="quota-line quota-note">
                    <span>{{ q.reset_label }}</span>
                    <span v-if="q.estimated_hours_left" class="text-jade">约撑 {{ q.estimated_hours_left >= 24 ? Math.round(q.estimated_hours_left / 24) + '天' : Math.round(q.estimated_hours_left) + 'h' }}</span>
                  </span>
                </div>
              </div>
            </section>
            <div v-if="platform !== 'codex' && data.quotas.pi_gemini" class="quota-block quota-meter">
              <span class="quota-line">
                <span class="font-semibold">{{ data.quotas.pi_gemini.label }} <span class="quota-tag">{{ data.quotas.pi_gemini.window_label || '月度池' }} · 独立于 AGY</span></span>
                <strong>{{ Number(data.quotas.pi_gemini.remaining_pct.toFixed(1)) }}%</strong>
              </span>
              <span class="quota-track agy-track"><span :style="{width: data.quotas.pi_gemini.remaining_pct + '%'}" :class="{low: data.quotas.pi_gemini.remaining_pct <= 25}" /></span>
              <span class="quota-line quota-note">
                <span>{{ data.quotas.pi_gemini.reset_label }}</span>
                <span>{{ data.quotas.pi_gemini.stale ? '读数陈旧' : '限额通知' }}</span>
              </span>
            </div>
            <section v-if="platform !== 'codex' && data.free_pools?.length" class="quota-block quota-perks">
              <div class="quota-line">
                <h2>独立权益 <span class="quota-tag">不扣 AGY</span></h2>
                <button class="text-xs text-sub h-8" @click="showPerksModal = true; fetchPerks()">羊毛雷达 ›</button>
              </div>
              <button v-for="fp in data.free_pools" :key="fp.id" class="quota-perk" @click="showPerksModal = true; fetchPerks()">
                <span class="quota-dot" :style="{ background: fp.accent }" />
                <span>{{ fp.label }}</span>
                <span class="font-semibold text-right">{{ fp.status_text }}</span>
                <span class="quota-note quota-detail">{{ fp.reset_label }}</span>
                <span class="quota-note text-right">{{ fp.source === 'live_api' ? '实时' : '已接入' }}</span>
              </button>
            </section>
          </div>

          <!-- 1A-PI. Pi 平台专属：Google AI Ultra 独立月度额度卡片 -->
          <section v-if="platform === 'pi' && data.quotas.pi_gemini" class="agy-card p-3.5 sm:p-4">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div class="flex items-center gap-2">
                <span class="w-1.5 h-1.5 rounded-full bg-[#8b5cf6] shrink-0" />
                <span class="text-sm font-semibold tracking-tight text-main">Pi · Google AI Ultra 月度池</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-medium agy-seg text-sub">
                  {{ data.quotas.pi_gemini.stale ? '读数陈旧' : '限额通知' }}
                </span>
              </div>

            </div>
            <div class="agy-subcard p-3">
              <div class="flex items-center justify-between mb-2">
                <span class="text-xs font-medium text-main">第三方共享月度额度（不扣 AGY）</span>
                <span class="text-sm font-semibold tabular-nums text-main">
                  {{ data.quotas.pi_gemini.remaining_pct.toFixed(1).replace(/\.0$/, '') }}%
                </span>
              </div>
              <div class="h-1.5 w-full rounded-full agy-track overflow-hidden mb-2">
                <div
                  class="h-full rounded-full transition-all duration-500"
                  :style="{
                    width: `${Math.max(2, data.quotas.pi_gemini.remaining_pct)}%`,
                    backgroundColor: data.quotas.pi_gemini.remaining_pct > 25 ? '#8b5cf6' : '#e5484d',
                  }"
                />
              </div>
              <div class="flex items-center justify-between gap-2 text-[10px] sm:text-[11px] text-muted">
                <span class="truncate">{{ data.quotas.pi_gemini.reset_label }}</span>
                <span class="shrink-0 tabular-nums">独立额度</span>
              </div>
            </div>
          </section>

          <!-- 1B-DS. DeepSeek 官方 API 余额卡片（余额独立于 Token 统计） -->
          <section v-if="platform === 'deepseek' || (platform === 'all' && data.deepseek_balance?.observed_at_ms)" class="agy-card p-3.5 sm:p-4">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div class="flex items-center gap-2 min-w-0">
                <span class="w-1.5 h-1.5 rounded-full bg-[#38bdf8] shrink-0" />
                <span class="text-sm font-semibold tracking-tight text-main">DeepSeek 官方余额</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] agy-seg text-sub shrink-0">
                  {{ data.deepseek_balance?.configured ? '30m 自动同步' : '待配置 Key' }}
                </span>
              </div>
              <button
                v-if="data.is_admin && data.deepseek_balance?.configured"
                @click="syncDeepSeekNow"
                :disabled="dsSyncing"
                class="h-[26px] px-3 rounded-full text-[11px] agy-btn-primary disabled:opacity-50 shrink-0"
              >
                {{ dsSyncing ? '同步中...' : '立即同步' }}
              </button>
            </div>
            <div v-if="data.deepseek_balance?.observed_at_ms" class="grid grid-cols-3 gap-2">
              <div class="agy-subcard p-2.5 sm:p-3">
                <div class="text-[11px] text-sub mb-1">总余额</div>
                <div class="text-base sm:text-lg font-bold tracking-tight tabular-nums text-main">
                  {{ data.deepseek_balance.currency === 'CNY' ? '¥' : '$' }}{{ data.deepseek_balance.total_balance.toFixed(2) }}
                </div>
              </div>
              <div class="agy-subcard p-2.5 sm:p-3">
                <div class="text-[11px] text-sub mb-1">充值余额</div>
                <div class="text-sm sm:text-base font-semibold tabular-nums text-main">
                  {{ data.deepseek_balance.currency === 'CNY' ? '¥' : '$' }}{{ data.deepseek_balance.topped_up_balance.toFixed(2) }}
                </div>
              </div>
              <div class="agy-subcard p-2.5 sm:p-3">
                <div class="text-[11px] text-sub mb-1">赠送余额</div>
                <div class="text-sm sm:text-base font-semibold tabular-nums text-main">
                  {{ data.deepseek_balance.currency === 'CNY' ? '¥' : '$' }}{{ data.deepseek_balance.granted_balance.toFixed(2) }}
                </div>
              </div>
            </div>
            <div v-else class="agy-subcard p-3 text-xs text-sub">
              配置后可同步官方余额。余额变化单独记录，不折算为 Token。
            </div>
          </section>

          <!-- 1B. 非 Antigravity 平台操作条（手机端上下舒展，电脑端同行） -->
          <section
            v-if="platform !== 'antigravity' && platform !== 'all'"
            class="agy-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
          >
            <div>
              <div class="flex items-center gap-2 text-sm font-medium text-main">
                <span>
                  {{
                    platform === 'pi'
                      ? 'Pi（Google AI Ultra 本地自动同步）'
                      : platform === 'claude_code'
                        ? 'Claude Code（本地自动同步）'
                        : platform === 'claude'
                          ? 'Claude（网页 / 导出导入）'
                          : platform === 'codex'
                            ? 'OpenAI Codex（本地自动同步）'
                            : platform === 'chatgpt'
                              ? 'ChatGPT（网页 / 导出导入）'
                              : platform === 'deepseek'
                                ? 'DeepSeek（Harness / API / 网页）'
                                : platform === 'gemini'
                                  ? 'Gemini（网页 / App）'
                                  : platform === 'ai_studio'
                                    ? 'Google AI Studio'
                                    : `${CN_PLATFORMS.find((x) => x.key === platform)?.label || platform}（API / 快捷记账）`
                  }}
                </span>
                <span
                  v-if="currentPlatformProvenance"
                  class="px-2 py-0.5 rounded-full text-[10px] agy-seg text-sub font-normal shrink-0"
                >
                  {{ currentPlatformProvenance.label }}
                </span>
              </div>
              <div class="text-[11px] text-sub mt-0.5">
                {{
                  platform === 'pi'
                    ? '已接入本机 ~/.pi/agent/sessions 后台自动精准采集（独立月度池，不扣 AGY）'
                    : platform === 'claude_code'
                      ? '已接入本机 ~/.claude/projects 后台每 30 秒全自动精准采集'
                      : platform === 'codex'
                        ? '用量取自本机会话，额度取自当前登录账号'
                        : '支持五合一浏览器扩展自动上报、官方导出包一键导入或手动记账'
                }}
              </div>
            </div>
            <div v-if="platform !== 'codex' && platform !== 'claude_code' && platform !== 'pi'" class="flex items-center gap-1.5 shrink-0">
              <button
                @click="openImportModal(platform)"
                class="h-7 px-3 rounded-full agy-seg text-main text-xs hover:opacity-90 active:scale-95 transition"
              >
                一键导入
              </button>
              <button
                @click="openManualModal(platform)"
                class="h-7 px-3 rounded-full agy-btn-primary text-xs"
              >
                + 记一笔
              </button>
            </div>
          </section>

          <details :open="!data.meter" class="min-w-0"><summary v-if="data.meter" class="cursor-pointer text-sm text-sub py-2">平台分布与模型消耗 · 旧口径含缓存及旧估价</summary>
          <!-- 1C. 全部平台视角：默认仅展示有使用记录的平台，其余全部折叠收起 -->
          <section v-if="platform === 'all'" class="agy-card p-3.5 sm:p-4">
            <div class="flex items-center justify-between gap-2 mb-3">
              <div class="flex items-center gap-2 min-w-0">
                <span class="text-sm font-semibold tracking-tight text-main shrink-0">各平台分布</span>
                <button
                  v-if="hiddenUnusedSummaryCount > 0"
                  @click="showUnusedSummaryPlatforms = !showUnusedSummaryPlatforms"
                  class="h-6 px-2.5 rounded-full text-[10px] agy-seg text-sub hover:text-main transition whitespace-nowrap shrink-0"
                >
                  {{ showUnusedSummaryPlatforms ? '收起未用平台 ▴' : `展开 ${hiddenUnusedSummaryCount} 个未用 ▾` }}
                </button>
              </div>
              <button @click="openManualModal('chatgpt')" class="h-[26px] px-3 rounded-full agy-btn-primary text-[11px] shrink-0">
                + 快捷记一笔
              </button>
            </div>
            <div
              v-if="visibleSummaryPlatforms.length === 0"
              class="py-4 text-center text-xs text-muted"
            >
              当前时间范围内暂无平台使用记录
            </div>
            <div
              v-else
              :class="[
                'grid gap-2',
                visibleSummaryPlatforms.length === 1 ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-3',
              ]"
            >
              <div
                v-for="pl in visibleSummaryPlatforms"
                :key="pl.platform"
                @click="platform = pl.platform"
                :class="[
                  'agy-subcard p-2.5 sm:p-3 cursor-pointer transition',
                  !isPlatformUsed(pl) && 'opacity-65 hover:opacity-100',
                ]"
              >
                <div class="flex items-center justify-between text-[11px] mb-1">
                  <span class="flex items-center gap-1.5 font-medium text-main">
                    <span class="w-1.5 h-1.5 rounded-full" :style="{ backgroundColor: pl.color }" />
                    {{ pl.label }}
                  </span>
                  <span class="text-muted tabular-nums">{{ pl.share_pct.toFixed(0) }}%</span>
                </div>
                <div class="text-sm sm:text-[15px] font-semibold tabular-nums text-main">{{ formatTokens(pl.total_tokens, unit) }}</div>
                <div class="flex items-center justify-between text-[11px] text-muted tabular-nums mt-0.5">
                  <span>{{ fmtUsd(pl.cost_usd) }}</span>
                  <span v-if="pl.provenance && pl.provenance !== 'none'" class="text-[9px] opacity-85">
                    {{ pl.provenance_label }}
                  </span>
                </div>
              </div>
            </div>
          </section>

          <!-- 2. 总 Tokens + 花费额度 -->
          <section class="grid grid-cols-2 gap-3">
            <div class="agy-card p-3.5 sm:p-4 flex flex-col justify-between">
              <div class="flex items-center justify-between gap-1 mb-2">
                <span class="text-xs text-sub">总 Tokens</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-medium agy-badge-jade tabular-nums">
                  命中 {{ data.totals.cache_hit_pct.toFixed(1) }}%
                </span>
              </div>
              <div class="text-[22px] sm:text-[26px] font-bold tracking-tight tabular-nums text-main mb-2.5">
                {{ formatTokens(data.totals.total_tokens, unit) }}
              </div>
              <div class="h-1.5 w-full rounded-full agy-track overflow-hidden flex gap-[1.5px]">
                <div class="h-full bg-[#2ea6b8]" :style="{ width: `${tokenBarWidths.input}%` }" />
                <div class="h-full bg-[#10a37f]" :style="{ width: `${tokenBarWidths.cache}%` }" />
                <div class="h-full bg-[#d9912a]" :style="{ width: `${tokenBarWidths.output}%` }" />
              </div>
            </div>

            <div class="agy-card p-3.5 sm:p-4 flex flex-col justify-between">
              <div class="text-xs text-sub mb-2">花费额度</div>
              <div class="text-[22px] sm:text-[26px] font-bold tracking-tight tabular-nums text-main mb-2.5">
                {{ fmtUsd(data.totals.cost_usd) }}
              </div>
              <div class="text-[11px] text-muted tabular-nums">
                共 {{ data.totals.event_count }} 次模型调用
              </div>
            </div>
          </section>

          <!-- 3. 输入 / 缓存 / 输出 三列明细（手机端合一液态玻璃横条，桌面端三格并列） -->
          <section class="agy-card px-3 py-2.5 sm:hidden flex items-center justify-between divide-x divide-black/[0.06] dark:divide-white/[0.08]">
            <div class="flex-1 flex items-center justify-center gap-1.5 text-xs pr-2">
              <span class="w-1.5 h-1.5 rounded-full bg-[#2ea6b8] shrink-0" />
              <span class="text-sub">输入</span>
              <span class="font-semibold tabular-nums text-main">{{ formatTokens(data.totals.input_tokens, unit) }}</span>
            </div>
            <div class="flex-1 flex items-center justify-center gap-1.5 text-xs px-2">
              <span class="w-1.5 h-1.5 rounded-full bg-[#10a37f] shrink-0" />
              <span class="text-sub">缓存</span>
              <span class="font-semibold tabular-nums text-main">{{ formatTokens(data.totals.cache_read_tokens, unit) }}</span>
            </div>
            <div class="flex-1 flex items-center justify-center gap-1.5 text-xs pl-2">
              <span class="w-1.5 h-1.5 rounded-full bg-[#d9912a] shrink-0" />
              <span class="text-sub">输出</span>
              <span class="font-semibold tabular-nums text-main">{{ formatTokens(data.totals.output_tokens, unit) }}</span>
            </div>
          </section>
          <section class="hidden sm:grid grid-cols-3 gap-2.5">
            <div class="agy-card px-3.5 py-2.5 flex items-center justify-between">
              <div class="flex items-center gap-1.5 text-xs text-sub">
                <span class="w-1.5 h-1.5 rounded-full bg-[#2ea6b8]" />
                输入
              </div>
              <div class="text-[15px] font-semibold tabular-nums text-main">
                {{ formatTokens(data.totals.input_tokens, unit) }}
              </div>
            </div>
            <div class="agy-card px-3.5 py-2.5 flex items-center justify-between">
              <div class="flex items-center gap-1.5 text-xs text-sub">
                <span class="w-1.5 h-1.5 rounded-full bg-[#10a37f]" />
                缓存
              </div>
              <div class="text-[15px] font-semibold tabular-nums text-main">
                {{ formatTokens(data.totals.cache_read_tokens, unit) }}
              </div>
            </div>
            <div class="agy-card px-3.5 py-2.5 flex items-center justify-between">
              <div class="flex items-center gap-1.5 text-xs text-sub">
                <span class="w-1.5 h-1.5 rounded-full bg-[#d9912a]" />
                输出
              </div>
              <div class="text-[15px] font-semibold tabular-nums text-main">
                {{ formatTokens(data.totals.output_tokens, unit) }}
              </div>
            </div>
          </section>

          <!-- 4. 模型消耗明细（完整保留按平台自动切换的 15 张二次元立绘背景 + 一键开关） -->
          <section class="agy-card relative overflow-hidden p-3.5 sm:p-4">
            <div v-if="activeMascotBg && !mascotImgError" class="agy-mascot-layer" aria-hidden="true">
              <img
                :src="activeMascotBg.src"
                :alt="activeMascotBg.label"
                :class="activeMascotBg.isGroup ? 'agy-mascot-img-group' : 'agy-mascot-img'"
                loading="lazy"
                @error="mascotImgError = true"
              />
              <div :class="activeMascotBg.isGroup ? 'agy-mascot-scrim-group' : 'agy-mascot-scrim'" />
            </div>

            <div class="relative z-10">
            <div class="flex items-center justify-between gap-2 mb-2.5">
              <div class="flex items-center gap-2">
                <span class="text-sm font-semibold tracking-tight text-main">模型消耗</span>
                <button
                  @click="showMascotBg = !showMascotBg"
                  :title="showMascotBg ? '关闭二创主题背景' : '开启二创主题背景'"
                  :class="[
                    'h-6 px-2 rounded-full text-[10px] transition active:scale-95',
                    showMascotBg ? 'agy-seg text-main font-medium' : 'agy-seg text-muted',
                  ]"
                >
                  🎨 {{ showMascotBg ? (activeMascotBg?.label || '主题') : '关' }}
                </button>
              </div>
              <div class="relative grid grid-cols-2 rounded-full agy-seg p-[3px] text-[10px] sm:text-[11px] shrink-0 lg-slider-track">
                <span
                  class="lg-slider-thumb"
                  :style="{
                    width: 'calc((100% - 6px) / 2)',
                    transform: `translateX(${modelMetric === 'tokens' ? '0%' : '100%'})`,
                  }"
                />
                <button
                  @click="modelMetric = 'tokens'"
                  :class="[
                    'relative z-10 px-2.5 py-0.5 rounded-full transition-colors whitespace-nowrap',
                    modelMetric === 'tokens' ? 'lg-seg-active' : 'text-sub hover:text-main',
                  ]"
                >
                  Tokens
                </button>
                <button
                  @click="modelMetric = 'usd'"
                  :class="[
                    'relative z-10 px-2.5 py-0.5 rounded-full transition-colors whitespace-nowrap',
                    modelMetric === 'usd' ? 'lg-seg-active' : 'text-sub hover:text-main',
                  ]"
                >
                  美金
                </button>
              </div>
            </div>

            <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2.5 text-[11px]">
              <button
                v-for="pf in [
                  { key: 'all', label: '全部' },
                  { key: 'gemini', label: 'Gemini' },
                  { key: 'claude', label: 'Claude' },
                  { key: 'openai', label: 'OpenAI' },
                  { key: 'deepseek', label: 'DeepSeek' },
                ]"
                :key="pf.key"
                @click="providerFilter = pf.key as any"
                :class="[
                  'h-[26px] px-2.5 rounded-full transition whitespace-nowrap shrink-0 active:scale-95',
                  providerFilter === pf.key
                    ? 'lg-pill-active'
                    : 'agy-seg text-sub hover:text-main',
                ]"
              >
                {{ pf.label }}
              </button>
            </div>

            <!-- 总占比分段彩条 -->
            <div class="h-1.5 w-full rounded-full agy-track overflow-hidden flex gap-[2px] mb-3">
              <div
                v-for="m in filteredModels"
                :key="m.model_id"
                class="h-full transition-all duration-500"
                :style="{
                  width: `${Math.max(1, modelMetric === 'tokens' ? m.token_share_pct : m.cost_share_pct)}%`,
                  backgroundColor: m.color,
                }"
              />
            </div>

            <div v-if="filteredModels.length === 0" class="py-8 text-center text-xs text-muted">
              当前筛选下暂无模型调用记录
              <button
                v-if="platform === 'gemini' || platform === 'ai_studio'"
                @click="openManualModal(platform)"
                class="block mx-auto mt-2.5 h-7 px-3.5 rounded-full agy-btn-primary text-xs"
              >
                + 记入第一条记录
              </button>
            </div>

            <div v-else class="flex flex-col gap-2">
              <div v-for="m in filteredModels" :key="m.model_id" class="agy-subcard p-3">
                <div class="flex items-center justify-between gap-2 mb-1.5">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: m.color }" />
                    <span class="text-xs sm:text-[13px] font-medium text-main truncate">{{ m.display_name }}</span>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0 tabular-nums">
                    <span class="text-xs sm:text-[13px] font-semibold text-main">
                      {{ modelMetric === 'tokens' ? formatTokens(m.total_tokens, unit) : fmtUsd(m.cost_usd) }}
                    </span>
                    <span class="text-[11px] text-muted">
                      {{ (modelMetric === 'tokens' ? m.token_share_pct : m.cost_share_pct).toFixed(1) }}%
                    </span>
                  </div>
                </div>

                <div class="h-1 w-full rounded-full agy-track overflow-hidden mb-1.5">
                  <div
                    class="h-full rounded-full"
                    :style="{
                      width: `${Math.max(1.5, modelMetric === 'tokens' ? m.token_share_pct : m.cost_share_pct)}%`,
                      backgroundColor: m.color,
                    }"
                  />
                </div>

                <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] text-sub tabular-nums">
                  <span>{{ modelMetric === 'tokens' ? fmtUsd(m.cost_usd) : formatTokens(m.total_tokens, unit) }}</span>
                  <span>
                    入 {{ formatTokensCompact(m.input_tokens, unit) }} · 缓
                    {{ formatTokensCompact(m.cache_read_tokens, unit) }} · 出
                    {{ formatTokensCompact(m.output_tokens, unit) }}
                  </span>
                </div>
              </div>
            </div>
            </div>
          </section>
          </details>
        </div>

        <!-- 右列 -->
        <div class="lg:col-span-5 flex flex-col gap-3.5">
          <details v-if="!phoneStats||!data.meter" :open="!data.meter||!fromWind" class="min-w-0"><summary class="py-2 cursor-pointer text-xs text-sub">历史热力图 · 旧口径含缓存读取及旧估价</summary>
          <section class="agy-card p-3.5 sm:p-4">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div class="flex items-baseline gap-2 min-w-0">
                <span class="text-sm font-semibold tracking-tight text-main">
                  {{ heatmapView === 'heatmap' ? '活动热力图' : '每日用量' }}
                </span>
                <span v-if="heatmapView === 'heatmap'" class="text-[11px] text-muted">
                  起自 {{ heatmapStartShort }} · 第 {{ data.heatmap.current_week }} 周
                </span>
              </div>
              <div class="flex items-center gap-2">
                <div v-if="heatmapView === 'heatmap'" class="hidden sm:flex items-center gap-1 text-[10px] text-muted">
                  <span>少</span>
                  <span v-for="lv in [0, 1, 2, 3, 4]" :key="lv" :class="['w-2.5 h-2.5 rounded-[3px] border', heatCellClass(lv)]" />
                  <span>多</span>
                </div>
                <div class="relative grid grid-cols-2 rounded-full agy-seg p-[3px] text-[10px] sm:text-[11px] lg-slider-track">
                  <span
                    class="lg-slider-thumb"
                    :style="{
                      width: 'calc((100% - 6px) / 2)',
                      transform: `translateX(${heatmapView === 'heatmap' ? '0%' : '100%'})`,
                    }"
                  />
                  <button
                    @click="heatmapView = 'heatmap'"
                    :class="[
                      'relative z-10 px-2.5 py-0.5 rounded-full transition-colors whitespace-nowrap',
                      heatmapView === 'heatmap' ? 'lg-seg-active' : 'text-sub hover:text-main',
                    ]"
                  >
                    按周热力
                  </button>
                  <button
                    @click="heatmapView = 'daily'"
                    :class="[
                      'relative z-10 px-2.5 py-0.5 rounded-full transition-colors whitespace-nowrap',
                      heatmapView === 'daily' ? 'lg-seg-active' : 'text-sub hover:text-main',
                    ]"
                  >
                    每日用量
                  </button>
                </div>
              </div>
            </div>

            <!-- 视图 A：按周热力图 -->
            <div v-if="heatmapView === 'heatmap'" class="overflow-x-auto pb-1">
              <div class="inline-flex gap-2">
                <div class="flex flex-col gap-1.5 pt-5 text-[10px] text-muted tabular-nums">
                  <span v-for="d in 7" :key="d" class="h-6 flex items-center">D{{ d }}</span>
                </div>

                <div v-for="w in heatmapWeeks" :key="w.weekIndex" class="flex flex-col items-center gap-1.5">
                  <span class="text-[10px] text-muted h-4 tabular-nums">W{{ w.weekIndex }}</span>
                  <button
                    v-for="day in w.days"
                    :key="day.date"
                    @click="openDayDetail(day)"
                    :title="`${day.date} · ${formatTokens(day.total_tokens, unit)} (${fmtUsd(day.cost_usd)})`"
                    :class="[
                      'w-6 h-6 rounded-[6px] border transition-transform hover:scale-110',
                      heatCellClass(day.level),
                      selectedDay?.date === day.date && 'agy-ring-active',
                    ]"
                  />
                </div>
              </div>
            </div>

            <!-- 视图 B：每日用量柱状明细列表 -->
            <div v-else>
              <div v-if="dailyUsageStats.list.length === 0" class="agy-subcard p-4 text-center text-xs text-muted">
                暂无每日用量记录
              </div>
              <div v-else class="flex flex-col gap-1.5 max-h-[320px] overflow-y-auto pr-0.5">
                <button
                  v-for="day in dailyUsageStats.list"
                  :key="day.date"
                  @click="openDayDetail(day)"
                  :class="[
                    'w-full text-left agy-subcard px-2.5 py-2 transition',
                    selectedDay?.date === day.date && 'agy-ring-active',
                  ]"
                >
                  <div class="flex items-center justify-between gap-2 text-xs mb-1 tabular-nums">
                    <div class="flex items-center gap-1.5 min-w-0">
                      <span class="font-medium text-main">{{ day.date.slice(5) }}</span>
                      <span class="text-[10px] text-muted">{{ formatWeekdayShort(day.date) }}</span>
                      <span
                        v-if="day.date === todayYmd"
                        class="px-1.5 py-0.5 rounded-full agy-badge-jade text-[9px] font-semibold"
                      >
                        今日
                      </span>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <span class="font-medium text-main">
                        {{ modelMetric === 'usd' ? fmtUsd(day.cost_usd) : formatTokens(day.total_tokens, unit) }}
                      </span>
                      <span class="text-[10px] text-muted">
                        {{ modelMetric === 'usd' ? formatTokensCompact(day.total_tokens, unit) : fmtUsd(day.cost_usd) }}
                      </span>
                    </div>
                  </div>
                  <div class="h-1.5 w-full rounded-full agy-track overflow-hidden">
                    <div
                      class="h-full rounded-full transition-all duration-300"
                      :style="{
                        width:
                          dailyUsageStats.maxVal > 0 && (modelMetric === 'usd' ? day.cost_usd : day.total_tokens) > 0
                            ? `${Math.max(4, Math.round(((modelMetric === 'usd' ? day.cost_usd : day.total_tokens) / dailyUsageStats.maxVal) * 100))}%`
                            : '0%',
                        background: 'linear-gradient(90deg, #0f8f6d, #34d399)',
                      }"
                    />
                  </div>
                </button>
              </div>
              <div class="mt-2 flex items-center justify-between text-[11px] text-muted">
                <span>点击任意日期查看模型明细</span>
                <button
                  @click="dailyShowEmpty = !dailyShowEmpty"
                  class="agy-link"
                >
                  {{ dailyShowEmpty ? '仅看有记录日期' : '显示近30天全部日期' }}
                </button>
              </div>
            </div>

            <div v-if="selectedDay" class="mt-3 agy-subcard p-3">
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
                <div class="flex items-center gap-1.5">
                  <span class="w-1.5 h-1.5 rounded-full bg-[#10a37f]" />
                  <span class="font-medium text-main tabular-nums">{{ selectedDay.date }}</span>
                  <span class="text-[10px] text-muted">{{ formatWeekdayShort(selectedDay.date) }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <span class="text-main font-medium tabular-nums">
                    {{ formatTokens(selectedDay.total_tokens, unit) }} · {{ fmtUsd(selectedDay.cost_usd) }}
                  </span>
                  <button
                    @click="jumpToDayDashboard(selectedDay.date)"
                    class="agy-link text-[11px]"
                    title="把整个看板切换到这一天"
                  >
                    看当日看板 →
                  </button>
                </div>
              </div>
              <div v-if="selectedDayModels.length" class="flex flex-col gap-1 text-[11px] text-sub">
                <div v-for="m in selectedDayModels" :key="m.model_id" class="flex justify-between tabular-nums">
                  <span>{{ m.display_name || m.model_id }}</span>
                  <span>{{ formatTokens(m.input_tokens + m.cache_read_tokens + m.output_tokens, unit) }} ({{ fmtUsd(Number(m.cost_usd || 0)) }})</span>
                </div>
              </div>
              <div v-else class="text-[11px] text-muted">当日无模型调用记录</div>
            </div>
          </section>

          </details>
          <!-- 6. 家庭组成员分布卡片（仅管理员可查看各成员独立明细，普通成员仅看汇总提示） -->
          <section class="agy-card p-3.5 sm:p-4">
            <div class="flex items-center justify-between mb-3">
              <div class="flex items-center gap-2">
                <span class="text-sm font-semibold tracking-tight text-main">家庭组成员分布 · 旧口径</span>
                <span class="text-[11px] text-muted">{{ data.member_count }} 人</span>
              </div>
              <button v-if="data.is_admin" @click="showFamily = true" class="h-6 px-2.5 rounded-full agy-seg text-[11px] text-sub hover:text-main transition">
                管理成员 / 设备
              </button>
            </div>

            <div v-if="!data.is_admin" class="agy-subcard p-3 text-xs text-sub">
              当前为家庭只读视角，仅展示全组汇总数据；成员个人明细仅管理员可见。
            </div>

            <div v-else class="flex flex-col gap-2">
              <div
                v-for="m in data.members"
                :key="m.id"
                @click="selectedMember = selectedMember === m.id ? 'all' : m.id"
                :class="[
                  'agy-subcard p-3 cursor-pointer transition',
                  selectedMember === m.id && 'agy-ring-active',
                ]"
              >
                <div class="flex items-center justify-between text-xs mb-1.5">
                  <div class="flex items-center gap-1.5 min-w-0">
                    <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: m.color }" />
                    <span class="font-medium text-main truncate">{{ m.name }}</span>
                    <span :class="['px-1.5 py-0.5 rounded-full text-[9px] font-semibold uppercase', tierBadgeClass(m.plan_tier)]">
                      {{ m.plan_tier }}
                    </span>
                    <span
                      class="text-[10px] px-1.5 py-0.5 rounded-full shrink-0"
                      :class="isOnline(m.last_seen_at_ms) ? 'agy-badge-jade' : 'agy-seg text-muted'"
                    >
                      {{ isOnline(m.last_seen_at_ms) ? '在线' : '离线' }}
                    </span>
                  </div>
                  <div class="tabular-nums text-main font-semibold shrink-0">
                    {{ formatTokens(m.total_tokens, unit) }}
                    <span class="text-muted font-normal ml-1">({{ fmtUsd(m.cost_usd) }})</span>
                  </div>
                </div>
                <div class="h-1.5 w-full rounded-full agy-track overflow-hidden flex gap-[1.5px] mb-1.5">
                  <template v-if="getMemberSegments(m).length > 0">
                    <div
                      v-for="seg in getMemberSegments(m)"
                      :key="seg.key"
                      :title="`${seg.label} ${seg.pct.toFixed(1)}%`"
                      class="h-full transition-all duration-500 first:rounded-l-full last:rounded-r-full"
                      :style="{ width: `${Math.max(2, seg.pct)}%`, backgroundColor: seg.color }"
                    />
                  </template>
                  <div
                    v-else
                    class="h-full rounded-full"
                    :style="{ width: `${Math.max(2, m.share_pct)}%`, backgroundColor: m.color }"
                  />
                </div>
                <div class="flex items-center justify-between text-[10px] text-muted tabular-nums">
                  <span>今日 {{ fmtUsd(m.today_cost_usd) }} · 占比 {{ m.share_pct.toFixed(1) }}%</span>
                  <span class="flex items-center gap-1 truncate max-w-[160px]">
                    <span
                      v-if="getMemberTopAi(m).color"
                      class="w-1.5 h-1.5 rounded-full shrink-0"
                      :style="{ backgroundColor: getMemberTopAi(m).color! }"
                    />
                    <span class="truncate">{{ getMemberTopAi(m).label }}</span>
                  </span>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <!-- 极简底部状态条（手机端一眼查看更新时间，点击可快速刷新） -->
      <footer v-show="!phoneStats"
        v-if="data"
        class="mt-5 flex items-center justify-center gap-2 text-[11px] text-muted tabular-nums"
      >
        <span>{{ appLabel }}</span>
        <span class="opacity-40">·</span>
        <button
          @click="fetchDashboard"
          class="hover:text-main transition cursor-pointer"
          title="点击刷新最新数据"
        >
          {{ loading ? '正在同步最新数据...' : `更新于 ${formattedUpdateTime}` }}
        </button>
      </footer>
    </div>

    <!-- 弹窗 1：额度校准 -->
    <Transition name="lg-modal">
      <div v-if="showCalibrate" @click.self="showCalibrate = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-sm p-5">
        <div class="flex items-center justify-between mb-4">
          <h2 class="text-base font-semibold tracking-tight text-main">手动校准记录</h2>
          <button @click="showCalibrate = false" class="h-7 w-7 lg-icon-bare text-xs">✕</button>
        </div>
        <div class="space-y-3 text-xs">
          <div>
            <label class="block text-sub mb-1">额度池</label>
            <div class="grid grid-cols-3 gap-1 rounded-full agy-seg p-1">
              <button
                @click="openCalibrate('gemini')"
                :class="['h-7 rounded-full transition text-[11px]', calPool === 'gemini' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
              >
                AGY Gemini
              </button>
              <button
                @click="openCalibrate('claude')"
                :class="['h-7 rounded-full transition text-[11px]', calPool === 'claude' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
              >
                AGY Claude
              </button>
              <button
                @click="openCalibrate('pi_gemini')"
                :class="['h-7 rounded-full transition text-[11px]', calPool === 'pi_gemini' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
              >
                Pi Gemini
              </button>
            </div>
          </div>
          <div>
            <label class="block text-sub mb-1">仅写入手动记录，首页仍使用官方读数。<br>手动填写剩余百分比 (%)</label>
            <input v-model.number="calRemaining" type="number" min="0" max="100" step="0.1" class="w-full rounded-xl agy-input px-3 py-2 text-sm text-main tabular-nums" />
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-sub mb-1">{{ calPool === 'pi_gemini' ? '月预算折算 ($)' : '周预算折算 ($)' }}</label>
              <input v-model.number="calBudget" type="number" min="10" class="w-full rounded-xl agy-input px-3 py-2 text-sm text-main tabular-nums" />
            </div>
            <div>
              <label class="block text-sub mb-1">距离重置 (小时)</label>
              <input v-model.number="calResetHours" type="number" min="0" class="w-full rounded-xl agy-input px-3 py-2 text-sm text-main tabular-nums" />
            </div>
          </div>
          <button
            @click="submitCalibrate"
            :disabled="calSaving"
            class="w-full py-2.5 rounded-full agy-btn-primary text-sm disabled:opacity-50"
          >
            {{ calSaving ? '保存中...' : '保存校准' }}
          </button>
        </div>
      </div>
    </div>
    </Transition>

    <!-- 弹窗 2：共享组 / API 余额池 / 阈值预警 三合一管理中心 -->
    <Transition name="lg-modal">
      <div v-if="showFamily" @click.self="showFamily = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-[480px] p-5 max-h-[88vh] overflow-y-auto">
        <div class="flex items-start justify-between gap-2 mb-3.5">
          <div>
            <h2 class="text-base font-semibold tracking-tight text-main">共享组与云端同步中心</h2>
            <p class="text-[11px] text-muted mt-0.5">多设备云端同步 · 自动余额托管 · 阈值预警</p>
          </div>
          <button @click="showFamily = false" class="h-7 w-7 lg-icon-bare text-xs shrink-0">✕</button>
        </div>

        <div class="grid grid-cols-3 gap-1 rounded-full agy-seg p-1 mb-4 text-xs">
          <button
            @click="familyTab = 'members'"
            :class="['h-7 rounded-full transition', familyTab === 'members' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
          >
            成员与设备
          </button>
          <button
            @click="familyTab = 'connectors'"
            :class="['h-7 rounded-full transition', familyTab === 'connectors' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
          >
            API 余额池
          </button>
          <button
            @click="openFamilyCenter('alerts')"
            :class="['h-7 rounded-full transition', familyTab === 'alerts' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
          >
            阈值预警
          </button>
        </div>

        <!-- 子标签 1：成员与设备 + 一行接入命令 -->
        <div v-if="familyTab === 'members'">
          <div class="flex gap-2 mb-4">
            <input
              v-model="newMemberName"
              placeholder="输入新成员昵称（如：爸爸 / 室友 / 队友）"
              class="flex-1 rounded-xl agy-input px-3 py-2 text-xs text-main"
              @keyup.enter="addMember"
            />
            <button
              @click="addMember"
              :disabled="familySaving || !newMemberName.trim()"
              class="px-3.5 py-2 rounded-xl agy-btn-primary text-xs disabled:opacity-50"
            >
              新增成员
            </button>
          </div>

          <div v-if="generatedTokenInfo" class="mb-4 rounded-2xl agy-badge-jade p-3 text-xs space-y-2">
            <div class="font-medium text-jade">
              已为「{{ generatedTokenInfo.name }}」生成设备 Token（请立即复制）：
            </div>
            <div class="flex items-center gap-2">
              <code class="flex-1 bg-black/10 dark:bg-black/30 px-2.5 py-1.5 rounded-lg text-[11px] break-all text-main">
                {{ generatedTokenInfo.token }}
              </code>
              <button @click="copyText(generatedTokenInfo.token)" class="px-2.5 py-1.5 rounded-lg agy-btn-primary text-[11px] shrink-0">
                复制
              </button>
            </div>
            <div class="pt-1.5 border-t border-black/10 dark:border-white/10">
              <div class="text-[10px] text-sub mb-1.5">Windows 一行快速写入配置命令（发给对方粘贴到 PowerShell 运行）：</div>
              <button
                @click="copyText(buildOneLineInstallCmd(generatedTokenInfo.token))"
                class="w-full py-1.5 rounded-xl agy-seg text-main font-medium hover:opacity-90 text-[11px]"
              >
                📋 复制一行接入命令
              </button>
            </div>
          </div>

          <div class="space-y-2">
            <div v-for="m in data?.members || []" :key="m.id" class="agy-subcard p-2.5 flex items-center justify-between text-xs">
              <div class="flex items-center gap-2">
                <span class="w-2 h-2 rounded-full" :style="{ backgroundColor: m.color }" />
                <div>
                  <div class="font-medium text-main">{{ m.name }}</div>
                  <div class="text-[10px] text-muted">{{ m.device_count }} 台设备 · {{ m.plan_tier.toUpperCase() }}</div>
                </div>
              </div>
              <div class="flex items-center gap-1.5">
                <button
                  @click="generateExtraToken(m.id, m.name)"
                  class="px-2.5 py-1 rounded-full agy-seg text-main hover:opacity-80 text-[11px]"
                >
                  新绑定码
                </button>
                <button
                  v-if="m.id !== 'owner'"
                  @click="disableMember(m.id)"
                  class="px-2.5 py-1 rounded-full agy-btn-danger text-[11px]"
                >
                  停用
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 子标签 2：通用 API 余额自动托管池（支持按成员归属） -->
        <div v-if="familyTab === 'connectors'" class="space-y-3 text-xs">
          <p class="text-[11px] text-sub leading-relaxed">
            添加任意平台的只读 API Key，余额独立同步，不折算为 Token。
          </p>
          <div class="grid grid-cols-2 gap-2">
            <GlassSelect v-model="connPlatform" :options="apiConnectorPlatformOptions" />
            <GlassSelect v-model="connMemberId" :options="memberSelectOptions" />
          </div>
          <input
            v-model="connLabel"
            placeholder="备注名称（如：Kimi 主力号 / 中转站）"
            class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
          />
          <input
            v-model="connApiKey"
            type="password"
            placeholder="API Key（服务端存储，前端仅显示脱敏星号）"
            class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
          />
          <input
            v-if="connPlatform === 'oneapi' || connPlatform === 'zhipu'"
            v-model="connBaseUrl"
            placeholder="中转站 Base URL（如 https://api.example.com）"
            class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
          />
          <div class="flex gap-2">
            <button
              @click="addConnector"
              :disabled="connSaving || !connApiKey.trim()"
              class="flex-1 py-2 rounded-full agy-btn-primary disabled:opacity-50"
            >
              {{ connSaving ? '验证并添加中...' : '+ 添加并立即同步' }}
            </button>
            <button
              @click="syncConnectorsNow"
              :disabled="connSyncingAll"
              class="px-3.5 py-2 rounded-full agy-seg text-main hover:opacity-80 disabled:opacity-50"
            >
              {{ connSyncingAll ? '同步中...' : '全部刷新' }}
            </button>
          </div>

          <div v-if="(data?.connectors || []).length > 0" class="space-y-2 pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08]">
            <div class="text-[11px] text-muted">已托管连接器 ({{ data?.connectors.length }})</div>
            <div v-for="c in data?.connectors" :key="c.id" class="agy-subcard p-2.5 flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 font-medium text-main truncate">
                  <span class="w-1.5 h-1.5 rounded-full shrink-0" :class="c.last_error ? 'bg-[#e5484d]' : 'bg-[#10a37f]'" />
                  <span class="truncate">{{ c.label }}</span>
                  <span class="text-[10px] text-muted font-normal">({{ c.platform }})</span>
                </div>
                <div class="text-[10px] text-sub mt-0.5 tabular-nums pl-3">
                  {{ c.api_key_masked }} · 余额:
                  <b class="text-main">
                    {{ c.last_balance != null ? `${c.last_currency === 'USD' ? '$' : '¥'}${c.last_balance.toFixed(2)}` : '--' }}
                  </b>
                </div>
                <div v-if="c.last_error" class="text-[10px] text-[#dc3f45] dark:text-[#f87171] truncate pl-3">{{ c.last_error }}</div>
              </div>
              <button @click="removeConnector(c.id)" class="px-2.5 py-1 rounded-full agy-btn-danger text-[10px] shrink-0">
                删除
              </button>
            </div>
          </div>
        </div>

        <!-- 子标签 3：低余额 / 高消耗 Webhook 预警 -->
        <div v-if="familyTab === 'alerts'" class="space-y-3 text-xs">
          <label class="flex items-center justify-between agy-subcard p-2.5 cursor-pointer">
            <span class="font-medium text-main">开启定时阈值预警（6 小时防骚扰冷却）</span>
            <input v-model="alertCfg.enabled" type="checkbox" class="rounded accent-[#18191c] dark:accent-[#f4f4f6]" />
          </label>
          <div>
            <label class="block text-sub mb-1">推送通道</label>
            <GlassSelect v-model="alertCfg.webhook_type" :options="alertChannelOptions" />
          </div>
          <div>
            <label class="block text-sub mb-1">
              {{
                alertCfg.webhook_type === 'pushplus'
                  ? 'PushPlus Token（微信扫码 pushplus.plus 获取）'
                  : alertCfg.webhook_type === 'serverchan'
                    ? 'Server酱 SendKey（sct.ftqq.com 获取）'
                    : alertCfg.webhook_type === 'qmsg'
                      ? 'Qmsg 酱 Key（qmsg.zendee.cn 获取）'
                      : 'Webhook URL'
              }}
            </label>
            <input
              v-model="alertCfg.webhook_url"
              :placeholder="
                alertCfg.webhook_type === 'pushplus'
                  ? '直接粘贴 PushPlus Token'
                  : alertCfg.webhook_type === 'serverchan'
                    ? '直接粘贴 SCTxxxx SendKey'
                    : alertCfg.webhook_type === 'qmsg'
                      ? '直接粘贴 Qmsg Key'
                      : alertCfg.webhook_type === 'wecom'
                        ? 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'
                        : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
              "
              class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
            />
          </div>
          <div v-if="alertCfg.webhook_type === 'telegram' || alertCfg.webhook_type === 'qmsg'">
            <label class="block text-sub mb-1">
              {{ alertCfg.webhook_type === 'qmsg' ? '接收 QQ 号（可选，多个用逗号隔开）' : 'Telegram Chat ID' }}
            </label>
            <input
              v-model="alertCfg.telegram_chat_id"
              :placeholder="alertCfg.webhook_type === 'qmsg' ? '留空发给默认绑定 QQ' : '例如 123456789'"
              class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
            />
          </div>
          <div class="grid grid-cols-3 gap-2">
            <div>
              <label class="block text-sub mb-1">低余额 (¥)</label>
              <input v-model.number="alertCfg.low_balance_cny" type="number" min="0" class="w-full rounded-xl agy-input px-2.5 py-1.5 text-xs text-main tabular-nums" />
            </div>
            <div>
              <label class="block text-sub mb-1">日花费 ($)</label>
              <input v-model.number="alertCfg.daily_cost_usd" type="number" min="0" class="w-full rounded-xl agy-input px-2.5 py-1.5 text-xs text-main tabular-nums" />
            </div>
            <div>
              <label class="block text-sub mb-1">周配额 (%)</label>
              <input v-model.number="alertCfg.quota_low_pct" type="number" min="0" max="100" class="w-full rounded-xl agy-input px-2.5 py-1.5 text-xs text-main tabular-nums" />
            </div>
          </div>
          <div v-if="alertMsg" class="rounded-xl agy-badge-jade px-3 py-2 text-[11px]">{{ alertMsg }}</div>
          <div class="flex gap-2">
            <button @click="saveAlertConfig" :disabled="alertSaving" class="flex-1 py-2 rounded-full agy-btn-primary disabled:opacity-50">
              {{ alertSaving ? '保存中...' : '保存预警设置' }}
            </button>
            <button @click="testAlertWebhook" :disabled="alertTesting" class="px-3.5 py-2 rounded-full agy-seg text-main hover:opacity-80 disabled:opacity-50">
              {{ alertTesting ? '发送中...' : '发测试消息' }}
            </button>
          </div>
        </div>
      </div>
    </div>
    </Transition>

    <!-- 弹窗 3：快捷记录平台用量 -->
    <Transition name="lg-modal">
      <div v-if="showManualModal" @click.self="showManualModal = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-sm p-5">
        <div class="flex items-center justify-between mb-4">
          <h2 class="text-base font-semibold tracking-tight text-main">记录平台用量</h2>
          <button @click="showManualModal = false" class="h-7 w-7 lg-icon-bare text-xs">✕</button>
        </div>
        <div class="space-y-3 text-xs">
          <div>
            <label class="block text-sub mb-1">平台</label>
            <GlassSelect v-model="manualPlatform" :options="manualPlatformOptions" />
          </div>
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-sub">具体模型</label>
              <button
                v-if="data?.is_admin"
                type="button"
                @click="showAddModelFor = showAddModelFor === 'manual' ? null : 'manual'"
                class="text-[11px] agy-link"
              >
                {{ showAddModelFor === 'manual' ? '收起' : '+ 新模型' }}
              </button>
            </div>
            <GlassSelect v-model="manualModelId" :options="manualModelOptions" />
            <div v-if="showAddModelFor === 'manual'" class="mt-2 p-2.5 rounded-2xl agy-subcard space-y-2">
              <input
                v-model="newModelName"
                placeholder="输入厂家新模型名（如 DeepSeek V4.1）"
                class="w-full rounded-xl agy-input px-2.5 py-1.5 text-xs text-main"
              />
              <div class="grid grid-cols-2 gap-1.5">
                <input v-model="newModelInputPrice" type="number" step="0.01" placeholder="输入 $/1M (选填)" class="rounded-xl agy-input px-2 py-1.5 text-[11px] text-main" />
                <input v-model="newModelOutputPrice" type="number" step="0.01" placeholder="输出 $/1M (选填)" class="rounded-xl agy-input px-2 py-1.5 text-[11px] text-main" />
              </div>
              <button
                type="button"
                @click="submitNewCustomModel('manual')"
                :disabled="newModelSaving || !newModelName.trim()"
                class="w-full py-1.5 rounded-full agy-btn-primary text-xs disabled:opacity-50"
              >
                {{ newModelSaving ? '保存中...' : '添加到云端模型库并选中' }}
              </button>
            </div>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <div>
              <label class="block text-sub mb-1">输入 Tokens</label>
              <input v-model.number="manualInputTokens" type="number" min="0" class="w-full rounded-xl agy-input px-2.5 py-2 text-xs text-main tabular-nums" />
            </div>
            <div>
              <label class="block text-sub mb-1">缓存 Tokens</label>
              <input v-model.number="manualCacheTokens" type="number" min="0" class="w-full rounded-xl agy-input px-2.5 py-2 text-xs text-main tabular-nums" />
            </div>
            <div>
              <label class="block text-sub mb-1">输出 Tokens</label>
              <input v-model.number="manualOutputTokens" type="number" min="0" class="w-full rounded-xl agy-input px-2.5 py-2 text-xs text-main tabular-nums" />
            </div>
          </div>
          <div>
            <label class="block text-sub mb-1">自定义花费 ($，留空则按单价自动算)</label>
            <input v-model="manualCostUsd" type="number" min="0" step="0.01" placeholder="留空自动计算" class="w-full rounded-xl agy-input px-3 py-2 text-sm text-main tabular-nums" />
          </div>
          <button
            @click="submitManualUsage"
            :disabled="manualSaving"
            class="w-full py-2.5 rounded-full agy-btn-primary text-sm disabled:opacity-50"
          >
            {{ manualSaving ? '保存中...' : '保存记录' }}
          </button>
        </div>
      </div>
    </div>
    </Transition>

    <!-- 弹窗 4.5：AI 独立额度 & 薅羊毛雷达（三端共享） -->
    <Transition name="lg-modal">
      <div v-if="showPerksModal" @click.self="showPerksModal = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-lg p-5 max-h-[88vh] overflow-y-auto">
        <div class="flex items-start justify-between gap-2 mb-3">
          <div>
            <h2 class="text-base font-semibold tracking-tight text-main">AI 独立额度 & 羊毛雷达</h2>
            <p class="text-[11px] text-muted mt-0.5">
              {{ fromWind ? '查看独立额度、免费用量和会员权益' : '同步至 Wind + Wind Core (大肥鱼/空) + Lumi AI · 专盯独立额度池与免费白嫖' }}
            </p>
          </div>
          <button @click="showPerksModal = false" class="h-7 w-7 lg-icon-bare text-xs shrink-0">✕</button>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div class="flex items-center gap-1 flex-wrap">
            <button
              v-for="f in [
                { k: 'all', l: '全部' },
                { k: 'independent_quota', l: '独立额度' },
                { k: 'free_tier', l: '限时白嫖' },
                { k: 'member_perk', l: '会员权益' },
                { k: 'release_radar', l: '版本雷达' },
              ]"
              :key="f.k"
              @click="perksFilter = f.k as any"
              :class="['h-6 px-2.5 rounded-full text-[11px] transition', perksFilter === f.k ? 'agy-btn-primary' : 'agy-seg text-sub hover:text-main']"
            >
              {{ f.l }}
            </button>
          </div>
          <div class="flex items-center gap-1.5">
            <button
              @click="showAddPerkForm = !showAddPerkForm"
              class="h-6 px-2.5 rounded-full text-[11px] agy-seg text-main hover:opacity-90"
            >
              + 记一条
            </button>
            <button
              @click="scanPerksNow"
              :disabled="perksScanning"
              class="h-6 px-2.5 rounded-full text-[11px] agy-btn-primary disabled:opacity-50"
            >
              {{ perksScanning ? '巡检中...' : '立即巡检' }}
            </button>
          </div>
        </div>

        <div v-if="perksPiOAuth?.connected" class="agy-subcard px-3 py-2 mb-3 text-[11px] flex items-center justify-between gap-2">
          <span class="text-main">Pi · Google AI Ultra OAuth 授权状态</span>
          <span :class="perksPiOAuth.needs_relogin_soon ? 'text-[#ef4444] font-semibold' : 'text-jade font-medium'">
            {{ perksPiOAuth.days_left !== null ? `距 7 天续签约剩 ${perksPiOAuth.days_left} 天` : '已连接' }}
          </span>
        </div>

        <div v-if="showAddPerkForm" class="agy-subcard p-3 mb-3 space-y-2 text-xs">
          <input v-model="newPerkTitle" placeholder="标题，如：XX 开放免费 Claude / Gemini 独立额度" class="w-full rounded-xl agy-input px-3 py-1.5 text-xs text-main" />
          <div class="grid grid-cols-2 gap-2">
            <input v-model="newPerkVendor" placeholder="厂商 / 来源" class="w-full rounded-xl agy-input px-3 py-1.5 text-xs text-main" />
            <select v-model="newPerkCategory" class="w-full rounded-xl agy-input px-2.5 py-1.5 text-xs text-main">
              <option value="independent_quota">独立额度</option>
              <option value="free_tier">限时白嫖</option>
              <option value="member_perk">会员权益</option>
              <option value="release_radar">版本雷达</option>
            </select>
          </div>
          <input v-model="newPerkSummary" placeholder="简介：独立池 / 不扣 AGY / 额度说明" class="w-full rounded-xl agy-input px-3 py-1.5 text-xs text-main" />
          <input v-model="newPerkHowTo" placeholder="接入/领取步骤（选填）" class="w-full rounded-xl agy-input px-3 py-1.5 text-xs text-main" />
          <input v-model="newPerkUrl" placeholder="官方链接 URL（选填）" class="w-full rounded-xl agy-input px-3 py-1.5 text-xs text-main" />
          <button @click="submitNewPerk" :disabled="newPerkSaving" class="w-full py-2 rounded-full agy-btn-primary text-xs disabled:opacity-50">
            {{ newPerkSaving ? '保存中...' : '保存并同步到全端' }}
          </button>
        </div>

        <div class="space-y-2.5">
          <div v-for="item in filteredPerks" :key="item.id" class="agy-subcard p-3 space-y-1.5">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span v-if="item.status === 'unread'" class="w-1.5 h-1.5 rounded-full bg-[#ef4444] shrink-0" />
                  <span class="text-xs font-semibold text-main">{{ item.title }}</span>
                  <span v-if="item.is_independent" class="px-1.5 py-0.5 rounded-full text-[9.5px] agy-badge-jade">独立额度</span>
                </div>
                <div class="text-[10.5px] text-muted mt-0.5">{{ item.vendor }}</div>
              </div>
              <span class="px-2 py-0.5 rounded-full text-[10px] agy-seg text-sub shrink-0">
                {{ item.status === 'unread' ? '新发现' : item.status === 'active' ? '使用中' : '已领' }}
              </span>
            </div>
            <p class="text-[11.5px] text-sub leading-relaxed">{{ item.summary }}</p>
            <p v-if="item.how_to_use" class="text-[11px] text-muted leading-relaxed">接入：{{ item.how_to_use }}</p>
            <div class="flex items-center justify-between gap-2 pt-1">
              <div class="flex items-center gap-1 flex-wrap">
                <span v-for="t in item.tags" :key="t" class="px-1.5 py-0.5 rounded-full text-[9.5px] agy-seg text-muted">{{ t }}</span>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <a v-if="item.url" :href="item.url" target="_blank" rel="noopener noreferrer" class="h-6 px-2 rounded-full agy-seg text-[10.5px] text-main inline-flex items-center">查看</a>
                <button v-if="item.status !== 'claimed' && item.status !== 'active'" @click="setPerkStatus(item.id, 'active')" class="h-6 px-2 rounded-full agy-btn-primary text-[10.5px]">标记已用</button>
                <button @click="setPerkStatus(item.id, 'dismissed')" class="h-6 px-2 rounded-full agy-seg text-[10.5px] text-muted hover:text-main">忽略</button>
              </div>
            </div>
          </div>
          <p v-if="filteredPerks.length === 0" class="py-6 text-center text-xs text-muted">当前分类暂无情报，点「立即巡检」扫描最新活动</p>
        </div>
      </div>
    </div>
    </Transition>

    <!-- 弹窗 5：一键导入（文件导入 + API Key 自动同步二合一） -->
    <Transition name="lg-modal">
      <div v-if="showImportModal" @click.self="showImportModal = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-md p-5 max-h-[88vh] overflow-y-auto">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-base font-semibold tracking-tight text-main">一键导入 / API 接入</h2>
          <button @click="showImportModal = false" class="h-7 w-7 lg-icon-bare text-xs">✕</button>
        </div>

        <div class="grid grid-cols-2 gap-1 rounded-full agy-seg p-1 mb-3.5 text-xs">
          <button
            @click="importModalTab = 'file'"
            :class="['h-7 rounded-full transition', importModalTab === 'file' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
          >
            📁 文件导入
          </button>
          <button
            @click="importModalTab = 'api'"
            :class="['h-7 rounded-full transition', importModalTab === 'api' ? 'agy-btn-primary' : 'text-sub hover:text-main']"
          >
            🔑 API Key 自动同步
          </button>
        </div>

        <!-- Tab 1：文件导入 -->
        <div v-if="importModalTab === 'file'" class="space-y-3 text-xs">
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-sub mb-1">归属平台</label>
              <GlassSelect v-model="importPlatform" :options="importPlatformOptions" />
            </div>
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-sub">默认归属模型</label>
                <button
                  v-if="data?.is_admin"
                  type="button"
                  @click="showAddModelFor = showAddModelFor === 'import' ? null : 'import'"
                  class="text-[11px] agy-link"
                >
                  {{ showAddModelFor === 'import' ? '收起' : '+ 新模型' }}
                </button>
              </div>
              <GlassSelect v-model="importModelId" :options="importModelOptions" />
            </div>
          </div>

          <div v-if="showAddModelFor === 'import'" class="p-2.5 rounded-2xl agy-subcard space-y-2">
            <div class="text-[11px] text-sub">为当前平台添加厂家新模型（实时同步到云端，全设备生效）：</div>
            <input
              v-model="newModelName"
              placeholder="输入新模型名称（如 DeepSeek V4.1 / Doubao 2.0）"
              class="w-full rounded-xl agy-input px-2.5 py-1.5 text-xs text-main"
            />
            <div class="grid grid-cols-2 gap-1.5">
              <input v-model="newModelInputPrice" type="number" step="0.01" placeholder="输入单价 $/1M (选填)" class="rounded-xl agy-input px-2 py-1.5 text-[11px] text-main" />
              <input v-model="newModelOutputPrice" type="number" step="0.01" placeholder="输出单价 $/1M (选填)" class="rounded-xl agy-input px-2 py-1.5 text-[11px] text-main" />
            </div>
            <button
              type="button"
              @click="submitNewCustomModel('import')"
              :disabled="newModelSaving || !newModelName.trim()"
              class="w-full py-1.5 rounded-full agy-btn-primary text-xs disabled:opacity-50"
            >
              {{ newModelSaving ? '同步中...' : '添加到云端模型库并选中' }}
            </button>
          </div>

          <label
            @dragover.prevent="isDraggingImport = true"
            @dragleave.prevent="isDraggingImport = false"
            @drop.prevent="handleImportDrop"
            :class="[
              'block rounded-2xl border border-dashed agy-input p-4 text-center cursor-pointer transition',
              isDraggingImport && 'agy-ring-active',
            ]"
          >
            <input type="file" class="hidden" @change="handleImportFile" />
            <div class="text-sm font-medium text-main mb-1">
              {{ importFileName || '拖放或点击选择任意导出包（.zip / .json / .html / .csv）' }}
            </div>
            <div v-if="importDetectedNote" class="inline-block mb-1 px-2.5 py-0.5 rounded-full agy-badge-jade text-[10px] font-medium">
              ✨ {{ importDetectedNote }}
            </div>
            <div class="text-[11px] text-muted">
              自动识别 ChatGPT / Claude / Gemini Takeout / CSV！纯本地计算，原文绝不上传
            </div>
          </label>

          <div v-if="importStatusMsg" class="rounded-xl agy-badge-jade px-3 py-2 text-[11px]">
            {{ importStatusMsg }}
          </div>

          <button
            @click="submitBatchImport"
            :disabled="importLoading || importParsedEvents.length === 0"
            class="w-full py-2.5 rounded-full agy-btn-primary text-sm disabled:opacity-40"
          >
            {{ importLoading ? '导入中...' : `确认导入 (${importParsedEvents.length} 条)` }}
          </button>

          <p class="text-[11px] text-muted leading-relaxed">
            {{ currentImportGuide.guide }}
          </p>
        </div>

        <!-- Tab 2：API Key 直接粘贴同步 -->
        <div v-else class="space-y-3 text-xs">
          <p class="text-[11px] text-sub leading-relaxed">
            粘贴只读 API Key 后，余额独立同步，不折算为 Token（支持 DeepSeek、Kimi、智谱、OpenRouter 及任意 One-API 中转站）。
          </p>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="block text-sub mb-1">API 平台</label>
              <GlassSelect v-model="connPlatform" :options="apiConnectorPlatformOptions" />
            </div>
            <div>
              <label class="block text-sub mb-1">归属成员</label>
              <GlassSelect v-model="connMemberId" :options="memberSelectOptions" />
            </div>
          </div>
          <input
            v-model="connLabel"
            placeholder="备注名称（如：Kimi 主力号 / 中转站）"
            class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
          />
          <input
            v-model="connApiKey"
            type="password"
            placeholder="在此粘贴 API Key（服务端加密存储，前端仅显示脱敏星号）"
            class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
          />
          <input
            v-if="connPlatform === 'oneapi' || connPlatform === 'zhipu'"
            v-model="connBaseUrl"
            placeholder="中转站 Base URL（如 https://api.example.com）"
            class="w-full rounded-xl agy-input px-3 py-2 text-xs text-main"
          />
          <button
            @click="addConnector"
            :disabled="connSaving || !connApiKey.trim()"
            class="w-full py-2.5 rounded-full agy-btn-primary text-sm disabled:opacity-50"
          >
            {{ connSaving ? '验证并同步中...' : '保存 API Key 并立即同步' }}
          </button>
          <p class="text-[11px] text-muted leading-relaxed">
            注：豆包、通义千问、混元等平台官方未开放单 Key 余额查询接口，请使用「📁 文件导入」上传账单 CSV，或通过 One-API 中转站接入。
          </p>
        </div>
      </div>
    </div>
    </Transition>

    <!-- 弹窗 6：套餐档位识别与设置（Free / Pro / Ultra） -->
    <Transition name="lg-modal">
      <div v-if="showTierModal" @click.self="showTierModal = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-sm p-5">
        <div class="flex items-center justify-between mb-3.5">
          <h2 class="text-base font-semibold tracking-tight text-main">套餐档位设置</h2>
          <button @click="showTierModal = false" class="h-7 w-7 lg-icon-bare text-xs">✕</button>
        </div>
        <div class="space-y-3 text-xs">
          <div class="grid grid-cols-4 gap-1.5">
            <button
              v-for="opt in [
                { key: 'auto', label: '跟随家庭组' },
                { key: 'free', label: 'Free' },
                { key: 'pro', label: 'Pro' },
                { key: 'ultra', label: 'Ultra' },
              ]"
              :key="opt.key"
              @click="tierSetting = opt.key as any"
              :class="[
                'py-2 rounded-xl text-xs transition',
                tierSetting === opt.key ? 'agy-btn-primary' : 'agy-subcard text-sub hover:text-main',
              ]"
            >
              {{ opt.label }}
            </button>
          </div>
          <label class="flex items-center gap-2 text-sub cursor-pointer">
            <input v-model="tierSyncBudget" type="checkbox" class="rounded accent-[#18191c] dark:accent-[#f4f4f6]" />
            <span>同步更新本周剩余配额的推荐预算基准</span>
          </label>
          <p class="text-[11px] text-muted">
            当前状态：{{ data?.plan.tier.toUpperCase() }}（{{
              data?.plan.source === 'inherited' ? '继承家庭组管理员档位' : '管理员手动指定'
            }}）
          </p>
          <button
            @click="submitTierSetting"
            :disabled="tierSaving"
            class="w-full py-2.5 rounded-full agy-btn-primary text-sm disabled:opacity-50"
          >
            {{ tierSaving ? '保存中...' : '保存设置' }}
          </button>
        </div>
      </div>
    </div>
    </Transition>

    <!-- 弹窗 7：自定义平台标签排序 & 置顶/折叠管理（模块 E） -->
    <Transition name="lg-modal">
      <div v-if="showTabManager" @click.self="showTabManager = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-md p-5 max-h-[88vh] flex flex-col">
        <div class="flex items-start justify-between mb-3">
          <div>
            <h2 class="text-base font-semibold tracking-tight text-main">自定义平台标签</h2>
            <p class="text-[11px] text-muted mt-0.5">拖动或点 ↑↓ 自由调整顺序，不常用的可一键收进「更多」</p>
          </div>
          <button @click="showTabManager = false" class="h-7 w-7 lg-icon-bare text-xs shrink-0">✕</button>
        </div>

        <div class="flex items-center gap-2 mb-3 text-xs">
          <button
            @click="autoSortTabsByUsage"
            class="flex-1 py-1.5 px-3 rounded-full agy-badge-jade font-medium hover:opacity-90 transition"
          >
            ✨ 按用量智能排序
          </button>
          <button
            @click="resetDefaultTabs"
            class="py-1.5 px-3 rounded-full agy-seg text-sub hover:text-main transition"
          >
            恢复默认
          </button>
        </div>

        <div class="flex-1 overflow-y-auto space-y-1.5 pr-0.5 mb-3.5">
          <div
            v-for="(key, idx) in tabsConfig.order"
            :key="key"
            draggable="true"
            @dragstart="dragFromIdx = idx"
            @dragover.prevent
            @drop="
              if (dragFromIdx !== null && dragFromIdx !== idx) {
                moveTab(dragFromIdx, idx - dragFromIdx);
              }
              dragFromIdx = null;
            "
            class="agy-subcard px-2.5 py-2 flex items-center justify-between gap-2 text-xs cursor-move"
          >
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-muted select-none">⋮⋮</span>
              <span class="w-1.5 h-1.5 rounded-full shrink-0" :style="{ backgroundColor: PLATFORM_META[key].color }" />
              <span class="font-medium text-main truncate">{{ PLATFORM_META[key].label }}</span>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button
                @click="toggleTabPinned(key)"
                :class="[
                  'px-2.5 py-0.5 rounded-full text-[10px] font-medium transition',
                  tabsConfig.pinned.includes(key)
                    ? 'agy-btn-primary'
                    : 'agy-seg text-muted hover:text-main',
                ]"
              >
                {{ tabsConfig.pinned.includes(key) ? '主栏' : '折叠' }}
              </button>
              <button
                @click="moveTab(idx, -1)"
                :disabled="idx === 0"
                class="w-6 h-6 rounded-full agy-seg text-sub hover:text-main disabled:opacity-30 flex items-center justify-center"
              >
                ↑
              </button>
              <button
                @click="moveTab(idx, 1)"
                :disabled="idx === tabsConfig.order.length - 1"
                class="w-6 h-6 rounded-full agy-seg text-sub hover:text-main disabled:opacity-30 flex items-center justify-center"
              >
                ↓
              </button>
            </div>
          </div>
        </div>

        <button
          @click="saveTabsConfig"
          :disabled="tabManagerSaving"
          class="w-full py-2.5 rounded-full agy-btn-primary text-sm disabled:opacity-50"
        >
          {{ tabManagerSaving ? '同步到云端...' : '保存布局' }}
        </button>
      </div>
    </div>
    </Transition>

    <!-- 弹窗 4：密钥配置 -->
    <Transition name="lg-modal">
      <div v-if="showKeyModal" @click.self="showKeyModal = false" class="fixed inset-0 z-50 agy-modal-backdrop flex items-center justify-center p-4">
      <div class="agy-modal w-full max-w-sm p-5">
        <div class="flex items-center justify-between mb-4">
          <h2 class="text-base font-semibold tracking-tight text-main">访问与管理员密钥</h2>
          <button @click="showKeyModal = false" class="h-7 w-7 lg-icon-bare text-xs">✕</button>
        </div>
        <div class="space-y-3 text-xs">
          <div>
            <label class="block text-sub mb-1">管理员密钥（Admin Key）</label>
            <input v-model="inputAdminKey" type="password" placeholder="可选" class="w-full rounded-xl agy-input px-3 py-2 text-sm text-main" />
          </div>
          <div>
            <label class="block text-sub mb-1">家庭只读密钥（Viewer Key）</label>
            <input v-model="inputViewerKey" type="password" placeholder="可选" class="w-full rounded-xl agy-input px-3 py-2 text-sm text-main" />
          </div>
          <button @click="saveKeys" class="w-full py-2.5 rounded-full agy-btn-primary text-sm">
            保存并刷新
          </button>
        </div>
      </div>
    </div>
    </Transition>
  </div>
</template>

<style src="./phoneStats.css"></style>
