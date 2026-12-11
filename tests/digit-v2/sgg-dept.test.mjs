import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const codes = JSON.parse(fs.readFileSync('assets/agency-codes.json', 'utf8'));
const duties = JSON.parse(fs.readFileSync('assets/agency-duties.json', 'utf8'));
const data = JSON.parse(fs.readFileSync('tools/region-data/sgg-dept.json', 'utf8'));
const sim = JSON.parse(fs.readFileSync('assets/agency-similar.json', 'utf8'));

test('시·군·구 부서: 자료의 모든 부서가 번호·업무 정보를 갖고 출처·수집일이 있다', () => {
  let n = 0;
  for (const [region, gus] of Object.entries(data.regions)) {
    for (const [gu, g] of Object.entries(gus)) {
      assert.ok(g.src && g.date, gu + ' 출처·수집일');
      for (const [up, items] of g.org) {
        for (const leaf of [...(up === '-' ? [] : [up]), ...items]) {
          const name = `${region} ${gu} ${leaf}`;
          const c = Object.keys(codes).find((k) => codes[k].n === name && codes[k].k === `${region} · 시·군·구 아래 과`);
          assert.ok(c, name + ' 번호');
          const e = duties[c];
          assert.ok(e && e.st === 'inferred' && e.d.length > 0 && e.note.includes('확인 필요'), name + ' 업무 정보(유추·확인 필요 표시)');
          assert.ok(e.law.some((l) => /자치법규\//.test(l.u)), name + ' 구 행정기구 설치 조례');
          n++;
        }
      }
    }
  }
  assert.ok(n > 1000);
});

test('시·군·구 부서: 확정하지 못한 구는 pending 에 이유와 함께 있다', () => {
  for (const [k, why] of Object.entries(data.pending)) assert.ok(k && typeof why === 'string' && why.length > 5);
});

test('시·군·구 부서: 건축과가 있는 구는 한 묶음으로 묶인다', () => {
  const g = sim.groups.find((x) => x.id === 'SGG_DEPT:건축');
  assert.ok(g && g.n >= 20);
});

test('시·군·구 부서: 등록기를 다시 돌린 결과와 같다(--check)', () => {
  const r = spawnSync('python3', ['tools/build-sgg-dept.py', '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
