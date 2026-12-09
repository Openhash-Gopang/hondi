import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rd = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const idx = JSON.parse(rd('assets/agency-codes.json'));
const duties = JSON.parse(rd('assets/agency-duties.json'));

test('임시 코드는 전부 099 표식이고, 표식이 있으면 임시다', () => {
  for (const [c, r] of Object.entries(idx)) {
    if (r.tmp) assert.match(c, /^099\d{7}$/, '임시 코드는 099 로 시작: ' + c);
    else assert.ok(!c.startsWith('099'), '099 코드는 임시 표시가 있어야 한다: ' + c);
  }
});

test('임시 코드가 개인 일련번호(첫 자리 1~9)와 겹치지 않는다', () => {
  for (const c of Object.keys(idx)) assert.ok(c.startsWith('0'), c);
});

test('옛 코드(o)로 새 코드를 찾을 수 있고, 옛 코드가 다른 항목의 코드가 아니다', () => {
  const olds = Object.values(idx).filter((r) => r.o).map((r) => r.o);
  assert.equal(new Set(olds).size, olds.length, '옛 코드 중복');
  for (const o of olds) assert.ok(!idx[o], '옛 코드가 그대로 남아 있음: ' + o);
  assert.ok(olds.length >= 80, '제주 옛 임시 코드 옮김');
});

test('업무 정보의 코드는 모두 색인에 있다(옛 코드가 남지 않는다)', () => {
  for (const c of Object.keys(duties)) if (c !== '_meta') assert.ok(idx[c], c);
  const raw = rd('assets/agency-duties.json');
  for (const r of Object.values(idx)) if (r.o) assert.ok(!raw.includes(r.o), '업무 정보에 옛 코드가 남음: ' + r.o);
});

test('webapp 이 옛 코드를 새 코드로 잇고 기관 대화에서 나비로 돌아가는 단추가 있다', () => {
  const w = rd('webapp.html');
  assert.match(w, /function _agencyCanon/);
  assert.match(w, /id = 'agency-back'/);
  assert.match(w, /_agencyBack\(false\)/);
});
