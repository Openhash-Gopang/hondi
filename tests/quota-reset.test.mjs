import test from 'node:test';
import assert from 'node:assert/strict';
import { resetFree, setPaid, getStatus, consumeCredit, quotaConfig } from '../src/worker/test-quota.js';
const kv = () => { const m = new Map(); return { get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); } }; };
test('resetFree(관리자 초기화): 플랜·사용 기록을 지우면 종량제(payg)로 돌아간다 — 무료 이용은 생기지 않는다', async () => {
  const k = kv(), cfg = quotaConfig({}), t0 = Date.parse('2026-12-05T00:00:00Z');
  await setPaid(k, 'g1', 'p50', t0 + 86400000 * 30, t0, 1000); await consumeCredit(k, 'g1', 400, t0 + 1000, cfg);
  assert.equal((await getStatus(k, 'g1', t0 + 2000, cfg)).phase, 'paid');
  await resetFree(k, 'g1', t0 + 3000);
  const st = await getStatus(k, 'g1', t0 + 4000, cfg);
  assert.deepEqual([st.status, st.phase, st.plan], ['active', 'payg', null]);
});
