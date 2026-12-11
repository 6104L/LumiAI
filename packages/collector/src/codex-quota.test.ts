import assert from 'node:assert/strict';
import test from 'node:test';
import { codexWindows } from './codex-quota.js';

const week = { windowDurationMins: 10080, usedPercent: 0, resetsAt: 2000 };
const burst = { windowDurationMins: 300, usedPercent: 80, resetsAt: 1500 };
test('weekly-only Codex account has no invented short window', () => {
  const result = codexWindows({ limitId: 'codex', primary: week, secondary: null }, 1000);
  assert.deepEqual(result.map(q => [q.pool, q.remaining_pct, q.reset_at_ms]), [['codex', 100, 2000000]]);
});
test('window duration determines the pool, not the order', () => {
  const result = codexWindows({ limitId: 'codex', primary: burst, secondary: week }, 1000);
  assert.deepEqual(result.map(q => [q.pool, q.remaining_pct]), [['codex_5h', 20], ['codex', 100]]);
});
test('never report expired, unrelated or malformed windows', () => {
  assert.deepEqual(codexWindows({ limitId: 'premium', primary: week }, 1000), []);
  assert.deepEqual(codexWindows({ limitId: 'codex', primary: week }, 2000000), []);
  assert.deepEqual(codexWindows({ limitId: 'codex', primary: { ...week, usedPercent: NaN } }, 1000), []);
});
