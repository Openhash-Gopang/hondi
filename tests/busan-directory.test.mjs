import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const codes = JSON.parse(readFileSync(new URL('../assets/agency-codes.json', import.meta.url), 'utf8'));

test('부산 기관·부서 코드: 구·군청 16곳은 공식 전화번호 코드, 나머지는 0993 임시 코드', () => {
  const bs = Object.entries(codes).filter(([, v]) => v.n.startsWith('부산광역시') || v.k.startsWith('부산광역시') || /^(대변인|기획관|재정관|교통국)( |$)/.test(v.n));
  const gu = bs.filter(([, v]) => v.k === '부산광역시 · 구·군');
  assert.equal(gu.length, 16);
  for (const [c, v] of gu) { assert.equal(c, v.t.replace(/\D/g, '')); assert.ok(!v.tmp); }
  const tmp = Object.keys(codes).filter((c) => c.startsWith('0993'));
  assert.ok(tmp.length >= 170 && tmp.every((c) => codes[c].tmp === 1 && /^0993\d{6}$/.test(c)));
  assert.equal(codes['0518881100'].n, '대변인');   // 행정전화번호부에서 확인한 번호
  assert.ok(Object.keys(codes).every((c) => /^0\d{9}$/.test(c)));
});
