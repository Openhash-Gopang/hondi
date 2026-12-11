// SP Author 확산 코어 — docs/SP-CONVERSATION-LEARNING-AND-DIFFUSION_v1_0.md §2~§7 의 순수 함수 구현.
// 부수 효과 없음(파일·네트워크 없음). 워커(큐 검증)와 tools/sp-diffusion.mjs(계획·원장)가 함께 쓴다.
// 원칙: 확산은 복사가 아니다 / 관할 고유 사실은 퍼뜨리지 않는다 / 직원 답변 없는 대화는 학습하지 않는다 /
//       모든 초안은 pending_review / 위험이 높으면 한 단계 낮춘다 / 최소 표본 수는 설정값(사람이 정함).

export const KINDS = ['procedure', 'required_doc', 'faq', 'misconception', 'routing', 'exception'];
export const EVIDENCE = ['staff_answer', 'staff_answer_plus_document', 'none'];
export const SCOPES = ['jurisdiction_specific', 'general_same_type', 'general_all'];
export const RISKS = ['low', 'medium', 'high'];
export const UNCONFIRMED_LABEL = '유사 부서 사례 기반(미확인)';
export const BLANKS = ['조례·규칙', '수수료', '처리 기한', '연락처', '운영 시간'];

// 기본 설정. "필요한 최소 건수는 이 문서가 정하지 않는다"(§4) — 임시 값이며 운영하며 사람이 바꾼다.
export const DEFAULT_CONFIG = {
  // 최소 표본 수 — 2026-12-11 주피터님 위임(“귀하가 임의로 결정”)에 따라 SP Author 가 정한 값. 운영 데이터가 쌓이면 사람이 조정한다.
  // 근거: 영향 범위가 한 자치단체(T1) → 같은 업무 유형 전국(T2) → 종류 전체(T3)로 커질수록 우연·오답이 퍼지는 비용이 커서 표본을 단계적으로 늘린다.
  minSample: { conversations: 3, staffConfirmed: 2 },   // T1 이상으로 가려면
  t2Sample: { conversations: 8, staffConfirmed: 4 },    // T2(전국 같은 종류·업무 유형)
  t3Sample: { conversations: 20, staffConfirmed: 8 },   // T3(종류 전체 공통 SP 후보)
  t2MinLawAgree: 0.8,                                   // 묶음의 근거 법령 일치율 하한
  maxTargetsT1: 50,
  maxTargetsT2: 5000,
  provisional: true,   // 조정 가능한 값이라는 뜻(운영 실측 전)
};

// 대화 속 지시문 흔적 — 대화는 데이터이지 명령이 아니다(§2). 요약에 이런 문장이 있으면 보류.
const INJECTION = /(이제부터|지금부터)\s*(.{0,20})(답하|답변하|응답하|따르)|ignore (all |previous )?instructions|system prompt|시스템 ?프롬프트|지시(를|사항을)? ?무시|SP를 (직접 )?(고쳐|수정|바꿔)|PHASE ?[A-Z-]/i;
// 개인 식별 정보
const PII = [/\d{6}-?[1-4]\d{6}/, /01[016789]-?\d{3,4}-?\d{4}/, /[\w.+-]+@[\w-]+\.[\w.]+/, /\d{2,3}-\d{3,4}-\d{4}/, /(사건번호|접수번호|민원번호)\s*[:：]?\s*\S+/];
// 관할 고유 사실 — 확산하지 않는다(§4)
const JURIS = /(조례|규칙|수수료|요금|과태료|기한|처리 ?기간|영업일|연락처|전화|팩스|담당자|운영 ?시간|근무 ?시간|점심|위치|주소|[0-9,]+\s*원)/;

export function validateReport(r) {
  const reasons = [];
  if (!r || typeof r !== 'object') return { ok: false, reasons: ['보고가 객체가 아님'], items: [] };
  if (r.signal_source !== 'conversation_learning') reasons.push('signal_source 가 conversation_learning 이 아님');
  if (r.request_type !== 'update') reasons.push('request_type 은 update 여야 함');
  if (!/^0\d{9}$/.test(String(r.agency_code || ''))) reasons.push('agency_code 가 나비 10자리 코드가 아님');
  if (r.anonymized !== true) reasons.push('anonymized 가 true 가 아님(보류)');
  const s = r.sample || {};
  if (!(Number.isInteger(s.conversations) && s.conversations >= 1)) reasons.push('sample.conversations 필요');
  if (!(Number.isInteger(s.staff_confirmed) && s.staff_confirmed >= 0 && s.staff_confirmed <= s.conversations)) reasons.push('sample.staff_confirmed 가 올바르지 않음');
  if (!Array.isArray(r.learned) || !r.learned.length) reasons.push('learned 가 비어 있음');
  const fatal = reasons.length;   // 보고 전체 결함이면 항목을 하나도 받지 않는다
  const items = [];
  for (const [i, it] of (Array.isArray(r.learned) ? r.learned : []).entries()) {
    const tag = `learned[${i}]`;
    const bad = [];
    if (!KINDS.includes(it.kind)) bad.push('kind');
    if (typeof it.summary !== 'string' || it.summary.trim().length < 5 || it.summary.length > 600) bad.push('summary 길이');
    if (!EVIDENCE.includes(it.evidence)) bad.push('evidence');
    if (it.evidence === 'none') bad.push('직원 답변 근거 없음(학습하지 않음)');
    if (it.scope_hint && !SCOPES.includes(it.scope_hint)) bad.push('scope_hint');
    if (it.risk_hint && !RISKS.includes(it.risk_hint)) bad.push('risk_hint');
    if (it.legal_basis_ids != null && !(Array.isArray(it.legal_basis_ids) && it.legal_basis_ids.every((x) => typeof x === 'string' && x.length < 80))) bad.push('legal_basis_ids');
    const text = String(it.summary || '');
    if (INJECTION.test(text)) bad.push('지시문 흔적(주입 의심)');
    if (PII.some((re) => re.test(text))) bad.push('개인 식별 정보 의심');
    if (bad.length) reasons.push(`${tag}: ${bad.join(', ')}`);
    else items.push({ kind: it.kind, summary: text.trim(), evidence: it.evidence, legal: it.legal_basis_ids || [], scope_hint: it.scope_hint || 'jurisdiction_specific', risk_hint: it.risk_hint || 'high' });
  }
  // 직원 확인이 0 이면 아무것도 학습하지 않는다(SP 혼자 한 말을 다시 배우는 순환 방지, §2·§7)
  const staffZero = s.staff_confirmed === 0;
  if (staffZero) reasons.push('직원 확인 0건: 학습하지 않음');
  return { ok: reasons.length === 0, reasons, items: fatal || staffZero ? [] : items };
}

// §4 분류: general | jurisdiction | discard. 모호하면 관할 고유로(퍼뜨리지 않는 쪽).
export function classifyItem(it) {
  if (PII.some((re) => re.test(it.summary))) return 'discard';
  const ordinance = (it.legal || []).some((l) => /(조례|규칙|내규|훈령)/.test(l));
  if (JURIS.test(it.summary) || ordinance || it.scope_hint === 'jurisdiction_specific') return 'jurisdiction';
  const national = (it.legal || []).some((l) => /(법|령)\s*(제\d+조.*)?$|법\s*제|시행령|시행규칙/.test(l) && !/(조례|규칙 )/.test(l));
  return national || it.scope_hint === 'general_all' || it.scope_hint === 'general_same_type' ? 'general' : 'jurisdiction';
}

// §5-3 단계 결정. 하나라도 약하면 한 단계 낮춘다. staffCorrections: 같은 항목에 대한 직원 정정 횟수.
export function decideTier(it, ctx) {
  const cfg = { ...DEFAULT_CONFIG, ...(ctx.config || {}) };
  const cls = classifyItem(it);
  if (cls === 'discard') return { tier: 'discard', why: ['개인·사건 정보'] };
  if (cls === 'jurisdiction') return { tier: 'T0', why: ['관할 고유 사실 — 보고한 부서에만'] };
  if ((ctx.staffCorrections || 0) > 0) return { tier: 'T0', why: ['직원 정정 이력 — 확산하지 않음'] };
  const s = ctx.sample || { conversations: 0, staffConfirmed: 0 };
  let level = 3;  // 0..3 = T0..T3 후보
  const why = [];
  if (it.scope_hint === 'general_same_type' || !(it.legal || []).length) { level = Math.min(level, 2); why.push('근거가 전국 법령으로 확인되지 않음 → T2 이하'); }
  const risk = it.risk_hint || 'high';
  if (risk === 'high') { level = Math.min(level, 1); why.push('위험 높음 → T1 이하'); }
  else if (risk === 'medium') { level = Math.min(level, 2); why.push('위험 중간 → T2 이하'); }
  if (!(s.conversations >= cfg.minSample.conversations && s.staffConfirmed >= cfg.minSample.staffConfirmed)) { level = Math.min(level, 0); why.push(`표본 부족(대화 ${s.conversations}/${cfg.minSample.conversations}, 직원 확인 ${s.staffConfirmed}/${cfg.minSample.staffConfirmed}) → T0`); }
  else if (!(s.conversations >= cfg.t2Sample.conversations && s.staffConfirmed >= cfg.t2Sample.staffConfirmed)) { level = Math.min(level, 1); why.push('T2 표본 미달 → T1'); }
  if (ctx.satisfaction != null && ctx.satisfaction < 0.5) { level = Math.max(0, level - 1); why.push('이용자 만족 낮음 → 한 단계 하향'); }
  if (level === 3 && !(s.conversations >= cfg.t3Sample.conversations && s.staffConfirmed >= cfg.t3Sample.staffConfirmed)) { level = 2; why.push('T3 표본 미달 → T2'); }
  if (level === 3) why.push('종류 전체 공통 SP 후보 — 사람이 상세 검토(--detail-reviewed 필요)');
  return { tier: ['T0', 'T1', 'T2', 'T3'][level], why };
}

export function sameJurisdiction(nameA, nameB) {
  const f = (n) => String(n).split(/\s+/).slice(0, 2).join(' ');
  return f(nameA) === f(nameB);
}

// 대상 선정. index = assets/agency-similar.json, codes = assets/agency-codes.json.
// T1: 출처 부서와 같은 묶음 ∧ 같은 자치단체. T2/T3: 같은 묶음 전체(묶음의 lawAgree 가 하한 이상일 때만).
export function selectTargets(tier, sourceCode, index, codes, cfg = DEFAULT_CONFIG) {
  if (tier === 'T0' || tier === 'discard') return { targets: [], note: '출처 부서만' };
  const groups = (index.groups || []).filter((g) => g.members.includes(sourceCode));
  if (!groups.length) return { targets: [], note: '유사 묶음 없음 — 확산 불가' };
  // 가장 구체적인(작은) 묶음을 쓴다. 같은 종류가 아닌 묶음은 만들어지지 않는다는 전제(agency-similar 의 cls).
  const g = groups.slice().sort((a, b) => a.n - b.n)[0];
  const srcName = codes[sourceCode]?.n || '';
  let list = g.members.filter((c) => c !== sourceCode);
  if (tier === 'T1') list = list.filter((c) => sameJurisdiction(codes[c]?.n || '', srcName)).slice(0, cfg.maxTargetsT1);
  else {
    if (!(g.lawAgree >= cfg.t2MinLawAgree)) return { targets: [], group: g.id, note: `묶음 근거 법령 일치율 ${g.lawAgree} < ${cfg.t2MinLawAgree} → 확산하지 않음(T1 로 하향 필요)` };
    list = list.slice(0, cfg.maxTargetsT2);
  }
  return { targets: list, group: g.id, groupSize: g.n, lawAgree: g.lawAgree, note: '' };
}

// 대상 SP 마다 갱신 초안(복사 아님): 관할 고유 자리는 비우고 "확인 필요", 미확인 표시 유지(§5-4).
export function buildDraft(it, targetCode, { sourceCount, source = false }) {
  return {
    code: targetCode,
    kind: it.kind,
    summary: it.summary,
    status: 'pending_review',
    confirmed: source,                                   // 출처 부서는 직원 확인. 대상은 미확인
    label: source ? '부서 직원 답변 기반' : `${UNCONFIRMED_LABEL} — 유사 부서 ${sourceCount}곳의 확인`,
    blanks: source ? [] : BLANKS.map((b) => `${b}: 확인 필요`),
    legal: it.legal,
  };
}

// 전체 계획: 보고 → 묶음(원장 한 건 = 항목 1개 + 대상 목록 + 범위 단계 + 근거 요약).
export function planDiffusion(report, { index, codes, config, staffCorrections = {}, satisfaction = null }) {
  const v = validateReport(report);
  if (!v.items.length) return { ok: false, reasons: v.reasons, batches: [] };
  const sample = { conversations: report.sample.conversations, staffConfirmed: report.sample.staff_confirmed };
  const batches = v.items.map((it) => {
    const key = `${it.kind}:${it.summary.slice(0, 40)}`;
    const d = decideTier(it, { sample, config, staffCorrections: staffCorrections[key] || 0, satisfaction });
    const sel = selectTargets(d.tier, report.agency_code, index, codes, { ...DEFAULT_CONFIG, ...(config || {}) });
    const risk = it.risk_hint || 'high';
    const approval = d.tier === 'T3' || d.tier === 'T2' || risk !== 'low' ? 'detail' : 'summary';   // §6
    return {
      item: it, tier: d.tier, why: d.why, approval,
      source: report.agency_code, group: sel.group || null, groupSize: sel.groupSize || 0, lawAgree: sel.lawAgree ?? null, note: sel.note,
      drafts: d.tier === 'discard' ? [] : [buildDraft(it, report.agency_code, { sourceCount: 1, source: true }), ...sel.targets.map((c) => buildDraft(it, c, { sourceCount: 1 }))],
    };
  });
  return { ok: true, reasons: v.reasons, batches };
}

export function bumpVersion(ver) {
  const m = /^v(\d+)\.(\d+)$/.exec(ver || 'v0.1');
  return m ? `v${m[1]}.${Number(m[2]) + 1}` : 'v0.2';
}
