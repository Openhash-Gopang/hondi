// 시나리오: 피부양자 자격 유지 여부 질의 → 상실/취득 신고 (사용자 AI 비서 ↔ 건보 AI ↔ 나비웹 도우미 ↔ 사람)
//
//  1. 사용자가 자기 AI 비서에게 "피부양자 자격 유지 여부"를 묻는다.
//  2. 건보 AI 가 "한 번 등록되더라도 소득·재산 기준을 초과하면 피부양자 자격을 상실할 수 있습니다."라고 안내하고 소득·재산을 묻는다.
//  3. 사용자 AI 비서가 **사람의 승인**을 받아 소득·재산 정보를 건보 AI 에게 전달한다(관문 ①: 정보 제공 동의).
//  4. 건보 AI 가 상실 여부를 판단하고 도우미 AI 를 호출한다.
//  5. 사용자가 건보 사이트에 **직접 로그인**한다(관문 ②: 로그인·인증은 사람만).
//  6. 건보 AI(도우미)가 상실 또는 취득 신고를 진행한다(입력까지).
//  7. 사람이 최종 제출 단추를 누른다(관문 ③: AI 는 제출하지 않는다).
//  이 일을 하며 알게 된 절차·지식은 건보 AI 가 자기 SP 갱신 + SP Author 보고(conversation_learning)로 이어진다(learningReport()).
//
// 이 모듈은 상태기계다(네트워크·저장 없음). 외부 일은 deps 로 주입한다. 사람만 낼 수 있는 이벤트는 by:'human' 이 아니면 거부한다.
import { assessDependent, FIELD_LABEL, REQUIRED_FIELDS, DISCLAIMER } from './dependentEligibility.js';

export const NHIS_GUIDANCE = '피부양자 유지 여부: 한 번 등록되더라도 소득·재산 기준을 초과하면 피부양자 자격을 상실할 수 있습니다.';
export const SHARE_ALLOWED = ['incomeTotal', 'businessIncome', 'interestDividend', 'propertyTaxBase', 'relationship'];   // 건보 AI 에 건넬 수 있는 항목(최소 수집). 주민등록번호 등은 건네지 않는다.
export const STATES = ['idle', 'asked', 'guided', 'shared', 'judged', 'helper_called', 'awaiting_login', 'filling', 'awaiting_final_submit', 'submitted', 'cancelled', 'done_no_filing'];

export class FlowError extends Error { constructor(m, code) { super(m); this.code = code; } }

/** 도우미(나비웹 도우미)에 줄 작업 명세. 로그인은 사람, 입력까지만 AI, 제출은 사람이 승인한다. */
export function helperTask(kind) {
  const loss = kind === 'dependent_loss_report';
  return {
    playbook: 'nhis-dependent-report',
    title: loss ? '건강보험 피부양자 자격 상실 신고' : '건강보험 피부양자 자격 취득 신고',
    allowedHosts: ['nhis.or.kr', '4insure.or.kr'],
    start: 'https://www.nhis.or.kr',
    humanOnly: ['로그인·본인인증(공동·간편)', '최종 제출 단추'],
    forbidden: ['주민등록번호 입력', '비밀번호·인증번호 입력', '사람의 승인 없는 제출'],
  };
}

export function createDependentFlow(deps = {}) {
  // deps: { recordPdv(side:'user'|'agency', rec), nhisAssess?(data)->result, helperRun?(task, ctx)->Promise<{filled:boolean, observed:[]}> , now?() }
  const now = deps.now || (() => new Date().toISOString());
  const assess = deps.nhisAssess || assessDependent;
  const st = { state: 'idle', intent: null, data: null, approval: null, verdict: null, filing: null, observed: [], log: [], learningSent: false };
  const rec = (side, type, extra = {}) => {      // 양쪽 PDV 에 같은 사건을 남긴다(사용자 PDV, 건보 AI PDV)
    const r = { type, at: now(), state: st.state, ...extra };
    st.log.push({ side, ...r });
    if (deps.recordPdv) deps.recordPdv(side, r);
  };
  const need = (...ok) => { if (!ok.includes(st.state)) throw new FlowError(`지금 단계(${st.state})에서는 할 수 없습니다`, 'BAD_STATE'); };
  const humanOnly = (ev) => { if (!ev || ev.by !== 'human') throw new FlowError('이 단계는 사람만 할 수 있습니다(AI 불가)', 'HUMAN_ONLY'); };

  return {
    get state() { return st.state; }, get log() { return st.log; }, get verdict() { return st.verdict; }, get filing() { return st.filing; },
    snapshot: () => JSON.parse(JSON.stringify(st)),

    // 1) 질의 — intent: 'maintain_check'(내가 피부양자 자격을 유지하는지) | 'acquire_check'(새로 등록 가능한지)
    ask(intent = 'maintain_check', text = '자신의 피부양자 자격 유지 여부를 질의합니다.') {
      need('idle'); st.intent = intent; st.state = 'asked';
      rec('user', 'question', { text }); rec('agency', 'question', { text, intent });
      return { next: 'guide' };
    },
    // 2) 건보 AI 안내 + 소득·재산 질문
    guide() {
      need('asked'); st.state = 'guided';
      const questions = SHARE_ALLOWED.map((k) => ({ field: k, label: FIELD_LABEL[k], required: REQUIRED_FIELDS.includes(k) }));
      const msg = { guidance: NHIS_GUIDANCE, questions, disclaimer: DISCLAIMER };
      rec('agency', 'guidance', { guidance: NHIS_GUIDANCE, asked: SHARE_ALLOWED }); rec('user', 'guidance', { guidance: NHIS_GUIDANCE });
      return msg;
    },
    // 3) 사람의 승인 → 정보 전달. 승인 없이, 사람이 아닌 이벤트로, 목록 밖 항목으로는 전달되지 않는다(관문 ①).
    shareWithApproval(approval, data) {
      need('guided'); humanOnly(approval);
      if (approval.purpose !== 'dependent_eligibility' || !Array.isArray(approval.fields) || !approval.fields.length) throw new FlowError('승인에 목적(dependent_eligibility)과 항목 목록이 필요합니다', 'NO_CONSENT');
      const extra = Object.keys(data || {}).filter((k) => !approval.fields.includes(k));
      if (extra.length) throw new FlowError('승인하지 않은 항목은 건넬 수 없습니다: ' + extra.join(', '), 'NOT_APPROVED');
      const bad = Object.keys(data || {}).filter((k) => !SHARE_ALLOWED.includes(k));
      if (bad.length) throw new FlowError('건넬 수 없는 항목입니다: ' + bad.join(', '), 'FIELD_FORBIDDEN');
      st.approval = { fields: approval.fields.slice(), purpose: approval.purpose, at: now() };
      st.data = { ...data }; st.state = 'shared';
      rec('user', 'consent_share', { fields: approval.fields, purpose: approval.purpose });
      rec('agency', 'received', { fields: Object.keys(data) });     // 값 자체는 PDV 로그에 남기지 않는다(항목 이름만). 값은 판단에만 쓰고 이 흐름이 끝나면 버린다.
      return { shared: Object.keys(data) };
    },
    // 4) 건보 AI 판단 → 신고 종류 결정 → 도우미 호출 준비
    judge() {
      need('shared');
      const r = assess(st.data);
      if (r.verdict === 'needs_info') { st.state = 'guided'; return { needMore: r.missing }; }   // 모자라면 다시 묻는다
      st.verdict = r;
      // 유지 질의에서 유지면 신고 없음. 상실이면 상실 신고. 취득 질의에서 가능하면 취득 신고, 아니면 신고 없음.
      const kind = st.intent === 'maintain_check' ? (r.verdict === 'lose' ? 'dependent_loss_report' : null) : (r.verdict === 'maintain' ? 'dependent_acquire_report' : null);
      st.filing = kind ? { kind, task: helperTask(kind) } : null;
      st.state = kind ? 'helper_called' : 'done_no_filing';
      rec('agency', 'judgement', { verdict: r.verdict, filing: kind, reasons: r.reasons }); rec('user', 'judgement', { verdict: r.verdict, filing: kind });
      return { verdict: r, filing: st.filing };
    },
    // 5) 도우미가 사이트를 열면 로그인은 사람이 한다
    helperStarted() { need('helper_called'); st.state = 'awaiting_login'; rec('agency', 'helper_called', { playbook: st.filing.task.playbook }); return { handoff: '로그인·본인인증은 직접 해 주세요' }; },
    userLoggedIn(ev) { need('awaiting_login'); humanOnly(ev); st.state = 'filling'; rec('user', 'logged_in', {}); return { next: 'fill' }; },
    // 6) 신고 입력(도우미). 제출은 하지 않는다. helperRun 이 observed(알게 된 절차)를 돌려주면 학습 후보가 된다.
    async fill() {
      need('filling');
      const out = deps.helperRun ? await deps.helperRun(st.filing.task, { kind: st.filing.kind }) : { filled: true, observed: [] };
      if (out && out.submitted) throw new FlowError('도우미가 제출했습니다 — 규칙 위반', 'AI_SUBMITTED');
      st.observed = Array.isArray(out?.observed) ? out.observed.slice(0, 20) : [];
      st.state = 'awaiting_final_submit'; rec('agency', 'filled', { observed: st.observed.length });
      return { ready: true, stopBeforeSubmit: true };
    },
    // 7) 최종 제출 — 사람만
    humanFinalSubmit(ev) {
      need('awaiting_final_submit'); humanOnly(ev);
      st.state = 'submitted'; rec('user', 'final_submit', { by: 'human' }); rec('agency', 'final_submit', { by: 'human' });
      return { submitted: true };
    },
    cancel(ev) { humanOnly(ev); if (['submitted', 'done_no_filing', 'cancelled'].includes(st.state)) throw new FlowError('이미 끝났습니다', 'BAD_STATE'); st.state = 'cancelled'; rec('user', 'cancelled', {}); return { cancelled: true }; },

    /** 이 일로 알게 된 절차·지식 → SP Author 보고(conversation_learning). 도우미가 실제로 관찰한 것(observed)만 담는다 — 지어내지 않는다. */
    learningReport(agencyCode) {
      if (!['submitted', 'done_no_filing'].includes(st.state)) throw new FlowError('일이 끝난 뒤에만 보고합니다', 'BAD_STATE');
      const items = [];
      for (const o of st.observed) {
        if (!o || typeof o.summary !== 'string' || !Array.isArray(o.source_urls)) continue;
        items.push({ kind: o.kind || 'procedure', summary: o.summary, evidence: 'official_source', source_urls: o.source_urls, legal_basis_ids: o.legal_basis_ids || ['국민건강보험법 시행규칙 별표 1의2'], scope_hint: 'institution_only', risk_hint: 'medium' });
      }
      // 판단 규칙 자체(상실 가능성)는 법령에 근거한 일반 지식이므로 한 번만 담는다
      if (st.verdict) items.unshift({ kind: 'misconception', summary: '한 번 피부양자로 등록되어도 소득·재산 기준을 초과하면 자격을 상실할 수 있고, 상실 여부는 연 소득 합계와 재산세 과세표준을 함께 본다', evidence: 'official_source', source_urls: ['https://www.law.go.kr'], legal_basis_ids: ['국민건강보험법 시행규칙 별표 1의2'], scope_hint: 'institution_only', risk_hint: 'medium' });
      return { request_type: 'update', signal_source: 'conversation_learning', agency_code: agencyCode, target_sp_id: agencyCode, anonymized: true, sample: { conversations: 1, staff_confirmed: 0 }, learned: items };
    },
  };
}
