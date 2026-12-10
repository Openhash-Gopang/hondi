import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const codes = JSON.parse(fs.readFileSync('assets/agency-codes.json', 'utf8'));
const sim = JSON.parse(fs.readFileSync('assets/agency-similar.json', 'utf8'));

test('유사 기관 인덱스: 묶음 형식이 맞고 구성원이 모두 실제 기관이다', () => {
  assert.ok(sim.groups.length > 0);
  const seen = new Set();
  for (const g of sim.groups) {
    assert.ok(g.n >= 2 && g.n === g.members.length, g.id + ' 구성원 수');
    assert.ok(g.lawAgree >= 0 && g.lawAgree <= 1, g.id + ' lawAgree');
    for (const m of g.members) {
      assert.ok(codes[m], g.id + ' 없는 기관 코드 ' + m);
      assert.ok(!seen.has(g.cls + m), '한 기관은 한 종류 안에서 한 묶음에만 속한다');
      seen.add(g.cls + m);
    }
  }
});

test('유사 기관 인덱스: 생성기를 다시 돌린 결과와 같다(--check)', () => {
  const r = spawnSync('python3', ['tools/build-similar-agencies.py', '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
