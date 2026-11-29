/**
 * tests/charge-plans.test.mjs — 입금액 → 지급 GDC 단위 시험(네트워크 없음).
 * 실행: node --test tests/charge-plans.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldTestPlanGdc, computeChargeGdc } from '../src/worker/charge-plans.js';

const during = Date.parse('2026-11-02T12:00:00+09:00');

test('정액 할인 없음: 100,000원도 100,000 GDC(2026-11-30 할인 삭제)', () => {
  for (const k of [10000, 100000, '100000']) assert.equal(fieldTestPlanGdc(k, during), null, String(k));
});

test('computeChargeGdc: 모든 금액이 1원 = 1 GDC', () => {
  const after = Date.parse('2027-02-01T00:00:00+09:00');
  for (const k of [5000, 9999, 10000, 10001, 50000, 99999, 100000, 100001, 250000]) {
    assert.equal(computeChargeGdc(k, during), k, String(k));
    assert.equal(computeChargeGdc(k, after), k, String(k));
  }
  for (const k of [0, -5, NaN, 'abc', null, undefined]) assert.equal(computeChargeGdc(k, during), 0, String(k));
});
