import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAiMeter } from '../src/worker/ai-meter.js';
import { deepseekChatText } from '../src/gopang/core/deepseek-client.js';

const mk = (over = {}) => {
  const settled = [], warned = [], deferred = [];
  const m = createAiMeter({ env: { SECRET: 's' }, costOf: (u) => (u.prompt_tokens || 0) / 1000, settle: async (g, x) => { settled.push({ g, ...x }); }, defer: (p) => deferred.push(p), warn: (o) => warned.push(o), ...over });
  return { m, settled, warned, deferred };
};

test('여러 호출의 원가를 모아 모델별로 한 번만 정산한다', async () => {
  const { m, settled } = mk();
  await m.bind('g');
  m.usage({ prompt_tokens: 1000, completion_tokens: 5 }, 'a'); m.usage({ prompt_tokens: 2000, prompt_cache_hit_tokens: 500, completion_tokens: 7 }, 'a'); m.cost(1.5, 'web-search');
  await m.flush();
  assert.deepEqual(settled, [{ g: 'g', model: 'a', krw: 3, hit: 500, miss: 2500, out: 12, calls: 2 }, { g: 'g', model: 'web-search', krw: 1.5, hit: 0, miss: 0, out: 0, calls: 1 }]);
});
test('env 는 원래 설정을 그대로 보이고, 원래 객체에는 계량기를 남기지 않는다', () => {
  const base = { SECRET: 's' }; const { m } = mk({ env: base });
  assert.equal(m.env.SECRET, 's'); assert.equal(m.env.AI_METER, m); assert.equal('AI_METER' in base, false);
});
test('bind 는 잔액 확인 결과(차단 응답)를 돌려준다', async () => {
  const { m } = mk({ gate: async (g) => (g === 'poor' ? 'BLOCK' : null) });
  assert.equal(await m.bind('poor'), 'BLOCK'); assert.equal(await m.bind('rich'), null); assert.equal(await m.bind(null), null);
});
test('flush 뒤에 들어온 사용량(응답 뒤 작업)도 정산한다', async () => {
  const { m, settled, deferred } = mk(); m.attach('g'); await m.flush();
  m.cost(2, 'late'); await Promise.all(deferred);
  assert.equal(settled.length, 1); assert.equal(settled[0].krw, 2);
});
test('계정이 연결되지 않은 사용량은 누구에게도 과금하지 않고 기록한다', async () => {
  const { m, settled, warned } = mk(); m.cost(1, 'x'); await m.flush();
  assert.equal(settled.length, 0); assert.equal(warned[0].tag, 'AI_USAGE_UNBOUND');
});
test('공용 DeepSeek 호출 함수가 usage 를 계량기에 넘긴다', async () => {
  const { m, settled } = mk(); m.attach('g');
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 4000, completion_tokens: 1 } }), { status: 200 });
  try { assert.equal(await deepseekChatText({ env: m.env, apiKey: 'k', model: 'deepseek-v4-flash', messages: [{ role: 'user', content: 'hi' }] }), 'ok'); } finally { globalThis.fetch = real; }
  await m.flush();
  assert.equal(settled[0].krw, 4); assert.equal(settled[0].model, 'deepseek-v4-flash');
});

const W = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
test('AI 를 쓰는 사용자 경로는 계량기를 거친다', () => {
  for (const h of ['handleKmailChat(request, menv', 'handleKmailAssist(request, menv', 'handleKaddressChat(request, menv', '_kfoiHandlers().chat(request, menv', 'handleAIChat(_ac.bodyText, menv', 'callOpenAIFromGeminiBody(bodyText, menv', 'handleGovTaskRegistryMatch(bodyText, menv', 'handleWebSearch(request, menv', 'handleMarketingPlan(request, url, menv', 'handleReviewReplyDraft(request, url, menv', 'handleProfileDocumentScan(request, menv', 'handleHealthDemoConsult(request, menv', 'handleLogisticsDemoMatch(request, menv', 'handleSocialDemoMatch(request, menv', 'handleKPlanRelay(bodyText, menv', 'handleAiChat(request, menv', '.handle(request, url, menv']) {
    assert.ok(W.includes(h), h);
  }
});
test('GDC_FREE_TEST 설정은 과금 판단에 더 이상 쓰지 않는다', () => {
  assert.doesNotMatch(W, /if \(!_gdcFreeTestOn\(env\)\) return false;/);
  assert.doesNotMatch(W, /!_gdcFreeTestOn\(env\)\) return;/);
});

test('정액 요금은 플랜의 남은 사용량이 요금 이상일 때만 플랜에서 처리한다', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /_planConsume\(env, guid, base, settlementKey, !isUsage\)/);   // 정액 요금은 전액일 때만
  const src = w.slice(w.indexOf('async function _planCovers'), w.indexOf('// 사용분을 플랜 잔액에서 빼고'));
  const run = (owner, free, ev) => new Function('_ownerUnlimited', '_gdcFreeFor', '_planStatus', '_billingMultiplier', src + 'return _planCovers;')(async () => owner, async () => free, async () => ev, () => 2.2)({}, 'g', 1000);
  assert.equal(await run(true, false, null), true);
  assert.equal(await run(false, false, null), false);
  assert.equal(await run(false, true, { credit_krw: 454 }), false);   // 요금 1,000원 = 잔액 454.5…원(÷2.2)
  assert.equal(await run(false, true, { credit_krw: 455 }), true);
});
