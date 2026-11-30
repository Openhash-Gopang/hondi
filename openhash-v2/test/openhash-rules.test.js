// 새 구현이 기존 저장소의 OpenHash 상수(논문 표1·중요도 공식)와 같은지 대조
import test from 'node:test'; import assert from 'node:assert/strict';
import { PLSM, IMPORTANCE } from '../../src/core/constants.js';
import { TABLE, scoreE4, LOW_MAX_E4, tierFor, lcat } from '../lib/plsm.js';
test('PLSM 표1이 기존 상수와 같다', () => {
  for (const k of ['L1', 'L2', 'L3', 'L4']) for (const [i, g] of ['low', 'high'].entries())
    assert.deepEqual(TABLE[k][i], ['L1', 'L2', 'L3', 'L4', 'L5'].map(t => PLSM.ASYMMETRIC[k][g][t] ?? (t === 'L5' ? 1000 : 0)), k + g);
});
test('중요도 공식과 저·고 경계', () => {
  assert.equal(LOW_MAX_E4, IMPORTANCE.LIGHTWEIGHT_MAX * 10000);
  for (const amount of [0, 1, 49000, 49999, 50000, 100000, 10 ** 9]) for (const type of Object.keys(IMPORTANCE.F_TYPE)) for (const c of Object.keys(IMPORTANCE.F_CONTRACT)) {
    const paper = IMPORTANCE.W_AMOUNT * Math.min(amount / IMPORTANCE.V_REF, 1) * 100 + IMPORTANCE.W_TYPE * IMPORTANCE.F_TYPE[type] + IMPORTANCE.W_CONTRACT * IMPORTANCE.F_CONTRACT[c];
    assert.ok(Math.abs(scoreE4(amount, type, c) / 10000 - paper) < 1e-9);
  }
});
test('원 공식의 최댓값은 50.5점: 강화 검증 경계 60점에는 닿지 않는다 (문서 결함, 공식은 바꾸지 않음)', () => {
  assert.equal(scoreE4(Number.MAX_SAFE_INTEGER, 'stable', 'escrow'), 505000);
  assert.ok(505000 < IMPORTANCE.STANDARD_MAX * 10000);
});
test('LCAT 과 계층 선택은 LCAT 아래 계층을 고르지 않는다', () => {
  const h = 'KR.JEJU.JEJU-SI.HANLIM';
  assert.deepEqual([h, 'KR.JEJU.JEJU-SI.AEWOL', 'KR.JEJU.SGP.DAEJEONG', 'KR.SEOUL.JONGNO.SAJIK', 'JP.A.B.C'].map(x => lcat(h, x)), ['L1', 'L2', 'L3', 'L4', 'L5']);
  for (const k of Object.keys(TABLE)) for (const score of [0, 505000]) for (let r = 0; r < 1000; r++) assert.ok(tierFor(r, k, score) >= k);
});
