import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const duties = JSON.parse(fs.readFileSync('assets/agency-duties.json', 'utf8'));
const codes = JSON.parse(fs.readFileSync('assets/agency-codes.json', 'utf8'));
const items = Object.entries(duties).filter(([k]) => k[0] !== '_');

test('업무 항목의 코드는 기관 코드 색인에 있고 필수 필드를 갖는다', () => {
  assert.ok(items.length >= 4);
  for (const [c, d] of items) {
    assert.ok(codes[c], c + ' 색인에 없음');
    assert.ok(['ok', 'partial', 'tbd', 'inferred'].includes(d.st), c + ' 상태');
    assert.match(d.v, /^\d{4}-\d{2}-\d{2}$/, c + ' 확인일');
    assert.ok(Array.isArray(d.d) && d.d.length > 0, c + ' 업무');
    assert.ok(Array.isArray(d.s) && (d.s.length > 0 || d.st === 'inferred'), c + ' 출처 없음(이름으로 추정한 항목만 비울 수 있다)');
    for (const s of d.s) assert.match(s.u, /^https?:\/\//, c + " 출처 URL");
  }
});
test('모든 업무 항목은 버전(ver)을 갖는다', () => {
  for (const [c, d] of items) assert.match(d.ver, /^v\d+\.\d+$/, c + ' ver');
});
test('확인됨(ok) 이외 상태는 사유(note)가 있다', () => {
  for (const [c, d] of items) if (d.st !== 'ok') assert.ok(d.note, c + ' note 필요');
});
test('SP 문서에 DUTIES 절과 공식 서비스 아님 고지가 있고 스크립트와 동기화되어 있다', () => {
  for (const [c] of items) {
    if (duties[c].st === 'inferred' || !/\.md$/.test(codes[c].sp || '')) continue; // md 아닌 SP는 프로필 입력으로만 사용
    const s = fs.readFileSync(codes[c].sp, 'utf8');
    assert.ok(s.includes('<!-- DUTIES:BEGIN -->'), c);
    assert.match(s, /공식 서비스가 아니다/, c);
  }
  execFileSync('node', ['tools/apply-agency-duties.cjs', '--check']);
});
test('프로필은 대화창이다: 스캔 결과가 기관 SP+프로필로 대화 패널을 연다', () => {
  const w = fs.readFileSync('webapp.html', 'utf8');
  assert.match(w, /async function openAgencyChat/);
  assert.match(w, /agency-duties\.json/);
  assert.match(w, /hondi-agency-sp/);
  assert.match(w, /입니다\. 무엇을 도와드릴까요\?/);
  assert.match(w, /_profileAgency/);
  const h = fs.readFileSync('pages/agency-profile.html', 'utf8');
  assert.match(h, /webapp\.html\?pwa=1&agency=/);
});
