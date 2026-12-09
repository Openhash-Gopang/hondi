import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const ctx = { self: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../pdv-med.js', import.meta.url), 'utf8'), ctx);
const M = ctx.self.PdvMed;

const D = 86400000, NOW = Date.parse('2026-12-10T12:00:00+09:00');
const vit = (metric, value, daysAgo) => M.normalize({ mtype: 'vital', metric, value, at: NOW - daysAgo * D }, NOW).rec;

test('normalize: 종류·시각·값이 없으면 받지 않는다', () => {
  assert.equal(M.normalize({ mtype: 'x', at: NOW }, NOW).error, 'BAD_TYPE');
  assert.equal(M.normalize({ mtype: 'vital', metric: '체온', value: 37 }, NOW).error, 'NO_TIME');
  assert.equal(M.normalize({ mtype: 'vital', metric: '체온', at: NOW }, NOW).error, 'NO_VALUE');
  assert.equal(M.normalize({ mtype: 'vital', value: 3, at: NOW }, NOW).error, 'NO_METRIC');
  assert.equal(M.normalize({ mtype: 'vital', metric: '체온', value: 37, at: NOW + 3 * D }, NOW).error, 'FUTURE');
  assert.equal(M.normalize({ mtype: 'rx', at: NOW }, NOW).error, 'NO_DRUG');
  assert.equal(M.normalize({ mtype: 'rx', drug: 'A', at: NOW, end: NOW - D }, NOW).error, 'END_BEFORE_START');
});

test('normalize: 단위는 아는 항목이면 채우고, 출처 기본은 본인', () => {
  const r = M.normalize({ mtype: 'vital', metric: '체온', value: '37.2', at: NOW }, NOW).rec;
  assert.equal(r.value, 37.2); assert.equal(r.unit, '℃'); assert.equal(r.src, 'self');
  const t = M.normalize({ mtype: 'test', metric: 'CRP', text: '음성', at: NOW }, NOW).rec;
  assert.equal(t.text, '음성'); assert.equal(t.value, null);
});

test('rxEffect: 시작 직전과 종료 직후 값을 짝짓고 변화량을 계산한다', () => {
  const all = [vit('수축기 혈압', 150, 12), vit('수축기 혈압', 148, 11), vit('수축기 혈압', 130, 2), vit('체온', 38.5, 11)];
  const rx = M.normalize({ mtype: 'rx', drug: '암로디핀', dose: '5 mg', freq: '하루 1회', at: NOW - 10 * D, end: NOW - 3 * D }, NOW).rec;
  const rows = M.rxEffect(rx, all);
  const bp = rows.find(r => r.metric === '수축기 혈압');
  assert.equal(bp.before.value, 148); assert.equal(bp.after.value, 130); assert.equal(bp.delta, -18);
  const tp = rows.find(r => r.metric === '체온');
  assert.equal(tp.before.value, 38.5); assert.equal(tp.after, null); assert.equal(tp.delta, null);   // 이후 값이 없으면 추정하지 않는다
});

test('rxEffect: 기간 밖의 값은 쓰지 않고, 복용 중이면 가장 최근 값을 본다', () => {
  const all = [vit('혈당', 200, 30), vit('혈당', 160, 1)];
  const rx = M.normalize({ mtype: 'rx', drug: '메트포르민', at: NOW - 5 * D }, NOW).rec;
  const row = M.rxEffect(rx, all)[0];
  assert.equal(row.before, null); assert.equal(row.after.value, 160);
  assert.equal(M.rxDays(rx, NOW), 5);
});

test('search: 모든 낱말이 들어 있어야 한다', () => {
  const l = [M.normalize({ mtype: 'rx', drug: '아목시실린', org: '제주대병원', at: NOW }, NOW).rec, vit('체온', 36.5, 1)];
  assert.equal(M.search(l, '아목 제주').length, 1);
  assert.equal(M.search(l, '아목 서울').length, 0);
  assert.equal(M.search(l, '').length, 2);
});

test('exportBundle: 환자가 고른 종류와 기간만 담고, 투약에는 전후 변화를 넣는다', () => {
  const rx = M.normalize({ mtype: 'rx', drug: '약', at: NOW - 6 * D, end: NOW - 2 * D }, NOW).rec;
  const dx = M.normalize({ mtype: 'dx', title: '고혈압', at: NOW - 20 * D }, NOW).rec;
  const all = [rx, dx, vit('맥박', 90, 7), vit('맥박', 72, 1)];
  assert.equal(M.exportBundle(all, { types: [] }, NOW).error, 'NO_SCOPE');
  const b = M.exportBundle(all, { types: ['rx'] }, NOW);
  assert.equal(b.count, 1); assert.equal(b.items[0].effect[0].delta, -18);
  const b2 = M.exportBundle(all, { types: ['dx', 'vital'], from: NOW - 10 * D }, NOW);
  assert.deepEqual(b2.items.map(i => i.mtype).sort(), ['vital', 'vital']);   // 20일 전 진단은 기간 밖
});

test('importFromHospital: 기관 이름이 없으면 받지 않고, 출처는 병원으로 고정', () => {
  assert.equal(M.importFromHospital([], '', NOW).error, 'NO_ORG');
  const r = M.importFromHospital([{ mtype: 'test', metric: 'HbA1c', value: 6.8, unit: '%', at: NOW - D, src: 'self' }, { mtype: 'test', at: NOW }], '제주대병원', NOW);
  assert.equal(r.accepted.length, 1); assert.equal(r.accepted[0].src, 'hospital'); assert.equal(r.accepted[0].org, '제주대병원');
  assert.equal(r.rejected.length, 1);
});
