import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { handleCallTestStart, handleCallTwiml, handleCallTurn, handleCallStatus, handleCallResult, twilioSignature } from '../../src/worker/call-handler.js';
import { createPolicy, guardUtterance } from '../../src/ai-secretary/conversationPolicy.js';

const BASE = 'https://hondi-proxy.example.workers.dev';
const mkEnv = (extra = {}) => { const m = new Map(); return { ADMIN_ACTION_SECRET: 'adm', TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'tok', TWILIO_FROM: '+15005550006', CALL_TEST_TO: '+821000000000', PUBLIC_BASE_URL: BASE, CALL_KV: { get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } }, ...extra }; };
const req = (path, { admin, body, form } = {}) => new Request(BASE + path, { method: 'POST', headers: { ...(admin ? { Authorization: 'Bearer adm' } : {}), 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' }, body: form ? new URLSearchParams(form).toString() : JSON.stringify(body || {}) });
const signed = async (path, form) => { const r = req(path, { form }); r.headers.set('X-Twilio-Signature', await twilioSignature(BASE + path, form, 'tok')); return r; };
const txt = (r) => r.text();
async function start(env) {
  let sent; const fetchFn = async (url, init) => { sent = { url, init }; return new Response('{}', { status: 201 }); };
  const r = await handleCallTestStart(req('/call/test/start', { admin: true, body: { to: '+821099999999', asks: ['건축허가 절차', '필요 서류'] } }), env, {}, { fetchFn });
  return { r, sent, j: await r.json() };
}

test('서명: Twilio 규격과 같은 HMAC-SHA1', async () => {
  const params = { B: '2', A: '1' }, url = 'https://x.test/p?s=1';
  const expect = crypto.createHmac('sha1', 'tok').update(url + 'A1B2').digest('base64');
  assert.equal(await twilioSignature(url, params, 'tok'), expect);
});

test('시작: 승인(비밀) 필요, 번호는 환경의 본인 번호만, 본문의 번호는 무시', async () => {
  const env = mkEnv();
  assert.equal((await handleCallTestStart(req('/call/test/start', { body: {} }), env, {})).status, 403);
  assert.equal((await handleCallTestStart(req('/call/test/start', { admin: true }), mkEnv({ TWILIO_FROM: undefined }), {})).status, 503);
  const { r, sent, j } = await start(env);
  assert.equal(r.status, 200); assert.equal(j.ok, true); assert.ok(!JSON.stringify(j).includes('821000000000'));
  const form = new URLSearchParams(sent.init.body);
  assert.equal(form.get('To'), '+821000000000');   // 본문의 +821099999999 가 아니라 환경 값
  assert.equal(form.get('Record'), 'true'); assert.equal(form.get('RecordingChannels'), 'dual');
  assert.match(sent.init.headers.Authorization, /^Basic /); assert.match(sent.url, /ACtest\/Calls\.json$/);
});

test('웹훅: 서명이 틀리면 거부, 받으면 AI·기록·시험 고지 후 첫 질문', async () => {
  const env = mkEnv(); const { j } = await start(env); const p = `/call/twiml?s=${j.session}`;
  assert.equal((await handleCallTwiml(req(p, { form: { CallSid: 'CA1' } }), env)).status, 403);
  const x = await txt(await handleCallTwiml(await signed(p, { CallSid: 'CA1' }), env));
  assert.ok(x.indexOf('AI 비서') < x.indexOf('<Gather') && x.includes('기록') && x.includes('시험 통화'));
  assert.ok(x.includes('language="ko-KR"') && x.includes('input="speech"'));
});

const fakeLlm = (replies) => { let i = 0; return async () => JSON.stringify(replies[Math.min(i++, replies.length - 1)]); };

test('사람처럼: 한 번에 두 답이 나오면 다시 묻지 않고 마무리, 모델이 없으면 대본으로', async () => {
  const env = mkEnv(); const { j } = await start(env); const p = `/call/turn?s=${j.session}`;
  const nextFn = createPolicy({ llm: fakeLlm([{ say: '아, 설계도서와 토지 서류를 내면 되는군요. 정말 감사합니다.', done: false, answered: [0, 1] }]) });
  const res = await handleCallTurn(await signed(p, { SpeechResult: '설계도서랑 토지 소유 확인 서류 내시면 됩니다', Confidence: '0.9' }), env, { nextFn });
  const x = await txt(res);
  assert.ok(x.includes('감사합니다') && x.includes('<Hangup/>') && !x.includes('<Gather'));   // 모든 질문 답을 얻어 끝냄
  const env2 = mkEnv(); const j2 = (await start(env2)).j;
  const x2 = await txt(await handleCallTurn(await signed(`/call/turn?s=${j2.session}`, { SpeechResult: '네 말씀하세요', Confidence: '0.9' }), env2, { nextFn: createPolicy({ llm: null }) }));
  assert.ok(x2.includes('<Gather'));   // 대본: 첫 질문을 이어서 묻는다
});

test('정책의 선: 사람이라고 하거나 번호·확정 약속을 하면 되돌린다, 엉뚱한 번호는 무시', async () => {
  for (const bad of ['저는 사람입니다', '제 번호는 010-1234-5678 입니다', '그럼 제가 바로 신청하겠습니다', 'x'.repeat(200), '']) assert.ok(guardUtterance(bad), bad);
  assert.equal(guardUtterance('네, 설계도서가 필요하다는 말씀이시죠? 감사합니다.'), null);
  const auth = { questions: ['a', 'b'], purpose: 'p', userName: '김', agencyName: 'X', deptName: '건축과' };
  const pol = createPolicy({ llm: fakeLlm([{ say: '저는 사람입니다', answered: [0] }]) });
  const r = await pol({ auth, turns: [{ who: 'staff', text: '네' }], answered: [], state: 'in_call', direct: true });
  assert.equal(r.via, 'script'); assert.ok(r.guarded);
  const pol2 = createPolicy({ llm: fakeLlm([{ say: '그 서류는 어디서 받을 수 있나요?', answered: [0, 7, -1, 'x'], done: false }]) });
  const r2 = await pol2({ auth, turns: [{ who: 'staff', text: '서류가 필요해요' }], answered: [], state: 'in_call', direct: true });
  assert.deepEqual(r2.answered, [0]); assert.equal(r2.done, false); assert.equal(r2.via, 'model');
  assert.equal((await createPolicy({ llm: async () => { throw new Error('시간 초과'); } })({ auth, turns: [], answered: [], state: 'in_call', direct: true })).via, 'script');
});

test('종료: 문자 기록·양쪽 SP 갱신안(적용하지 않음), 인식 신뢰도 낮으면 학습 제외', async () => {
  for (const conf of ['0.9', '0.3']) {
    const env = mkEnv(); const { j } = await start(env); const id = j.session;
    await handleCallTwiml(await signed(`/call/twiml?s=${id}`, { CallSid: 'CA1' }), env);
    await handleCallTurn(await signed(`/call/turn?s=${id}`, { SpeechResult: '설계도서와 토지 소유 확인 서류를 내시고 접수하시면 됩니다', Confidence: conf }), env, { nextFn: createPolicy({ llm: fakeLlm([{ say: '감사합니다. 이만 끊겠습니다.', done: true, answered: [0, 1] }]) }) });
    const ex = {
      extractUser: async () => ({ items: [{ ask: '건축허가 절차', answer: '설계도서와 토지 소유 확인 서류를 내고 접수', quote: '설계도서와 토지 소유 확인 서류를 내시고 접수하시면 됩니다' }] }),
      extract: async () => [{ kind: 'procedure', topic: '건축허가 신청 절차', summary: '건축허가는 설계도서와 토지 소유 확인 서류를 제출해 접수한다', legal_basis_ids: [], scope_hint: 'general_same_type', risk_hint: 'medium' }],
    };
    assert.equal((await handleCallStatus(await signed(`/call/status?s=${id}`, { CallStatus: 'completed', CallDuration: '42' }), env, ex)).status, 204);
    const res = await (await handleCallResult(req(`/call/test/result?s=${id}`, { admin: true }), env, {})).json();
    assert.equal(res.result.dryRun, true);
    assert.deepEqual(res.result.transcript.map((t) => t.who).slice(0, 3), ['navi', 'navi', 'staff']);   // 고지·첫 질문 → 상대 말
    if (conf === '0.9') { assert.equal(res.result.user.items.length, 1); assert.equal(res.result.dept.validation.items.length, 1); }
    else { assert.equal(res.result.lowConfidence, true); assert.equal(res.result.user.items.length, 0); assert.ok(res.result.dept.skipped); }
  }
});

test('worker.js 에 경로가 연결돼 있다', async () => {
  const fs = await import('node:fs'); const w = fs.readFileSync('worker.js', 'utf8');
  for (const p of ['/call/test/start', '/call/test/result', '/call/twiml', '/call/turn', '/call/recording', '/call/status']) assert.ok(w.includes(`pathname === '${p}'`), p);
});
