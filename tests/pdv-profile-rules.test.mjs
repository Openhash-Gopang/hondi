// 개인 신상 정보 규칙(pdv-draft-bridge.html 안의 PROFILE-RULES 구간) — 2026-12-05
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../pdv-draft-bridge.html', import.meta.url), 'utf8');
const m = html.match(/\/\*PROFILE-RULES-BEGIN\*\/([\s\S]*?)\/\*PROFILE-RULES-END\*\//);
const ctx = {}; vm.createContext(ctx);
vm.runInContext(m[1] + '\nthis.R = PROFILE_RULES; this.F = PROFILE_FIELDS;', ctx);
const R = ctx.R, F = ctx.F;

test('규칙 구간이 있고 항목에 우편번호·생년월일·뒷자리 첫 글자가 들어 있다', () => {
  assert.ok(m, 'PROFILE-RULES 구간');
  for (const k of ['name', 'sido', 'address', 'zip', 'phone', 'email', 'birth', 'gender']) assert.ok(F.includes(k), k);
});

test('생년월일은 6자리 숫자, 월·일이 맞아야 한다', () => {
  assert.equal(R.valid('birth', '900101'), '900101');
  assert.equal(R.valid('birth', '90-01-01'), '900101');
  assert.equal(R.valid('birth', '901301'), '');   // 13월
  assert.equal(R.valid('birth', '900132'), '');   // 32일
  assert.equal(R.valid('birth', '9001011'), '');  // 7자리
  assert.equal(R.valid('birth', '0229'.padStart(6, '0')), '000229');
});

test('뒷자리 첫 글자는 1~8 한 글자, 우편번호는 5자리', () => {
  assert.equal(R.valid('gender', '1'), '1');
  assert.equal(R.valid('gender', '8'), '8');
  assert.equal(R.valid('gender', '9'), '');
  assert.equal(R.valid('gender', '12'), '');
  assert.equal(R.valid('zip', '63000'), '63000');
  assert.equal(R.valid('zip', '6300'), '');
  assert.equal(R.valid('zip', '630000'), '');
});

test('13자리 주민등록번호 꼴은 어느 항목에도 받지 않는다', () => {
  for (const k of ['name', 'address', 'phone', 'email', 'sido']) {
    assert.equal(R.valid(k, '900101-1234567'), '');
    assert.equal(R.valid(k, '9001011234567'), '');
  }
});

test('알 수 없는 항목·문자열이 아닌 값은 거부', () => {
  assert.equal(R.valid('password', 'x'), '');
  assert.equal(R.valid('name', 123), '');
  assert.equal(R.valid('name', '   '), '');
  assert.equal(R.valid('name', ' 홍길동 '), '홍길동');
});

test('주소 맨 앞 낱말이 시도면 거주지 시도로 쓴다', () => {
  assert.equal(R.sidoOf('제주특별자치도 제주시 한림읍 1'), '제주특별자치도');
  assert.equal(R.sidoOf('서울 중구 세종대로 110'), '서울');
  assert.equal(R.sidoOf('부산광역시 해운대구'), '부산광역시');
  assert.equal(R.sidoOf('해외 어딘가'), '');
});

test('키를 지정하지 않은 도우미 조회는 생년월일·뒷자리 첫 글자를 돌려주지 않는다', () => {
  assert.match(html, /PROFILE_PLAIN = \['name', 'sido', 'address', 'zip', 'phone', 'email'\]/);
  assert.match(html, /m\.keys\.length \? m\.keys : PROFILE_PLAIN/);
});

test('건강 정보: 혈액형·신장·체중 항목과 값 검사', () => {
  for (const k of ['blood', 'height', 'weight']) assert.ok(F.includes(k), k);
  assert.equal(R.valid('blood', 'A'), 'A');
  assert.equal(R.valid('blood', 'ab형'), 'AB');
  assert.equal(R.valid('blood', 'Rh+ O'), 'O+');
  assert.equal(R.valid('blood', 'B-'), 'B-');
  assert.equal(R.valid('blood', 'C'), '');
  assert.equal(R.valid('height', '172.5'), '172.5');
  assert.equal(R.valid('height', '172cm'), '172');
  assert.equal(R.valid('height', '20'), '');
  assert.equal(R.valid('weight', '68 kg'), '68');
  assert.equal(R.valid('weight', '500'), '');
  assert.equal(R.valid('weight', '약 60'), '');
});
