import test from 'node:test';
import assert from 'node:assert/strict';
import { depositTime, depositBalance, sameDeposit, depositorNameCandidates } from '../src/worker/deposit-name.js';
const now = Date.parse('2026-11-30T09:00:00+09:00');
const sms = '[Web발신]\n2026/11/21 21:34\n입금 1,000원\n잔액 384,000원\n도영민\n315***02804011\n기업';

test('은행 알림에서 입금 날짜·시각과 잔액을 읽는다', () => {
  assert.equal(depositTime(sms, '', now), '2026-11-21 21:34');
  assert.equal(depositTime('입금 5,000원 11/30 08:05 도영민', '', now), '2026-11-30 08:05');
  assert.equal(depositTime('12월 31일 23:50 입금', '', Date.parse('2027-01-01T00:10:00+09:00')), '2026-12-31 23:50');
  assert.equal(depositTime('시각 없는 입금 5,000원', '', now), '');
  assert.equal(depositTime('', '2026-11-30T08:05:12+09:00', now), '2026-11-30 08:05');
  assert.equal(depositBalance(sms), 384000);
  assert.equal(depositBalance('입금 5,000원'), null);
});
test('같은 입금의 다른 알림만 중복으로 본다', () => {
  const a = { key: 'sms-1', names: depositorNameCandidates(sms), balance: 384000 };
  assert.equal(sameDeposit(a, { key: 'push-9', names: ['도영민'], balance: null }), true);
  assert.equal(sameDeposit(a, { key: 'push-9', names: ['도영민'], balance: 384000 }), true);
  assert.equal(sameDeposit(a, { key: 'sms-2', names: ['도영민'], balance: 385000 }), false, '같은 분의 두 번째 실제 입금');
  assert.equal(sameDeposit(a, { key: 'sms-3', names: ['홍길동'], balance: null }), false);
  assert.equal(sameDeposit(a, { ...a }), false, '같은 알림 키는 기존 멱등 처리');
});
