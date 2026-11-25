import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SYSTEM_ONLY_PATHS, isSystemCaller, checkAiChatRequest, AI_CHAT_MAX_TOKENS } from '../src/worker/system-gate.js';

const req = (token) => new Request('https://x/embed-text', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });
const deps = (res) => ({ requireAdmin: async (r) => (r.headers.get('Authorization') === 'Bearer admin' ? { id: 1 } : null), l1Base: 'https://l1', fetchImpl: async () => res() });

test('토큰이 없거나 틀리면 막고, 확인 중 오류도 막는다', async () => {
  assert.equal(await isSystemCaller(req(), {}, deps(() => new Response('{"admin":{"id":"a"}}'))), false);
  assert.equal(await isSystemCaller(req('x'), {}, deps(() => new Response('{}', { status: 401 }))), false);
  assert.equal(await isSystemCaller(req('x'), {}, deps(() => new Response('{"record":{"id":"user"}}'))), false);
  assert.equal(await isSystemCaller(req('x'), {}, deps(() => { throw new Error('down'); })), false);
});
test('관리자 토큰과 L1 서버 관리자 토큰은 통과', async () => {
  assert.equal(await isSystemCaller(req('admin'), {}, deps(() => new Response('{}', { status: 401 }))), true);
  assert.equal(await isSystemCaller(req('pb'), {}, deps(() => new Response('{"admin":{"id":"a1"}}'))), true);
});
test('worker.js 에서 잠금이 대상 경로 분기보다 앞에 있다', () => {
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const gate = w.indexOf('SYSTEM_ONLY_PATHS.has(pathname)');
  assert.ok(gate > 0);
  for (const p of SYSTEM_ONLY_PATHS) { const i = w.indexOf(`pathname === '${p}'`); assert.ok(i > gate, p); }
});
test('/ai/chat: 화면이 쓰는 요청은 그대로, 다른 공급자·모델은 거절, 출력 길이는 제한', () => {
  for (const model of ['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek/deepseek-v4-flash:free', undefined]) {
    const t = JSON.stringify({ provider: 'deepseek', model, messages: [], max_tokens: 3500 });
    assert.deepEqual(checkAiChatRequest(t), { ok: true, bodyText: t });
  }
  assert.equal(checkAiChatRequest('{"provider":"anthropic"}').code, 'PROVIDER_NOT_ALLOWED');
  assert.equal(checkAiChatRequest('{"model":"anthropic/claude-opus"}').code, 'MODEL_NOT_ALLOWED');
  assert.equal(checkAiChatRequest('{"model":["deepseek-chat"]}').code, 'MODEL_NOT_ALLOWED');
  assert.equal(JSON.parse(checkAiChatRequest('{"max_tokens":999999}').bodyText).max_tokens, AI_CHAT_MAX_TOKENS);
});
