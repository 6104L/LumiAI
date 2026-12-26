import type { PoolQuotaView } from '@agy-monitor/shared';

export interface CodexReading {
  pool: 'codex' | 'codex_5h';
  remaining_pct: number;
  reset_at_ms: number;
  observed_at_ms: number;
}

const day = 86_400_000;

export function codexWindow(row: CodexReading | undefined, now: number, offsetMinutes: number): PoolQuotaView | undefined {
  if (!row || row.reset_at_ms <= now || row.observed_at_ms > now + 60_000) return;
  const weekly = row.pool === 'codex';
  const left = row.reset_at_ms - now;
  const duration = weekly ? 7 * day : 5 * 3_600_000;
  const local = new Date(row.reset_at_ms + offsetMinutes * 60_000);
  const date = `${local.getUTCMonth() + 1}月${local.getUTCDate()}日`;
  const time = local.toISOString().slice(11, 16);
  const today = Math.floor((now + offsetMinutes * 60_000) / day);
  const dueToday = Math.floor(local.getTime() / day) === today;
  const stale = now - row.observed_at_ms >= 15 * 60_000;
  const ahead = Math.round(left / duration * 100 - row.remaining_pct);
  const daily = row.remaining_pct * day / left;
  let guidance = '';
  if (stale) guidance = '采集已超过 15 分钟，请刷新';
  else if (row.remaining_pct === 0) guidance = '额度已用完，等待重置';
  else if (weekly && left >= day && left <= duration) {
    const pace = ahead >= 5 ? '消耗偏快' : ahead <= -5 ? '余量充足' : '进度平稳';
    guidance = `${pace} · 每天可用约 ${Number(daily.toFixed(1))} 个百分点`;
  }
  return {
    ...row, label: 'Codex', source: 'auto', window_label: weekly ? '7 天' : '5 小时',
    reset_label: `${dueToday ? '今天' : date} ${time} 重置`,
    guidance, stale, weekly_budget_usd: 0, spent_since_snapshot_usd: 0,
  };
}
