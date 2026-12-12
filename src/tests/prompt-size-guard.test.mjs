import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// call-ai.js는 DOM 의존이 커서 import하지 않고, 가드 함수 소스만 잘라 평가한다.
const src = fs.readFileSync(new URL('../gopang/ai/call-ai.js', import.meta.url), 'utf8');
const start = src.indexOf('export const PROMPT_TOKEN_LIMIT');
const end = src.indexOf('export async function callAI(');
assert.ok(start > 0 && end > start, '가드 블록을 찾지 못함');
const body = src.slice(start, end).replace(/export /g, '');
globalThis.window = globalThis.window || {};
const { _estimatePromptTokens, _guardPromptSize } = new Function(body + '; return { _estimatePromptTokens, _guardPromptSize };')();

test('토큰 추정은 바이트/2.2', () => {
  assert.equal(_estimatePromptTokens([{ role: 'user', content: 'a'.repeat(2200) }]), 1000);
});
test('한도 이하면 그대로', () => {
  const m = [{ role: 'system', content: 'x' }, { role: 'user', content: 'y' }];
  assert.deepEqual(_guardPromptSize(m), m);
});
test('한도 초과 시 가장 오래된 대화부터 제거, 시스템·마지막 메시지 유지', () => {
  const big = 'k'.repeat(100000);
  const m = [{ role: 'system', content: 'S' }, { role: 'user', content: big }, { role: 'assistant', content: big }, { role: 'user', content: 'last' }];
  const out = _guardPromptSize(m, 50000);
  assert.equal(out[0].role, 'system');
  assert.equal(out[out.length - 1].content, 'last');
  assert.ok(out.length < m.length);
});
