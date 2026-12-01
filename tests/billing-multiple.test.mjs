import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quotaConfig, setPaid, getStatus, addSpend } from '../src/worker/test-quota.js';
const W = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
const mem = () => { const m = new Map(); return { get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async k => { m.delete(k); } }; };

test('GDC 차감 배수는 2.2배(부가세 포함 충전금 → 공급가 기준 원가의 2배) 하나다(서비스 전용 배수·환경 변수·자동 제안 배수 없음)', () => {
  assert.match(W, /const GDC_COST_MULTIPLIER = 2\.2;/);
  assert.doesNotMatch(W, /BILLING_MULTIPLIER_DEFAULT = |env\?\.BILLING_MULTIPLIER/);
  assert.doesNotMatch(W, /bill\.billedKRW \* rule\.price_multiplier/);
  for (const n of ['KLAW_BETA_MULTIPLIER', 'KPLAN_BETA_MULTIPLIER', 'KJIT_KCITY_BETA_MULTIPLIER']) {
    const line = W.split('\n').find(l => l.startsWith('const ' + n + ' ='));
    assert.ok(line.includes('GDC_COST_MULTIPLIER') && !/[:=] *(5|10)\b/.test(line), line);
  }
});
test('입금으로 적용한 플랜은 입금 때 정한 사용량을 잔액에 더하고, 금액 없는 연장은 그대로 둔다', async () => {
  const kv = mem(), cfg = quotaConfig({}), now = Date.parse('2026-12-01T00:00:00+09:00'), until = now + 30 * 86400000;
  await setPaid(kv, 'g', 'p100', until, now, 66776);
  assert.equal((await getStatus(kv, 'g', now, cfg)).included_krw, 66776);
  await setPaid(kv, 'g', 'p100', until + 1000, now);          // 관리자 기간 연장(금액 없음) — 유지
  assert.equal((await getStatus(kv, 'g', now, cfg)).credit_krw, 66776);
  await setPaid(kv, 'g', 'p10', until, now);                  // 관리자가 등급 변경 — 남은 잔액에 기본값을 더한다
  assert.equal((await getStatus(kv, 'g', now, cfg)).credit_krw, 66776 + 5000);
});
