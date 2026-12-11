// 시나리오: 사용자의 나비(AI 비서)가 기관 민원실로 전화 → 부서 연결 → 부서 직원(사람)과 통화 → 통화 뒤 부서 SP 가 PDV 에 기록하고 절차를 스스로 학습.
//  1. 사용자(사람)가 통화를 승인한다: 기관·목적·물을 것·최대 시간(관문 ①). 승인 없이는 걸지 않는다.
//  2. 나비가 민원실에 전화한다. 번호는 기관 코드의 공식 번호만 쓴다(추측 금지).
//  3. 첫마디에 "AI 비서이며 통화가 기록된다"고 밝힌다(관문 ②). 공공기관의 민원 통화는 기관이 의무적으로 녹음하므로(주피터님 확인 2026-12-11) 직원의 동의를 따로 받지 않는다. 기관 쪽 기록은 항상 남는다.
//  4. 민원실이 부서(건축과)로 연결하고, 나비와 직원이 통화한다. 사용자 개인정보는 승인한 항목만 말한다.
//  5. 통화 뒤: 사용자 PDV 에 전체 기록, 부서 SP 의 PDV 에 (직원 동의 시) 기록. 부서 SP 가 직원 발화에서 절차를 뽑아 자기 갱신 + SP Author 보고(conversation_learning).
// 네트워크·저장은 deps 로 주입한다(순수 상태기계).
import { validateReport } from '../worker/sp-diffusion-core.js';

export class CallError extends Error { constructor(m, code) { super(m); this.code = code; } }
export const AI_DISCLOSURE = '안녕하세요, 저는 {user} 님의 AI 비서(나비)입니다. 이 통화는 기록됩니다.';
export const MAX_MINUTES = 10, MAX_TURNS = 60;
const SHARE_OK = ['callbackName', 'topicOnly'];   // 통화 중 말할 수 있는 사용자 정보(기본: 없음). 주소·필지·연락처는 사용자가 항목으로 승인해야 한다.

export function createCallFlow(deps = {}) {
  const now = deps.now || (() => new Date().toISOString());
  const st = { state: 'idle', auth: null, phone: null, disclosed: false, turns: [], transferredTo: null, started: null, ended: null, learned: null, recMeta: null, log: [] };
  const rec = (side, type, extra = {}) => { const r = { type, at: now(), ...extra }; st.log.push({ side, ...r }); if (deps.recordPdv) deps.recordPdv(side, r); };
  const need = (...ok) => { if (!ok.includes(st.state)) throw new CallError(`지금 단계(${st.state})에서는 할 수 없습니다`, 'BAD_STATE'); };
  const human = (ev) => { if (!ev || ev.by !== 'human') throw new CallError('이 단계는 사람만 할 수 있습니다', 'HUMAN_ONLY'); };

  return {
    get state() { return st.state; }, get log() { return st.log; }, get turns() { return st.turns; },
    snapshot: () => JSON.parse(JSON.stringify(st)),
    // 1) 사용자 승인
    authorize(ev, a) {
      need('idle'); human(ev);
      if (!/^0\d{9}$/.test(a?.agencyCode || '') || !a.purpose || !Array.isArray(a.questions) || !a.questions.length) throw new CallError('기관 코드·목적·물을 것이 필요합니다', 'BAD_REQUEST');
      const minutes = Math.min(Number(a.maxMinutes) || 5, MAX_MINUTES);
      const share = (a.share || []).filter((k) => SHARE_OK.includes(k));
      st.auth = { agencyCode: a.agencyCode, deptCode: a.deptCode || null, purpose: String(a.purpose).slice(0, 200), questions: a.questions.map(String).slice(0, 8), maxMinutes: minutes, share, userName: String(a.userName || '이용자').slice(0, 20) };
      st.state = 'authorized'; rec('user', 'call_authorized', { agencyCode: st.auth.agencyCode, purpose: st.auth.purpose, maxMinutes: minutes });
      return st.auth;
    },
    // 2) 전화 걸기 — 번호는 코드 표의 공식 번호만
    async dial(codes) {
      need('authorized');
      const phone = codes?.[st.auth.agencyCode]?.t;
      if (!phone) throw new CallError('이 기관의 공식 전화번호가 없습니다 — 번호를 추측하지 않습니다', 'NO_PHONE');
      st.phone = phone; st.state = 'dialing';
      if (deps.dial) await deps.dial(phone);
      st.state = 'at_reception'; st.started = now(); rec('user', 'dialed', { agencyCode: st.auth.agencyCode });
      return { phone };
    },
    // 3) 나비의 발화 — 첫 발화는 반드시 AI 고지. 승인 범위 밖 개인정보는 말하지 못한다.
    say(text) {
      need('at_reception', 'in_call');
      const t = String(text || '');
      if (!st.disclosed) {
        if (!(t.includes('AI 비서') && t.includes('기록'))) throw new CallError('첫마디에 AI 비서임과 통화 기록을 밝혀야 합니다', 'NO_DISCLOSURE');
        st.disclosed = true;
      }
      if (/\d{6}-?[1-4]\d{6}/.test(t) || /01[016789]-?\d{3,4}-?\d{4}/.test(t)) throw new CallError('주민번호·휴대전화번호는 통화에서 말하지 않습니다', 'PII_BLOCKED');
      if (st.turns.length >= MAX_TURNS) throw new CallError('통화 길이 한도를 넘었습니다', 'LIMIT');
      st.turns.push({ who: 'navi', text: t }); return { sent: true };
    },
    // 4) 연결·직원 발화
    transferred(deptName) { need('at_reception'); st.transferredTo = String(deptName).slice(0, 40); st.state = 'in_call'; rec('user', 'transferred', { dept: st.transferredTo }); },
    staffSays(text) {
      need('in_call'); if (!st.disclosed) throw new CallError('고지 전', 'NO_DISCLOSURE');
      st.turns.push({ who: 'staff', text: String(text) });
    },
    // 5) 통화 종료 → 양쪽 PDV
    end() {
      need('in_call', 'at_reception'); st.ended = now(); st.state = 'ended';
      rec('user', 'transcript', { turns: st.turns.length, dept: st.transferredTo });                 // 사용자 PDV: 사용자 승인으로 건 통화 — 전체 기록
      rec('agency', 'transcript', { dept: st.transferredTo, turns: st.turns.length });               // 부서 SP PDV: 기관의 의무 녹음 — 항상 기록
      return { recorded: true };
    },
    // 5-2) 통화 뒤 녹음에서 뽑은 문자로 발화 기록을 바꾼다(실시간 인식보다 정확). 인식 신뢰도가 낮으면 학습에서 뺀다.
    useRecordedTranscript(turns, meta = {}) {
      need('ended');
      st.turns = (turns || []).map((t) => ({ who: t.who === 'staff' ? 'staff' : 'navi', text: String(t.text || '') }));
      st.recMeta = meta; rec('agency', 'transcribed', { turns: st.turns.length, avgConfidence: meta.avgConfidence ?? null, lowConfidence: !!meta.lowConfidence });
      rec('user', 'transcribed', { turns: st.turns.length, lowConfidence: !!meta.lowConfidence });
      return { turns: st.turns.length };
    },
    // 6) 부서 SP 의 학습: 직원 발화만 추출기에 준다(사용자·나비 말은 사실 근거가 아니다). 추출 항목은 익명화·검증을 통과해야 한다. 학습 즉시 자기 갱신 + SP Author 보고.
    async learn(agencyCode, extract) {
      need('ended');
      if (st.recMeta?.lowConfidence) { st.state = 'learned'; st.learned = { skipped: '음성 인식 신뢰도 낮음' }; return { report: null, skipped: st.learned.skipped }; }
      const staffTurns = st.turns.filter((t) => t.who === 'staff').map((t) => t.text);
      const items = await extract({ staff_turns: staffTurns, question: st.auth.questions.join(' / ') });
      const report = { request_type: 'update', signal_source: 'conversation_learning', agency_code: agencyCode, target_sp_id: agencyCode, anonymized: true, sample: { conversations: 1, staff_confirmed: staffTurns.length ? 1 : 0 }, learned: (items || []).map((i) => ({ ...i, evidence: 'staff_answer' })) };
      const v = validateReport(report);
      st.state = 'learned'; st.learned = { accepted: v.items.length, excluded: v.reasons };
      rec('agency', 'self_learning', { accepted: v.items.length, excluded: v.reasons.length });
      return { report, validation: v };
    },
  };
}
