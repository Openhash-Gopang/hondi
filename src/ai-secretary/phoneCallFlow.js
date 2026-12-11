// 시나리오: 사용자의 나비(AI 비서)가 기관 민원실로 전화 → 부서 연결 → 부서 직원(사람)과 통화 → 통화 뒤 부서 SP 가 PDV 에 기록하고 절차를 스스로 학습.
//  1. 사용자(사람)가 통화를 승인한다: 기관·목적·물을 것·최대 시간(관문 ①). 승인 없이는 걸지 않는다.
//  2. 나비가 민원실에 전화한다. 번호는 기관 코드의 공식 번호만 쓴다(추측 금지).
//  3. 첫마디에 "AI 비서이며 통화가 기록된다"고 밝힌다(관문 ②). 직원이 기록을 거부하면 직원의 말을 저장하지 않는다.
//  4. 민원실이 부서(건축과)로 연결하고, 나비와 직원이 통화한다. 사용자 개인정보는 승인한 항목만 말한다.
//  5. 통화 뒤: 사용자 PDV 에 전체 기록, 부서 SP 의 PDV 에 (직원 동의 시) 기록. 부서 SP 가 직원 발화에서 절차를 뽑아 자기 갱신 + SP Author 보고(conversation_learning).
// 네트워크·저장은 deps 로 주입한다(순수 상태기계).
import { validateReport } from '../worker/sp-diffusion-core.js';

export class CallError extends Error { constructor(m, code) { super(m); this.code = code; } }
export const AI_DISCLOSURE = '안녕하세요, 저는 {user} 님의 AI 비서(나비)입니다. 이 통화는 기록되며, 기록을 원하지 않으시면 말씀해 주세요.';
export const MAX_MINUTES = 10, MAX_TURNS = 60;
const SHARE_OK = ['callbackName', 'topicOnly'];   // 통화 중 말할 수 있는 사용자 정보(기본: 없음). 주소·필지·연락처는 사용자가 항목으로 승인해야 한다.

export function createCallFlow(deps = {}) {
  const now = deps.now || (() => new Date().toISOString());
  const st = { state: 'idle', auth: null, phone: null, disclosed: false, recording: null, turns: [], transferredTo: null, started: null, ended: null, learned: null, log: [] };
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
    staffConsent(ok) { need('at_reception', 'in_call'); if (!st.disclosed) throw new CallError('고지 전에는 동의를 받을 수 없습니다', 'NO_DISCLOSURE'); st.recording = !!ok; rec('user', 'recording_consent', { staff: !!ok }); return { recording: st.recording }; },
    // 4) 연결·직원 발화
    transferred(deptName) { need('at_reception'); st.transferredTo = String(deptName).slice(0, 40); st.state = 'in_call'; rec('user', 'transferred', { dept: st.transferredTo }); },
    staffSays(text) {
      need('in_call'); if (!st.disclosed) throw new CallError('고지 전', 'NO_DISCLOSURE');
      // 직원의 말은 직원이 기록에 동의한 뒤에만 저장한다(거부했거나 아직 확인 전이면 내용을 남기지 않는다).
      st.turns.push({ who: 'staff', text: st.recording === true ? String(text) : (st.recording === false ? '[기록 거부 — 저장하지 않음]' : '[기록 동의 확인 전 — 저장하지 않음]') });
    },
    // 5) 통화 종료 → 양쪽 PDV
    end() {
      need('in_call', 'at_reception'); st.ended = now(); st.state = 'ended';
      rec('user', 'transcript', { turns: st.turns.length, dept: st.transferredTo });                 // 사용자 PDV: 사용자 승인으로 건 통화 — 전체 기록
      if (st.recording === true) rec('agency', 'transcript', { dept: st.transferredTo, turns: st.turns.filter((t) => t.who === 'staff').length });   // 부서 SP PDV: 직원이 기록에 동의한 경우만
      return { recorded: st.recording === true };
    },
    // 6) 부서 SP 의 학습: 직원 발화만 추출기에 준다. 직원이 기록에 동의하지 않았으면 학습하지 않는다.
    async learn(agencyCode, extract) {
      need('ended');
      if (st.recording !== true) { st.state = 'learned'; st.learned = { skipped: '직원이 기록에 동의하지 않았거나 확인되지 않음' }; return { report: null, skipped: st.learned.skipped }; }
      const staffTurns = st.turns.filter((t) => t.who === 'staff').map((t) => t.text);
      const items = await extract({ staff_turns: staffTurns, question: st.auth.questions.join(' / ') });
      const report = { request_type: 'update', signal_source: 'conversation_learning', agency_code: agencyCode, target_sp_id: agencyCode, anonymized: true, sample: { conversations: 1, staff_confirmed: 1 }, learned: (items || []).map((i) => ({ ...i, evidence: 'staff_answer' })) };
      const v = validateReport(report);
      st.state = 'learned'; st.learned = { accepted: v.items.length, excluded: v.reasons };
      rec('agency', 'self_learning', { accepted: v.items.length, excluded: v.reasons.length });
      return { report, validation: v };
    },
  };
}
