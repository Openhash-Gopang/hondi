// 나만의 AI 비서(나비)가 이용자 승인 아래 기관·부서에 전화를 걸어 묻고, 녹음을 문자로 바꿔 양쪽이 각자의 SP 를 갱신하는 전체 흐름.
//  승인 → 걸기 → AI 고지 → (민원실→부서 연결) → 통화 → 녹음 → 문자 → ① 이용자 쪽 PDV·나만의 SP 갱신 ② 부서 쪽 PDV·부서 SP 자기 갱신 + SP Author 보고
// 환경에 의존하는 것은 전부 deps 로 받는다: telephony(전화 공급자), stt, nextUtterance(나비의 말: 모델), extract(부서 SP 학습 추출), extractUser(이용자용 정리), recordPdv, saveRecording, userSpStore, reportToAuthor.
import { createCallFlow, AI_DISCLOSURE, MAX_TURNS } from './phoneCallFlow.js';
import { transcribeRecording } from './transcribe.js';
import { buildUserLearning, applyUserLearning } from './userLearning.js';

// 모델 없이도 도는 기본 말하기: 연결 요청 → 물을 것을 차례로 → 감사. 실제 환경에서는 deps.nextUtterance 로 모델이 대신한다.
export function scriptedNextUtterance({ auth, state, askedCount, receptionTurns, deptName, direct }) {
  if (state === 'at_reception') {
    if (direct) return { say: `${auth.purpose} 건으로 전화드렸습니다. 몇 가지 여쭤봐도 될까요?` };
    if (receptionTurns > 3) return { done: true, say: '연결이 어려우신 것 같아 다음에 다시 전화드리겠습니다. 감사합니다.' };
    return { say: deptName ? `${deptName}으로 연결 부탁드립니다.` : `${auth.purpose}로 전화드렸습니다. 담당 부서로 연결 부탁드립니다.` };
  }
  if (askedCount < auth.questions.length) return { say: auth.questions[askedCount], asked: true };
  return { done: true, say: '자세한 안내 감사합니다. 이만 끊겠습니다.' };
}

export async function runCall(input, deps) {
  const { approval, target, codes } = input;   // approval: { by:'human' }  target: callTask.resolveTarget 결과
  const nowIso = () => (deps.now ? deps.now() : new Date().toISOString());
  const tel = deps.telephony;
  let callId = null;
  const flow = createCallFlow({ recordPdv: deps.recordPdv, now: nowIso, dial: async (phone) => { ({ callId } = await tel.dial(phone, { record: 'dual' })); } });
  const out = { ok: false, state: null, steps: [] };
  const mark = (s) => out.steps.push(s);

  flow.authorize(approval, { agencyCode: input.auth.agencyCode, deptCode: input.auth.deptCode, purpose: input.auth.purpose, questions: input.auth.questions, maxMinutes: input.auth.maxMinutes, share: [], userName: input.auth.userName });
  await flow.dial(codes); mark('dialed');

  const say = async (t) => { flow.say(t); await tel.speak(callId, t); };
  await say(AI_DISCLOSURE.replace('{user}', input.auth.userName || '이용자'));

  const started = Date.parse(nowIso()), limitMs = (input.auth.maxMinutes || 5) * 60000;
  const next = deps.nextUtterance || scriptedNextUtterance;
  let asked = 0, recv = 0, transferredTo = null;
  const deptName = input.auth.deptName || null;
  if (!deptName) { /* 부서 지정 없음: 민원실이 곧 상대 */ }
  // 첫 요청: 연결 청하기
  let first = next({ auth: flow.snapshot().auth, state: 'at_reception', askedCount: 0, receptionTurns: 0, deptName, direct: input.auth.direct, turns: [] });
  first = await first; await say(first.say);

  for (let guard = 0; guard < MAX_TURNS; guard++) {
    if (Date.parse(nowIso()) - started > limitMs) { await say('시간이 다 되어 이만 끊겠습니다. 감사합니다.'); mark('time_limit'); break; }
    const ev = await tel.listen(callId, { timeoutMs: 20000 });
    if (ev.ended) { mark('ended_by_staff'); break; }
    if (flow.state === 'at_reception') {
      if (ev.transferred || ((!deptName || input.auth.direct) && ev.text)) { flow.transferred(ev.transferred || input.auth.agencyName || '담당'); transferredTo = ev.transferred || null; }
      else if (ev.text) { recv++; }
    }
    if (flow.state === 'in_call' && ev.text) flow.staffSays(ev.text);
    const n = await next({ auth: flow.snapshot().auth, state: flow.state, askedCount: asked, receptionTurns: recv, deptName, direct: input.auth.direct, turns: flow.turns });
    if (n.asked) asked++;
    if (n.say) await say(n.say);
    if (n.done) break;
  }
  await tel.hangup(callId);
  if (flow.state === 'at_reception') { flow.transferred(deptName || '민원실'); }   // 연결 못 한 채 끝난 통화도 기록은 남긴다
  flow.end(); mark('ended');

  // 녹음 → 문자
  const rec = await tel.recording(callId);
  if (deps.saveRecording) { await deps.saveRecording('user', rec); await deps.saveRecording('agency', rec); }
  const tr = await transcribeRecording(rec, deps.stt);
  flow.useRecordedTranscript(tr.turns, tr.meta); mark('transcribed');
  out.transcript = tr;

  const callInfo = { at: nowIso(), agencyCode: input.auth.agencyCode, agencyName: input.auth.agencyName || null, dept: deptName };
  // ① 이용자 쪽: PDV 의 통화 기록은 flow 가 남겼고, 나만의 SP 메모를 갱신한다.
  const ul = await buildUserLearning({ asks: input.auth.questions, turns: tr.turns.map((t) => ({ who: t.who, text: t.text })), extractUser: deps.extractUser, call: callInfo, lowConfidence: !!tr.meta.lowConfidence });
  out.user = { learning: ul, applied: await applyUserLearning(deps.userSpStore, ul) }; mark('user_sp_updated');

  // ② 기관·부서 쪽: 직원 발화에서 절차를 뽑아 자기 SP 를 갱신하고 SP Author 에 보고(낮은 인식 신뢰도·기록 없음이면 건너뜀)
  const srcCode = input.auth.deptCode || input.auth.agencyCode;
  const dept = await flow.learn(srcCode, deps.extract);
  out.dept = { report: dept.report, skipped: dept.skipped || null, validation: dept.validation || null };
  if (dept.report && deps.reportToAuthor) { out.dept.authorResult = await deps.reportToAuthor(dept.report); mark('reported_to_author'); }
  out.ok = true; out.state = flow.state; out.log = flow.log;
  return out;
}
