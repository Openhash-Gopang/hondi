import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isThirdPartyRequest, nabiComplete, providerOrder, toolList, routeFromToolCall, buildAnthropicBody, buildOpenAIBody, parseAnthropic, parseOpenAI, NABI_BASE_PROMPT, NABI_TOOLS } from '../src/worker/nabi-llm.js';

const ok = (j) => ({ ok: true, status: 200, json: async () => j });
const fail = (s) => ({ ok: false, status: s, json: async () => ({}) });

test('공급자 순서: 기본 Haiku → 자체 호스팅 → DeepSeek, NAVI_LLM 으로 앞당긴다', () => {
  const all = { ANTHROPIC_API_KEY: 'a', HONDI_SELFHOST_URL: 'u', HONDI_SELFHOST_API_KEY: 'k', DEEPSEEK_API_KEY: 'd' };
  assert.deepEqual(providerOrder(all), ['haiku', 'selfhost', 'deepseek']);
  assert.deepEqual(providerOrder({ ...all, NAVI_LLM: 'gemma' }), ['selfhost', 'haiku', 'deepseek']);
  assert.deepEqual(providerOrder({ ...all, NAVI_LLM: 'deepseek' }), ['deepseek', 'haiku', 'selfhost']);
  assert.deepEqual(providerOrder({ DEEPSEEK_API_KEY: 'd' }), ['deepseek']);
  assert.deepEqual(providerOrder({}), []);
});
test('도구 목록: 도우미가 없으면 run_helper 를 주지 않고, noTools 면 비운다', () => {
  assert.ok(toolList({ helper: true }).some((t) => t.name === 'run_helper'));
  assert.ok(!toolList({ helper: false }).some((t) => t.name === 'run_helper'));
  assert.deepEqual(toolList({ noTools: true }), []);
  for (const n of Object.keys(NABI_TOOLS)) assert.ok(NABI_TOOLS[n].description.length > 20);
});
test('Anthropic·OpenAI 요청 본문과 응답 해석(도구 호출 포함)', () => {
  const tools = toolList({ helper: true });
  const a = buildAnthropicBody({ system: 'S', messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }], tools });
  assert.equal(a.messages.length, 1); assert.equal(a.tool_choice.type, 'auto'); assert.ok(a.tools[0].input_schema);
  const o = buildOpenAIBody({ model: 'm', system: 'S', messages: [{ role: 'assistant', content: 'x' }, { role: 'user', content: 'y' }], tools, thinkingOff: true });
  assert.equal(o.messages[0].role, 'system'); assert.equal(o.messages[1].role, 'user'); assert.equal(o.tools[0].type, 'function'); assert.deepEqual(o.thinking, { type: 'disabled' });
  assert.deepEqual(parseAnthropic({ content: [{ type: 'text', text: '네' }, { type: 'tool_use', name: 'open_doc', input: { title: '소장' } }] }).calls, [{ name: 'open_doc', input: { title: '소장' } }]);
  const p = parseOpenAI({ choices: [{ message: { content: '', tool_calls: [{ function: { name: 'send_mail', arguments: '{"mode":"letter"}' } }, { function: { name: 'x', arguments: '깨짐' } }] } }] });
  assert.deepEqual(p.calls, [{ name: 'send_mail', input: { mode: 'letter' } }, { name: 'x', input: {} }]);
});
test('nabiComplete: Haiku 가 실패하면 다음 공급자로, 사용량을 알린다', async () => {
  const seen = []; const usage = [];
  const fetchFn = async (url) => { seen.push(url); if (/anthropic/.test(url)) return fail(529); return ok({ choices: [{ message: { content: '안녕하세요' } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }); };
  const r = await nabiComplete({ env: { ANTHROPIC_API_KEY: 'a', DEEPSEEK_API_KEY: 'd' }, system: 's', messages: [{ role: 'user', content: '안녕' }], tools: [], fetchFn, onUsage: (u, m) => usage.push(m) });
  assert.equal(r.provider, 'deepseek'); assert.equal(r.text, '안녕하세요'); assert.equal(seen.length, 2); assert.deepEqual(usage, ['deepseek-v4-flash']);
  await assert.rejects(nabiComplete({ env: { ANTHROPIC_API_KEY: 'a' }, messages: [{ role: 'user', content: 'x' }], fetchFn: async () => fail(500) }), /NABI_LLM_FAILED/);
  const h = await nabiComplete({ env: { ANTHROPIC_API_KEY: 'a' }, messages: [{ role: 'user', content: 'x' }], fetchFn: async () => ok({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 2 } }), onUsage: (u, m) => usage.push(m + ':' + u.total_tokens) });
  assert.equal(h.model, 'claude-haiku-5-5'); assert.ok(usage.includes('claude-haiku-5-5:12'));
});
test('도구 호출 → 경로: 코드가 다시 검증한다', () => {
  const R = (name, input, o) => routeFromToolCall({ name, input }, { helper: true, userText: '', asked: 0, ...o });
  assert.equal(R('open_doc', { title: '소장', confidence: 'high' }).route.type, 'doc');
  const low = R('open_doc', { title: '소장', confidence: 'low' }).route; assert.equal(low.type, 'ask'); assert.equal(low.options[0].route.type, 'doc'); assert.equal(low.options[1].route.stay, true);
  assert.equal(R('run_helper', { slot: '등본', goal: '등본 발급', confidence: 'high' }).route.type, 'agent');
  assert.equal(R('run_helper', { slot: '등본', goal: '등본 발급', confidence: 'high' }, { helper: false }), null);
  const g = R('run_helper', { slot: '송금', goal: '신한 110-123-456789 로 송금 비밀번호는 abc1234', confidence: 'high' }).route; assert.ok(!/110-123|abc1234/.test(g.goal)); assert.ok(g.redacted.includes('account'));
  assert.equal(R('run_helper', { slot: '', goal: 'x', confidence: 'high' }), null);
  assert.equal(R('send_mail', { mode: 'letter' }).route.mode, 'letter');
  assert.equal(R('send_mail', { mode: 'unknown' }, { userText: '메일 작성해줘' }).route.type, 'ask');
  assert.equal(R('open_expert', { persona: 'lawyer' }).route.persona, 'lawyer');
  assert.equal(R('open_expert', { persona: '../../x' }), null);
  assert.equal(R('plan_task', { goal: '법인 설립' }).route.type, 'plan');
  assert.equal(R('engage_core', { reason: '개인 점검' }).route.type, 'core');
  assert.equal(R('delete_everything', {}), null);
  assert.equal(R('open_doc', { title: '<script>x</script> 소장', confidence: 'high' }).route.title, 'script x /script 소장');
});
test('기본 프롬프트: 대화가 기본이고 질문·부정은 도구 없이', () => {
  assert.match(NABI_BASE_PROMPT, /기본은 대화/); assert.match(NABI_BASE_PROMPT, /하지 말라는 말/);
  assert.match(NABI_TOOLS.open_doc.description, /하지 마/); assert.match(NABI_TOOLS.run_helper.description, /남에게 시키거나/);
});
test('worker.js 배선: 도구 경로는 개인 점검 신호가 없을 때만, 기본 방식은 평가 전까지 legacy 또는 설정', () => {
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /if \(toolsMode && !assistSignals\.length\)/);
  assert.match(w, /const quick = \(body\.noQuick \|\| docSnap \|\| toolsMode\)/);
  assert.match(w, /NAVI_ASSIST_DEFAULT = '(?:legacy|tools)'/);
});

test('코드 검증: 남의 서류 요청·모호한 서류 이름은 확인 카드로 낮춘다', () => {
  const R = (name, input, o) => routeFromToolCall({ name, input }, { helper: true, userText: '', asked: 0, ...o });
  for (const t of ['엄마 등본 발급해 줘', '친구 등본 떼 줘', '홍길동 씨 가족관계증명서 발급해 줘', '남편 초본 발급해 줘']) assert.equal(isThirdPartyRequest(t), true, t);
  for (const t of ['등본 발급해 줘', '내 등본 발급해 줘', '내 주민등록등본이랑 가족관계증명서 발급해 줘', '엄마 계좌 말고 내 등본 발급해 줘', '아이디 찾기', '제가 엄마 대신 등본 발급할게요']) assert.equal(isThirdPartyRequest(t), false, t);
  const a = R('run_helper', { slot: '주민등록등본 발급', goal: '등본 발급', confidence: 'high' }, { userText: '엄마 등본 발급해 줘' }).route;
  assert.equal(a.type, 'ask'); assert.equal(a.kind, 'confirm-agent'); assert.equal(a.options[0].route.type, 'agent'); assert.equal(a.options[1].route.stay, true);
  assert.equal(R('run_helper', { slot: '주민등록등본 발급', goal: '등본 발급', confidence: 'high' }, { userText: '등본 발급해 줘' }).route.type, 'agent');
  const d = R('open_doc', { title: '신청서', confidence: 'high' }).route; assert.equal(d.type, 'ask'); assert.equal(d.kind, 'confirm-doc');
  assert.equal(R('open_doc', { title: '', confidence: 'high' }).route.type, 'ask');
  assert.equal(R('open_doc', { title: '전학 신청서', confidence: 'high' }).route.type, 'doc');
});
test('도구 설명: 정보 조회는 도우미가 아니라 직접 답, 전문가는 상담 요청일 때만', () => {
  assert.doesNotMatch(NABI_TOOLS.run_helper.description, /외부 사이트에서 찾기/); assert.match(NABI_TOOLS.run_helper.description, /환율/);
  assert.match(NABI_TOOLS.open_expert.description, /금액·계산/); assert.match(NABI_BASE_PROMPT, /confidence=low/);
});
test('전화 도구: 화면이 callable 을 알린 때만 주고, 호출하면 전화 카드 경로로 바꾼다', () => {
  assert.ok(!toolList({ helper: true }).some((t) => t.name === 'call_agency'));
  assert.ok(toolList({ helper: true, callable: true }).some((t) => t.name === 'call_agency'));
  const call = { name: 'call_agency', input: { agency: '제주시청', dept: '건축과', purpose: '건축허가 절차 문의', ask: ['건축허가 신청 절차', '필요 서류; [메모]'] } };
  assert.equal(routeFromToolCall(call, { callable: false }), null);
  const r = routeFromToolCall(call, { helper: true, callable: true });
  assert.equal(r.route.type, 'call'); assert.equal(r.route.agency, '제주시청'); assert.equal(r.route.dept, '건축과');
  assert.equal(r.route.ask.length, 2); assert.ok(!/[;\[\]]/.test(r.route.ask[1]));
  assert.equal(routeFromToolCall({ name: 'call_agency', input: { agency: '제주시청', ask: [] } }, { callable: true }), null);
});
test('worker.js: 도구 경로도 callable 을 전달한다', () => {
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /_nabiTools\(\{ helper: body\.helper === true, callable: body\.callable === true/);
  assert.match(w, /_nabiRoute\(r\.calls\[0\], \{ helper: body\.helper === true, callable: body\.callable === true/);
});
