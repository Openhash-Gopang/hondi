import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rd = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const idx = JSON.parse(rd('assets/agency-codes.json'));

test('기관 코드 색인: 모든 코드가 0+9자리이고 이름·분류가 있다', () => {
  const codes = Object.keys(idx);
  assert.ok(codes.length > 800);
  for (const c of codes) { assert.match(c, /^0[0-9]{9}$/, c); assert.ok(idx[c].n && idx[c].k, c); }
  assert.ok(idx['0647283400'] && idx['0647102114'], '스캔 시험에 쓴 제주 코드');
  assert.ok(Object.values(idx).filter((r) => r.g).length > 500, '전용 기관 페이지로 이어지는 코드');
});

test('스캔 → 기관 프로필 연결', () => {
  const w = rd('webapp.html');
  assert.match(w, /async function findAgencyByCode/);
  assert.match(w, /const ag = await findAgencyByCode\(serial\); if \(ag\) return ag;/);
  const p = rd('pages/agency-profile.html');
  assert.match(p, /webapp\.html\?pwa=1&agency=/);   // 프로필 = 대화창(2026-12-09)
  assert.match(p, /공식 서비스가 아니/);
  assert.match(w, /\/assets\/agency-codes\.json/);
  assert.ok(fs.existsSync(new URL('../../pages/gov-agency.html', import.meta.url)));
});
