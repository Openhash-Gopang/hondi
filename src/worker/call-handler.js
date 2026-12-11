// 시험 통화 핸들러 (2026-12-11): 나만의 AI 비서(나비)가 "등록된 이용자 본인 번호"로 전화를 걸어 묻고, 통화를 문자로 남겨 양쪽 SP 갱신안을 만든다.
// 공급자: Twilio Programmable Voice(턴 방식: <Say> 한 마디 → <Gather input="speech"> 로 상대 말 인식 → 웹훅). 실시간 스트리밍은 쓰지 않는다.
// 안전장치: ① 발신 대상은 환경 비밀 CALL_TEST_TO(이용자 본인 번호) 하나뿐 — 요청으로 번호를 받지 않는다 ② 시작은 ADMIN_ACTION_SECRET 으로 인증(사람의 승인) ③ 웹훅은 Twilio 서명 검증
// ④ 시험 통화는 dryRun — PDV·SP Author·SP 에 쓰지 않고 결과(KV)만 남겨 이용자가 본다 ⑤ 첫마디에 AI 비서·기록·시험 고지.
// 필요한 환경: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM, CALL_TEST_TO, PUBLIC_BASE_URL, ADMIN_ACTION_SECRET, KV 바인딩 CALL_KV, (선택) DEEPSEEK_API_KEY.
// 실제 통화는 이 저장소에서 검증하지 못했다(시험은 가짜 Twilio·KV 로 한다).
import { AI_DISCLOSURE } from '../ai-secretary/phoneCallFlow.js';
import { scriptedNextUtterance } from '../ai-secretary/callAgent.js';
import { buildUserLearning } from '../ai-secretary/userLearning.js';
import { validateReport } from './sp-diffusion-core.js';
import { createPolicy } from '../ai-secretary/conversationPolicy.js';
import { MIN_AVG_CONFIDENCE } from '../ai-secretary/transcribe.js';

const TTL = 3600, MAX_TURNS = 20, MAX_MS = 6 * 60 * 1000, REPROMPTS = 2;
const VOICE = 'Polly.Seoyeon';   // Twilio 한국어 음성(미확인: 계정·지역에 따라 다를 수 있음)
export const DEFAULT_ASKS = ['건축허가 신청 절차를 알려 주세요', '필요한 서류가 무엇인가요'];

const esc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const say = (t) => `<Say language="ko-KR" voice="${VOICE}">${esc(t)}</Say>`;
export const twiml = (inner) => new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8' } });
const json = (o, status, cors) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...(cors || {}) } });
const gather = (base, id, prompt) => `<Gather input="speech" language="ko-KR" speechTimeout="auto" timeout="6" action="${esc(`${base}/call/turn?s=${id}`)}" method="POST">${say(prompt)}</Gather>`;

function timingSafeEq(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const adminOk = (request, env) => !!env.ADMIN_ACTION_SECRET && timingSafeEq((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), env.ADMIN_ACTION_SECRET);

// Twilio 서명: base64(HMAC-SHA1(authToken, url + 정렬된 (키+값) 이어붙임))
export async function twilioSignature(url, params, token) {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(token), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
  let b = ''; for (const x of sig) b += String.fromCharCode(x); return btoa(b);
}
async function verified(request, env, params) {
  if (!env.TWILIO_AUTH_TOKEN) return false;
  const url = (env.PUBLIC_BASE_URL || '').replace(/\/$/, '') + new URL(request.url).pathname + new URL(request.url).search;
  const got = request.headers.get('X-Twilio-Signature') || '';
  return timingSafeEq(got, await twilioSignature(url, params, env.TWILIO_AUTH_TOKEN));
}
const formParams = async (request) => Object.fromEntries(new URLSearchParams(await request.text()));
const kget = async (env, k) => { const v = await env.CALL_KV.get(k); return v ? JSON.parse(v) : null; };
const kput = (env, k, o) => env.CALL_KV.put(k, JSON.stringify(o), { expirationTtl: TTL });
const sid = (url) => { const s = new URL(url).searchParams.get('s') || ''; return /^[a-f0-9]{16}$/.test(s) ? s : null; };

// ── 시작: 사람(관리자 비밀)의 승인으로 이용자 본인 번호에 건다 ────────────────────────────
export async function handleCallTestStart(request, env, cors, { fetchFn = fetch } = {}) {
  if (!adminOk(request, env)) return json({ ok: false, error: 'FORBIDDEN' }, 403, cors);
  const miss = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'CALL_TEST_TO', 'PUBLIC_BASE_URL'].filter((k) => !env[k]);
  if (miss.length || !env.CALL_KV) return json({ ok: false, error: 'CALL_NOT_CONFIGURED', missing: [...miss, ...(env.CALL_KV ? [] : ['CALL_KV'])] }, 503, cors);
  if (!/^\+\d{10,15}$/.test(env.CALL_TEST_TO)) return json({ ok: false, error: 'CALL_TEST_TO 는 +82 형식이어야 합니다' }, 500, cors);
  let body = {}; try { body = await request.json(); } catch { /* 본문 없음 */ }
  const asks = (Array.isArray(body.asks) && body.asks.length ? body.asks : DEFAULT_ASKS).slice(0, 5).map((x) => String(x).replace(/[\[\]<>{}]/g, ' ').slice(0, 120));
  const id = [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const auth = { agencyCode: '0647283650', deptCode: '0647283650', agencyName: '제주시청 도시건설국 건축과(시험 통화)', deptName: '건축과', purpose: String(body.purpose || '건축 인허가 문의').slice(0, 80), questions: asks, direct: true, userName: String(body.userName || '이용자').slice(0, 20) };
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, '');
  await kput(env, 's:' + id, { id, auth, turns: [], asked: 0, silent: 0, startedAt: Date.now(), state: 'starting', approvedBy: 'human(ADMIN_ACTION_SECRET)' });
  const form = new URLSearchParams({ To: env.CALL_TEST_TO, From: env.TWILIO_FROM, Url: `${base}/call/twiml?s=${id}`, Method: 'POST', StatusCallback: `${base}/call/status?s=${id}`, StatusCallbackEvent: 'completed', Record: 'true', RecordingChannels: 'dual', RecordingStatusCallback: `${base}/call/recording?s=${id}` });
  const res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls.json`, { method: 'POST', headers: { Authorization: 'Basic ' + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  if (!res.ok) { const t = await res.text().catch(() => ''); return json({ ok: false, error: 'TWILIO_REJECTED', status: res.status, detail: t.slice(0, 300) }, 502, cors); }
  return json({ ok: true, session: id, note: '본인 번호로 전화가 갑니다. 받으면 건축과 직원처럼 대답해 보세요. 끝나면 결과를 조회하세요.' }, 200, cors);
}

// ── 웹훅: 받으면 시작 인사 → 질문 → 상대 말 인식(turn) 반복 ─────────────────────────────
export async function handleCallTwiml(request, env) {
  const params = await formParams(request); const id = sid(request.url);
  if (!(await verified(request, env, params)) || !id) return new Response('forbidden', { status: 403 });
  const s = await kget(env, 's:' + id); if (!s) return twiml(say('세션을 찾지 못했습니다.') + '<Hangup/>');
  s.state = 'in_call'; s.said = [AI_DISCLOSURE.replace('{user}', s.auth.userName) + (s.auth.live ? '' : ' 시험 통화입니다.')]; await kput(env, 's:' + id, s);
  s.said = s.said || []; const first = await defaultPolicy(env)({ auth: s.auth, state: 'at_reception', askedCount: 0, answered: [], receptionTurns: 0, deptName: s.auth.deptName, direct: true, turns: [{ who: 'navi', text: s.said[0] }] });
  if (first.answered) s.answered = first.answered;
  s.said.push(first.say); await kput(env, 's:' + id, s);
  return twiml(say(s.said[0]) + gather(env.PUBLIC_BASE_URL.replace(/\/$/, ''), id, first.say));
}

export async function handleCallTurn(request, env, { nextFn } = {}) {
  const params = await formParams(request); const id = sid(request.url);
  if (!(await verified(request, env, params)) || !id) return new Response('forbidden', { status: 403 });
  const s = await kget(env, 's:' + id); if (!s) return twiml('<Hangup/>');
  const base = env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const text = String(params.SpeechResult || '').trim(), conf = params.Confidence != null ? Number(params.Confidence) : null;
  const over = s.turns.length >= MAX_TURNS || Date.now() - s.startedAt > MAX_MS;
  if (!text) {
    s.silent++;
    if (s.silent > REPROMPTS || over) { await kput(env, 's:' + id, s); return twiml(say('응답이 없어 이만 끊겠습니다. 감사합니다.') + '<Hangup/>'); }
    await kput(env, 's:' + id, s); return twiml(gather(base, id, '잘 들리지 않았습니다. 다시 말씀해 주시겠어요?'));
  }
  s.said = s.said || []; s.turns.push({ who: 'staff', text, confidence: conf });
  const n = over ? { done: true, say: '시간이 다 되어 이만 끊겠습니다. 감사합니다.' } : await (nextFn || defaultPolicy(env))({ auth: s.auth, state: 'in_call', askedCount: s.asked, answered: s.answered || [], receptionTurns: 0, deptName: s.auth.deptName, direct: true, turns: interleave(s) });
  if (n.asked) s.asked++;
  if (n.answered) s.answered = n.answered;
  if (n.say) s.said.push(n.say);
  await kput(env, 's:' + id, s);
  return n.done ? twiml(say(n.say) + '<Hangup/>') : twiml(gather(base, id, n.say));
}

// 모델이 있으면 상황에 맞춰 말하고(8초 안에 못 정하면 대본), 없으면 대본으로 말한다.
function defaultPolicy(env) {
  const llm = env.DEEPSEEK_API_KEY ? async (messages) => {
    const { deepseekChatText, resolveDeepseekModel } = await import('../gopang/core/deepseek-client.js');
    return deepseekChatText({ env, apiKey: env.DEEPSEEK_API_KEY, model: resolveDeepseekModel('deepseek-v4-flash'), messages, max_tokens: 300, temperature: 0.3, timeoutMs: 8000, fallbackText: '' });
  } : null;
  return createPolicy({ llm });
}

export async function handleCallRecording(request, env) {
  const params = await formParams(request); const id = sid(request.url);
  if (!(await verified(request, env, params)) || !id) return new Response('forbidden', { status: 403 });
  const s = await kget(env, 's:' + id); if (s) { s.recording = { url: params.RecordingUrl || null, channels: Number(params.RecordingChannels) || null, status: params.RecordingStatus || null }; await kput(env, 's:' + id, s); }
  return new Response(null, { status: 204 });
}

// ── 종료: 문자 기록 → 양쪽 SP 갱신안(시험이라 적용하지 않음) ─────────────────────────────
export async function handleCallStatus(request, env, { extractUser, extract } = {}) {
  const params = await formParams(request); const id = sid(request.url);
  if (!(await verified(request, env, params)) || !id) return new Response('forbidden', { status: 403 });
  const s = await kget(env, 's:' + id); if (!s) return new Response(null, { status: 204 });
  if (params.CallStatus !== 'completed' || s.state === 'done') return new Response(null, { status: 204 });
  s.state = 'done';
  const turns = interleave(s);
  const conf = s.turns.filter((t) => t.confidence != null).map((t) => t.confidence), avg = conf.length ? conf.reduce((a, b) => a + b, 0) / conf.length : null;
  const low = avg != null && avg < MIN_AVG_CONFIDENCE;
  const call = { at: new Date().toISOString(), agencyCode: s.auth.agencyCode, agencyName: s.auth.agencyName, dept: s.auth.deptName };
  const result = { dryRun: true, transcript: turns, avgConfidence: avg, lowConfidence: low, recording: s.recording || null, duration: params.CallDuration || null };
  try {
    const ex = { extractUser: extractUser || modelUser(env), extract: extract || modelDept(env) };
    result.user = await buildUserLearning({ asks: s.auth.questions, turns, extractUser: ex.extractUser, call, lowConfidence: low });
    if (!low) {
      const items = await ex.extract({ staff_turns: turns.filter((t) => t.who === 'staff').map((t) => t.text), question: s.auth.questions.join(' / ') });
      const report = { request_type: 'update', signal_source: 'conversation_learning', agency_code: s.auth.deptCode, target_sp_id: s.auth.deptCode, anonymized: true, sample: { conversations: 1, staff_confirmed: 1 }, learned: (items || []).map((i) => ({ ...i, evidence: 'staff_answer' })) };
      result.dept = { report, validation: validateReport(report) };
    } else result.dept = { skipped: '음성 인식 신뢰도 낮음' };
  } catch (e) { result.error = String(e && e.message).slice(0, 200); }
  s.result = result; await kput(env, 's:' + id, s);
  return new Response(null, { status: 204 });
}
function interleave(s) {   // 나비 인사(고지)·첫 질문이 먼저 나가고, 이후 상대 말 → 나비 말이 번갈아 이어진다: N0 N1 S0 N2 S1 …
  const N = s.said || [], S = s.turns || [], out = [];
  if (N[0]) out.push({ who: 'navi', text: N[0] });
  for (let i = 0; i <= Math.max(N.length - 1, S.length); i++) { if (N[i + 1]) out.push({ who: 'navi', text: N[i + 1] }); if (S[i]) out.push({ who: 'staff', text: S[i].text }); }
  return out;
}
export async function handleCallResult(request, env, cors) {
  if (!adminOk(request, env)) return json({ ok: false, error: 'FORBIDDEN' }, 403, cors);
  const id = sid(request.url); if (!id || !env.CALL_KV) return json({ ok: false, error: 'BAD_REQUEST' }, 400, cors);
  const s = await kget(env, 's:' + id); if (!s) return json({ ok: false, error: 'NOT_FOUND' }, 404, cors);
  return json({ ok: true, state: s.state, result: s.result || null }, 200, cors);
}

// ── 모델 추출(DeepSeek). 모델이 없거나 실패하면 빈 결과 — 지어내지 않는다 ───────────────────
export async function llmJson(env, system, user) {
  if (!env.DEEPSEEK_API_KEY) return null;
  const { deepseekChatText, resolveDeepseekModel } = await import('../gopang/core/deepseek-client.js');
  const t = await deepseekChatText({ env, apiKey: env.DEEPSEEK_API_KEY, model: resolveDeepseekModel('deepseek-v4-flash'), messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: 1500, temperature: 0, timeoutMs: 30000, fallbackText: '' });
  const m = /[\[{][\s\S]*[\]}]/.exec(t || ''); try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
}
export const modelUser = (env) => async ({ asks, staff_turns }) => (await llmJson(env,
  '직원 발화만 근거로 이용자가 물은 것에 대한 답을 정리한다. JSON {"items":[{"ask":"","answer":"","quote":"직원 발화에서 그대로 따온 20~80자"}],"nextSteps":[""],"contactPath":""} 만 출력. 직원이 말하지 않은 것은 쓰지 않는다. 인용은 직원 발화와 글자 그대로 같아야 한다.',
  JSON.stringify({ asks, staff_turns }))) || { items: [] };
const modelDept = (env) => async ({ staff_turns, question }) => {
  const r = await llmJson(env, '부서 SP 가 직원 발화에서 업무 절차 지식을 뽑는다. JSON 배열 [{"kind":"procedure|required_doc|faq|misconception|routing|exception","summary":"600자 이하 일반화 문장","topic":"같은 업무는 같은 말","legal_basis_ids":[],"scope_hint":"general_same_type|jurisdiction_specific","risk_hint":"low|medium|high"}] 만 출력. 직원이 말한 것만. 이름·연락처·사건 정보 금지. 조례·수수료·기한·연락처는 jurisdiction_specific.', JSON.stringify({ staff_turns, question }));
  return Array.isArray(r) ? r : [];
};
