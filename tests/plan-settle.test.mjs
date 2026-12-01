// 정산: 플랜 잔액부터 쓰고, 모자라면 남은 부분만 GDC 에서 바로 차감한다(worker.js 의 함수를 그대로 실행)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quotaConfig, setPaid, getStatus, consumeCredit } from '../src/worker/test-quota.js';

const W = readFileSync(new URL('../worker.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const cut = (a, b) => { const i = W.indexOf(a), j = W.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return W.slice(i, j); };
const SRC = cut('function _planUnits', 'async function _gdcFreeQuotaGate') +
  cut('async function _chargeGdcForAiUsage', '// _recordAiUsage의 onAfterRecord') + cut('async function _settleAiUsage', '\n// ═');

function harness({ owner = false } = {}) {
  const m = new Map(), kv = { get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } };
  const env = { AI_SETUP_SEALS_KV: kv }, charged = [];
  const fetch = async (u, i) => { const b = JSON.parse(i.body); charged.push(b.krw_amount); return new Response(JSON.stringify({ ok: true, charged_gdc: b.krw_amount, balance_after: 999 })); };
  const deps = { _testQuotaConsumeCredit: consumeCredit, _testQuotaConfig: () => quotaConfig({}), _freeTrialMem: new Map(), _ownerUnlimited: async () => owner,
    L1_DEFAULT: 'https://l1.test', _billingMultiplier: () => 2.2, _aiChargeSecret: () => 's', fetch, FREE_QUOTA_KRW_LIMIT: 0, _recordFreeSpend: async () => {}, _recordBillingSignal: async () => {},
    _maybeProposeBillingRule: async () => {}, _checkLowBalanceAndNotify: async () => {}, console: { log() {}, warn() {}, info() {}, error() {} } };
  const fns = new Function(...Object.keys(deps), SRC + '\nreturn { settle: _settleAiUsage, charge: _chargeGdcForAiUsage };')(...Object.values(deps));
  return { env, kv, charged, ...fns };
}
const credit = async (h) => (await getStatus(h.kv, 'g', Date.now(), quotaConfig({}))).credit_krw ?? 0;
const give = (h) => setPaid(h.kv, 'g', 'p100', Date.now() + 86400000, Date.now(), 100);

test('AI 사용: 잔액 안이면 GDC 차감 없음, 걸치면 모자란 비율만, 다 쓴 뒤에는 전액 GDC', async () => {
  const h = harness(); await give(h);
  await h.settle(h.env, 'g', { apiCostKRW: 60, billedKRW: 132 }, {}, null, 'a');
  assert.deepEqual([h.charged, await credit(h)], [[], 40]);
  await h.settle(h.env, 'g', { apiCostKRW: 60, billedKRW: 132 }, {}, null, 'b');   // 40 은 잔액, 20/60 은 GDC
  assert.equal(h.charged.length, 1); assert.ok(Math.abs(h.charged[0] - 44) < 1e-9, String(h.charged[0])); assert.equal(await credit(h), 0);
  await h.settle(h.env, 'g', { apiCostKRW: 10, billedKRW: 22 }, {}, null, 'c');
  assert.equal(h.charged[1], 22);
});

test('정액 요금: GDC 로 낼 때와 같은 기준(요금 ÷ 2.2)으로 잔액에서 빼고, 모자라면 요금 전액을 GDC 에서 차감한다', async () => {
  const h = harness(); await give(h);
  await h.charge(h.env, { guid: 'g', krwAmount: 500 });                 // 500÷2.2 = 227 > 잔액 100 → 전액 GDC, 잔액 유지
  assert.deepEqual([h.charged, await credit(h)], [[500], 100]);
  const r = await h.charge(h.env, { guid: 'g', krwAmount: 154 });       // 154÷2.2 = 70
  assert.deepEqual([r.plan_covered, await credit(h), h.charged.length], [true, 30, 1]);
  await h.charge(h.env, { guid: 'g', krwAmount: 110, costKRW: 50 });     // AI 사용분은 30/50 을 잔액에서
  assert.ok(Math.abs(h.charged[1] - 44) < 1e-9, String(h.charged[1]));
  await h.charge(h.env, { guid: 'g', krwAmount: 9, serviceId: 'admin-correction' });
  assert.equal(h.charged[2], 9);
});

test('관리자 면제 계정은 잔액도 GDC 도 쓰지 않는다', async () => {
  const h = harness({ owner: true }); await give(h);
  await h.settle(h.env, 'g', { apiCostKRW: 60, billedKRW: 132 }, {}, null, 'a');
  await h.charge(h.env, { guid: 'g', krwAmount: 500 });
  assert.deepEqual([h.charged, await credit(h)], [[], 100]);
});
