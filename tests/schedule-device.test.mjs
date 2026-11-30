// 일정 원본은 기기에만 둔다 (2026-11-30)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('일정 화면과 저장소는 서버로 아무것도 보내지 않는다', () => {
  for (const f of ['schedule.html', 'schedule-store.js']) {
    const s = read(f);
    assert.ok(!/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|hondi-proxy|\/schedule\//.test(s.replace(/<script src="https:\/\/cdn[^\n]*\n/g, '')), f);
  }
});

test('백업에서 기록과 일정을 나눈다', () => {
  const g = {};
  new Function('window', read('schedule-store.js'))(g);
  const r = g.NaviSchedule.splitBackup([{ ts: 1 }, { type: 'schedule_item', item: { id: 'a' } }, { type: 'relayed_session' }]);
  assert.deepEqual([r.records.length, r.schedules], [2, [{ id: 'a' }]]);
});

test('공용 PC 세션에서는 저장하지 않는다', async () => {
  const g = { sessionStorage: { getItem: () => 'shared' } };
  new Function('window', read('schedule-store.js'))(g);
  await assert.rejects(g.NaviSchedule.add('g', { title: 't', scheduled_at: '2026-12-01T00:00:00Z' }), /공용 PC/);
  await assert.rejects(g.NaviSchedule.importItems('g', []), /공용 PC/);
  assert.deepEqual([await g.NaviSchedule.list('g'), await g.NaviSchedule.exportBackup('g')], [[], []]);
});

test('PDV 백업과 복원에 일정이 함께 들어간다', () => {
  const s = read('pdv.html');
  assert.ok(s.includes('B.backupSnapshot(ad, dek, records.concat(schedules))'));
  assert.ok(s.includes('importRecords(part.records'));
});

test('클라우드 백업은 계정 id 가 연결된 지갑을 쓴다', () => {
  const s = read('pdv.html');
  assert.ok(/const wallet = await myWallet\(\);\r?\n\s*return new B\.HondiL1Adapter/.test(s));
  assert.ok(s.includes('wallet.setIdentity({ guid: u.ipv6'));
});
