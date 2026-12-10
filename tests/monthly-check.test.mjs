import test from 'node:test';
import assert from 'node:assert/strict';
import { diff, compareCollected, stats, reportText, lite } from '../tools/monthly-check.mjs';

const prev = { 1: { n: '가시청', k: 'A', tmp: 0 }, 2: { n: '나구청', k: 'A', tmp: 1 }, 3: { n: '다군청', k: 'A', tmp: 0 }, 4: { n: '라과', k: 'B', tmp: 0 } };
const cur = { 1: { n: '가시 청', k: 'A', tmp: 0 }, 22: { n: '나구청', k: 'A', tmp: 0 }, 5: { n: '마구청', k: 'A', tmp: 1 }, 4: { n: '라과', k: 'B', tmp: 0 } };

test('변경 분류: 추가·삭제·이름 변경·임시→공식', () => {
  const d = diff(prev, cur);
  assert.deepEqual(d.added.map((x) => x.n), ['마구청']);
  assert.deepEqual(d.removed.map((x) => x.n), ['다군청']);
  assert.deepEqual(d.renamed.map((x) => x.to), ['가시 청']);
  assert.deepEqual(d.promoted.map((x) => x.n), ['나구청']);
  assert.equal(d.numberChanged.length, 0);
});

test('출처 대조: 출처가 비어 있으면 삭제가 아니라 수집 실패 의심, 값이 있으면 삭제 후보', () => {
  assert.ok(compareCollected(cur, { A: [] }).missingInSource.every((x) => x.class === '수집 실패 의심'));
  const r = compareCollected(cur, { A: ['가시 청', '신설구청'] });
  assert.deepEqual(r.newInSource.map((x) => x.n), ['신설구청']);
  assert.ok(r.missingInSource.every((x) => x.class.startsWith('삭제 후보')));
});

test('통계·보고서: 증감과 읽기 전용 문구, 입력을 바꾸지 않는다', () => {
  const copy = JSON.stringify(cur);
  assert.deepEqual(stats(cur), { total: 4, official: 3, tmp: 1, byK: { A: { total: 3, tmp: 1 }, B: { total: 1, tmp: 0 } } });
  const t = reportText({ prev, cur, collected: { A: [] } });
  assert.ok(t.includes('임시 → 공식 번호') && t.includes('수집 실패 의심') && t.includes('읽기 전용'));
  assert.equal(JSON.stringify(cur), copy);
  assert.deepEqual(lite({ 9: { n: 'x', k: 'y', tmp: 1, sp: null } }), { 9: { n: 'x', k: 'y', tmp: 1 } });
});
