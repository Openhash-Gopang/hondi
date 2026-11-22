import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const h = readFileSync(new URL('../../webapp.html', import.meta.url), 'utf8');

test('대화창(iframe) 안: 말풍선 4종·입력창이 13px(0.8125rem) 기준이고 사용자가 키운 글자 크기만 반영한다', () => {
  const m = /html\.is-embedded \.bubble-ai,[\s\S]*?html\.is-embedded #msg-input\{font-size:([^}]+)\}/.exec(h);
  assert.ok(m, 'is-embedded 글자 크기 규칙이 있다');
  assert.equal(m[1], 'max(0.8125rem,calc(0.8125rem*var(--hondi-fs,1)/1.1))');
  for (const sel of ['.msg-bubble-ai', '.b-ai', '.bubble-user', '.msg-bubble-user', '.b-user', '.bubble-peer']) assert.ok(m[0].includes('html.is-embedded ' + sel), sel);
});
