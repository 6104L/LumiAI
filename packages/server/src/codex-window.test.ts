import test from 'node:test';
import assert from 'node:assert/strict';
import { codexWindow, type CodexReading } from './codex-window.js';

const now = Date.parse('2026-12-15T11:00:00+08:00');
const week: CodexReading = {
  pool: 'codex', remaining_pct: 48, observed_at_ms: now, reset_at_ms: now + 4 * 86400_000,
};

test('weekly guidance uses actual remaining time and flags stale samples', () => {
  const q = codexWindow(week, now, 480);
  assert.equal(q?.reset_label, '12月19日 11:00 重置');
  assert.match(q?.guidance ?? '', /偏快.*12 个百分点/);
  const stale = codexWindow(week, now + 900_000, 480);
  assert.equal(stale?.stale, true);
  assert.doesNotMatch(stale?.guidance ?? '', /每天/);
  assert.equal(codexWindow(week, week.reset_at_ms, 480), undefined);
});

test('a short window never produces a daily budget and rolls over at local midnight', () => {
  const short: CodexReading = {...week, pool:'codex_5h', reset_at_ms: now + 3600_000};
  assert.equal(codexWindow(short, now, 480)?.reset_label, '今天 12:00 重置');
  assert.equal(codexWindow(short, now, 480)?.guidance, '');
  const midnight = Date.parse('2026-12-16T00:00:00+08:00');
  assert.equal(codexWindow({...short, reset_at_ms: midnight}, midnight - 1, 480)?.reset_label, '12月16日 00:00 重置');
});
