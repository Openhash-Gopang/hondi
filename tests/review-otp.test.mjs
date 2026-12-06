import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');

test('심사용 OTP: 고정 번호 하나와 시크릿 6자리 코드일 때만 동작한다', () => {
  const m = src.match(/const REVIEW_PHONE_E164 = '([^']+)';\nfunction _reviewOtpCodeFor\(env, e164\) \{[\s\S]*?\n\}/);
  assert.ok(m, '헬퍼 존재');
  const fn = new Function(m[0] + '; return { REVIEW_PHONE_E164, _reviewOtpCodeFor };')();
  const P = fn.REVIEW_PHONE_E164;
  assert.equal(fn._reviewOtpCodeFor({ REVIEW_OTP_CODE: '123456' }, P), '123456');
  assert.equal(fn._reviewOtpCodeFor({ REVIEW_OTP_CODE: '123456' }, '+8201012345678'), null);
  assert.equal(fn._reviewOtpCodeFor({}, P), null);
  assert.equal(fn._reviewOtpCodeFor({ REVIEW_OTP_CODE: '12' }, P), null);
});

test('심사용 OTP: 심사 번호는 SMS 발송 전에 반환하고 코드 값은 저장소에 없다', () => {
  assert.match(src, /if \(reviewCode\) \{\s*return new Response/);
  assert.ok(!/REVIEW_OTP_CODE\s*[:=]\s*['"]\d{6}/.test(src));
});
