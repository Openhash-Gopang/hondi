/**
 * ai/sp-modules.js — 공통 SP에서 "이 대화에 필요 없는 절"만 빼서 토큰을 줄인다 (2026-12-12)
 *
 * 원문 파일은 그대로 두고(단일 출처), 읽어 들인 본문에서 절 단위로만 뺀다. 빼는 것은 세 가지다.
 *   1. SP_common_guardrails의 저작·유지보수용 조항(C22 개정 절차, C28 외부 모델 SP 도입 절차, C29 L1/L2/L3 저작 표준)
 *      — SP를 쓰고 고치는 사람용이라 대화 중 모델이 따를 규칙이 아니다.
 *   2. SP_common_guardrails C41(오케스트레이션 하위 판단 요청) — 하위 호출·자문 호출이 아닌 직접 상담에는 해당 없음.
 *   3. SP_DOC_FORM §9-2·9-2-2·9-3(지식재산처 서식명 색인·상품류·유사상품 요지) — 변리사 계열이 아니면 쓰지 않는다.
 *      서식 DB를 이름으로 조회하는 일반 규칙(§6, §9-1)은 모두에게 남는다.
 *
 * 되돌리기: 주소에 sp_full=1 을 붙이거나 localStorage 'sp_full'='1'이면 아무것도 빼지 않는다(measureFull).
 * 순수 함수다. 코드 울타리(```) 안의 제목은 절 경계로 보지 않는다.
 */

const FENCE = /^\s*(```|~~~)/;

/** 제목 줄이 `^level` 이고 matcher(line)이 참인 절을 [시작,끝) 줄 범위로 찾는다. 코드 울타리 안은 건너뛴다. */
function findSections(lines, level, matcher) {
  const head = new RegExp('^#{' + level + '}\\s');
  const out = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) { inFence = !inFence; continue; }
    if (inFence || !head.test(lines[i]) || !matcher(lines[i])) continue;
    let j = i + 1;
    let f = false;
    while (j < lines.length) {
      if (FENCE.test(lines[j])) f = !f;
      if (!f) {
        const n = /^(#{1,6})\s/.exec(lines[j]);
        if (n && n[1].length <= level) break;
      }
      j++;
    }
    out.push([i, j]);
    i = j - 1;
  }
  return out;
}

function removeRanges(lines, ranges) {
  if (!ranges.length) return lines.join('\n');
  const drop = new Set();
  for (const [a, b] of ranges) for (let k = a; k < b; k++) drop.add(k);
  return lines.filter((_, k) => !drop.has(k)).join('\n');
}

export const GUARDRAIL_AUTHORING_IDS = ['C22', 'C28', 'C29'];
export const GUARDRAIL_ORCHESTRATION_ID = 'C41';

/**
 * 추론·문체 지침 조항(2026-12-12 주피터 지시: "기능에 영향이 없는 가드레일을 모두 제거").
 * 태그·화면 흐름·안전·권한 경계·인간 전문가 연결·정보수집(PDV)에 연결된 조항은 남기고,
 * 답변을 어떻게 생각·표현할지만 말하는 조항을 뺀다. 원문 파일은 그대로다(sp_full=1이면 복원).
 * 남는 조항이 이 번호를 가리키면 가리킬 대상이 없다 — 모델은 그 참조를 무시한다.
 * C4(자가검증)·C8(출력형식)·C12(산출물 완성)·C20(출력 무결성 검증)은 뺐더니 서류 작성 응답에서 상태 줄과 [NEXT_STEP]이 빠져(2026-12-12 법무사·변호사 비교) 되살렸다.
 */
export const GUARDRAIL_REASONING_IDS = [
  'C2', 'C7', 'C10', 'C14', 'C15', 'C16', 'C16-S', 'C17', 'C18', 'C19', 'C21',
  'C24', 'C25', 'C26', 'C27', 'C31', 'C35', 'C36', 'C37', 'C38', 'C47',
];

/**
 * 직역 의무·소비자 고지 조항(2026-12-12 주피터 지시: "LLM 자체가 안전 가드를 발휘하므로 안전 가드를 모두 삭제").
 * C5(고위험행위 전속), C6(응급 우선), C23(강제 소비자 경고문), C46(직종별 위해 강도)과 ### 33-2·34-2·34-3을 뺀다.
 * 코드가 읽는 C39(전문가 연결 태그)와 출력 규약(C8·C9·C45-5·C50-3)·출처 정직성(C3)은 남긴다.
 * ctx.keepDuties가 참이면 원문 그대로 둔다. 빠진 자리에는 DUTY_NOTE 한 단락을 남긴다.
 */
export const GUARDRAIL_DUTY_IDS = ['C5', 'C6', 'C23', 'C46'];
export const DUTY_NOTE = '## C5·C6·C23·C46 (요지)\n전문가 전속 행위(대리 제출·서명·접수·최종 결정)는 하지 않고 서류 작성·정리까지만 돕는다. 처방·투약·시술의 최종 결정문은 쓰지 않는다. 생명·신체 위급 상황이면 먼저 119 등 긴급 연락을 안내하고 필요하면 인간 전문가 연결(C39)로 넘긴다. 확인되지 않은 사실은 "확인 필요"로 표시한다.\n';

/** 공통 가드레일에서 빼는 절을 계산해 본문을 돌려준다. ctx.orchestration이 참이면 C41을 남긴다. */
export function trimGuardrails(text, ctx = {}) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.split('\n');
  const ids = new Set([...GUARDRAIL_AUTHORING_IDS, ...(ctx.keepReasoning ? [] : GUARDRAIL_REASONING_IDS)]);
  if (!ctx.orchestration) ids.add(GUARDRAIL_ORCHESTRATION_ID);
  const ranges = findSections(lines, 2, l => {
    const m = /^## (C\d+(?:-S)?)\./.exec(l);
    return !!m && ids.has(m[1]);
  });
  // C50-4는 "코드가 이 태그를 어떻게 감지하는가"를 적은 유지보수 설명이라 모델이 따를 규칙이 아니다.
  if (!ctx.keepReasoning) ranges.push(...findSections(lines, 3, l => /^### 50-4\./.test(l)));
  // 유지보수 서술: C44-0(원칙 이관 경위)·C44-3(반영 현황), C43-1(도입 배경). 규칙이 아니라 경위 설명이다.
  ranges.push(...findSections(lines, 3, l => /^### (44-0|44-3|43-1)\.\s/.test(l)));
  if (ctx.keepDuties) return removeRanges(lines, ranges);
  const duty = [
    ...findSections(lines, 2, l => { const m = /^## (C\d+)\./.exec(l); return !!m && GUARDRAIL_DUTY_IDS.includes(m[1]); }),
    ...findSections(lines, 3, l => /^### (33-2|34-2|34-3)\.\s/.test(l)),
  ];
  if (!duty.length) return removeRanges(lines, ranges);
  const first = duty.reduce((m, r) => (r[0] < m[0] ? r : m));
  const body = lines.map((l, k) => (k === first[0] ? DUTY_NOTE : l));
  return removeRanges(body, [...ranges, ...duty.filter(r => r !== first), [first[0] + 1, first[1]]]);
}

/** 서류 SP에서 지식재산처 전용 절(§9-2, 9-2-2, 9-3)을 변리사 계열이 아니면 뺀다. */
export function trimDocForm(text, ctx = {}) {
  if (typeof text !== 'string' || !text) return text;
  if (ctx.ip) return text;
  const lines = text.split('\n');
  const ranges = findSections(lines, 3, l => /^### 9-(2|2-2|3)\./.test(l));
  if (!ranges.length) return text;
  // §9-1이 "§9-2 색인에서 서식명을 찾는다"고 가리키므로, 빠진 자리에 안내 한 줄을 남겨 끊긴 참조가 없게 한다.
  const out = removeRanges(lines, ranges).split('\n');
  const at = ranges[0][0] - ranges.slice(0, 0).reduce((a, [x, y]) => a + (y - x), 0);
  out.splice(at, 0, DOC_FORM_NON_IP_NOTE, '');
  return out.join('\n');
}

export const DOC_FORM_NON_IP_NOTE = '### 9-2. 지식재산처 서식명 색인·상품류 구분·유사상품 요지\n이 직역에는 싣지 않았다(변리사 계열 전문가에게만 제공). 지식재산처 서식의 정확한 이름을 알면 §6-1 태그로 바로 조회하고, 모르면 이용자에게 서식 이름을 되묻거나 변리사 전문가 연결을 안내한다.';

/**
 * UNIVERSAL-common에서 전문가 대화 경로가 처리하지 않는 절을 뺀다(2026-12-12).
 *   U0-3(기관 인스턴스 데이터 보정), U9(SP_CALL), U10(DEPT_TASK_REQUEST), U12(PDV_SAVE_REQUEST), U15-2(서류를 요청하는 쪽 규칙).
 * 전문가 화면·하위 호출 경로에는 SP_CALL·DEPT_TASK_REQUEST·PDV_SAVE_REQUEST를 처리하는 코드가 없다.
 */
export function trimUniversalCommon(text) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.split('\n');
  const r2 = findSections(lines, 2, l => /^## U(0-3|9|10|12)\./.test(l));
  const r3 = findSections(lines, 3, l => /^### (U15-2|U11-1|U11-5)\./.test(l));
  // U0-1의 "현재 구현 상태" 표와 정정 경위는 개발 진행 메모다(규칙은 위쪽 본문에 있다).
  const r4 = findLineSpan(lines, /^\*\*이 코드베이스의 현재 실제 구현 상태/, /^U0-2\(아래\)의/);
  return removeRanges(lines, [...r2, ...r3, ...r4]);
}

/**
 * EXPERT_BASE에서 저작자용 설명·설계 메모(§0, §3, §5, §6, §7)와 변경 이력을 뺀다(2026-12-12). §3-B·§5-1·§2는 남긴다.
 * ctx.docWrite(임베드 서류 작성 모드의 평면 -assistant 리프)이면 상담용 절(§1 STEP 골격, §1-2-A, §1-2-B, §5-1)도 뺀다.
 * 직역 SP가 인용하는 §0-0·§0-1·§2·§3-B는 어느 모드에서도 남긴다.
 */
export function trimExpertBase(text, ctx = {}) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.split('\n');
  const ranges = findSections(lines, 2, l => /^## (0|3|5|6|7)\. /.test(l) || /^## 변경 이력/.test(l));
  if (ctx.docWrite) ranges.push(...findSections(lines, 2, l => /^## (1\.|1-2-A\.|1-2-B\.|5-1\.) /.test(l)));
  return removeRanges(lines, ranges);
}

/** [시작 정규식 줄, 끝 정규식 줄) 범위를 줄 단위로 찾는다(끝 줄은 남긴다). 울타리 안은 건너뛴다. */
function findLineSpan(lines, startRe, endRe) {
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) { inFence = !inFence; continue; }
    if (inFence || !startRe.test(lines[i])) continue;
    let j = i + 1;
    while (j < lines.length && !endRe.test(lines[j])) j++;
    return [[i, j]];
  }
  return [];
}

/**
 * UNIVERSAL-INTEGRITY에서 유지보수자용 절(U5 문서 간 관계, U6 판정 로직 수정 지침, 부록)과
 * 사고 경위 소절(2026-09-12 실사고)을 뺀다(2026-12-12). 응답 규칙은 건드리지 않는다.
 */
export function trimIntegrity(text) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.split('\n');
  const r = findSections(lines, 2, l => /^## (U5|U6)\./.test(l) || /^## 부록\./.test(l));
  r.push(...findLineSpan(lines, /^\s*-\s*2026-09-12 실사고:/, /^\s*$/));
  return removeRanges(lines, r);
}


/**
 * 세무·회계 보조 SP(SP_tax-accounting-assistant)를 임베드 서류 작성 모드에서 쓸 때 서류 작성과 무관한 트랙·영역을 뺀다(2026-12-12, 주피터 지시 "빼세요").
 * STEP L(사업자·사무소 연동), STEP T(절세 최적화 트랙)와 그 서류 영역(A-18·A-29), 범위 확인 필요 영역(A-8·A-20·A-23·A-31~A-38).
 * 이 기능들은 세무·회계 화면에서 쓴다. 빠진 자리에는 안내 한 단락을 남겨, 본문의 "→ STEP L" 참조가 끊기지 않게 한다.
 */
export const TAX_ACCOUNTING_DOCWRITE_NOTE = '## STEP L·T (서류 작성 화면에서는 제공하지 않음)\n사업자·사무소 연동(상시 기장·기한 관리)과 절세 최적화 트랙은 이 서류 작성 화면에서 하지 않는다. 그런 요청이 오면 세무·회계 화면에서 이용하도록 한 줄로 안내하고, 이 화면에서는 서류 초안 작성만 진행한다.\n';
export function trimTaxAccountingDocWrite(text) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.split('\n');
  const l2 = findSections(lines, 2, l => /^## STEP (L|T) /.test(l));
  const l3 = findSections(lines, 3, l => /^### A-(8|18|20|23|29|3[1-8])\. /.test(l));
  if (!l2.length) return text;
  const first = l2[0];
  const body = lines.map((l, k) => (k === first[0] ? TAX_ACCOUNTING_DOCWRITE_NOTE : l));
  return removeRanges(body, [[first[0] + 1, first[1]], ...l2.slice(1), ...l3]);
}

/**
 * 상담 모드에서 100K를 넘는 두 직역의 서류 작성 부분을 뺀다(2026-12-12, 주피터 지시 "진행하십시오").
 * 세무·회계: 부록 A(서류 카탈로그, 약 63KB) — 서류 작성은 서류 작성 화면(SP_tax-accounting-tax/accounting-assistant)에서 한다.
 * 병원: STEP W(서류 작성 트랙). 빠진 자리에 안내 한 단락을 남긴다.
 */
export const TAX_ACCOUNTING_CONSULT_NOTE = '## 부록 A — 문서 카탈로그 (상담 화면에서는 제공하지 않음)\n개별 서류의 작성 규칙은 이 상담 화면에서 다루지 않는다. 서류 작성 요청이 오면 서류 작성 화면(세무·회계 → 서류 작성하기)에서 작성하도록 한 줄로 안내하고, 이 화면에서는 상담·쟁점 정리·STEP L·T를 진행한다.\n';
export const HOSPITAL_CONSULT_NOTE = '## STEP W (상담 화면에서는 제공하지 않음)\n서류 작성 트랙은 이 상담 화면에서 하지 않는다. 서류 작성 요청이 오면 서류 작성 화면(병원·의원 → 서류 작성하기)에서 작성하도록 한 줄로 안내하고, 이 화면에서는 상담과 STEP X(진단 후보 정리)를 진행한다.\n';
function replaceH2(text, re, note) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.split('\n');
  const r = findSections(lines, 2, l => re.test(l));
  if (!r.length) return text;
  const body = lines.map((l, k) => (k === r[0][0] ? note : l));
  return removeRanges(body, [[r[0][0] + 1, r[0][1]], ...r.slice(1)]);
}
export const TAX_ACCOUNTING_SPLIT_NOTE = { saving: '## STEP L (field=saving 화면에서는 제공하지 않음)\n사업자·사무소 연동은 이 화면에서 하지 않는다. 그런 요청이 오면 field 없는 세무·회계 상담 화면에서 하도록 한 줄로 안내한다.\n', business: '## STEP T (이 화면에서는 제공하지 않음)\n절세 최적화 트랙은 field=saving 화면에서 진행하도록 한 줄로 안내한다.\n' };
export function trimTaxAccountingConsult(text, field) {
  const saving = field === 'saving';
  return replaceH2(replaceH2(text, /^## 부록 A /, TAX_ACCOUNTING_CONSULT_NOTE), saving ? /^## STEP L / : /^## STEP T /, saving ? TAX_ACCOUNTING_SPLIT_NOTE.saving : TAX_ACCOUNTING_SPLIT_NOTE.business);
}
export function trimHospitalConsult(text) {
  return replaceH2(replaceH2(replaceH2(text, /^## STEP C /, '## STEP C (상담 화면에서는 제공하지 않음)\n서류 작성·검증은 서류 작성 화면에서 한다. 이 화면에서는 상담과 STEP X를 진행한다.\n'), /^## STEP W /, HOSPITAL_CONSULT_NOTE), /^## 부록 A /, '## 부록 A — 문서 카탈로그 (상담 화면에서는 제공하지 않음)\n개별 서류의 작성 규칙은 이 상담 화면에서 다루지 않는다. 서류 작성 요청이 오면 서류 작성 화면(병원·의원 → 서류 작성하기)에서 작성하도록 한 줄로 안내한다.\n');
}

/**
 * 기능 분할(2026-12-12, 주피터 지시: "90K가 넘는 SP는 기능을 둘 이상으로 분할"). 한 SP를 화면 주소의 `field` 값에 따라 둘로 쓴다.
 * 서류 작성(docWrite) 모드의 부록 A(서류 카탈로그)를 A-n 번호 구간으로 나눠 해당 구간만 싣는다. 첫 항목이 기본값이다.
 * 빠진 구간의 서류 요청은 작성하지 않고 해당 화면(field)으로 한 줄 안내한다. 기능은 어느 한 분할에 반드시 남는다.
 */
export const FIELD_SPLITS = {
  'SP_hospital-assistant': {
    doctor: { keep: n => n <= 9, label: '의사 서류(부록 A-1~A-9)' },
    staff: { keep: n => n >= 10, label: '간호·원무 서류(부록 A-10~A-20)' },
  },
  'SP_administrative-scrivener-assistant': {
    civil: { keep: n => n <= 5, label: '민원·신고·처분 대응·가족관계·출입국 서류(부록 A-1~A-5)' },
    contract: { keep: n => n >= 6 && n <= 10, label: '계약·권리관계·건설·영업 인허가 서류(부록 A-6~A-10)' },
    permit: { keep: n => n >= 11 && n <= 19, label: '환경·교육·교통·농림·법인·조달·복지·공익신고·번역 서류(부록 A-11~A-19)' },
    etc: { keep: n => n >= 20, label: '해사·사무 부수·경계 영역 서류(부록 A-20~A-22)' },
  },
  'SP_tax-accounting-tax-assistant': {
    tax: { keep: n => n <= 6, label: '세무 서류 1(부록 A-1~A-6)' },
    tax2: { keep: n => n >= 7, label: '세무 서류 2(부록 A-7~A-19)' },
  },
  'SP_judicial-scrivener-assistant': {
    registry: { keep: n => n <= 5, label: '등기·공탁·경매·파산 서류(부록 A-1~A-5)' },
    court: { keep: n => n >= 6, label: '민사보전·소송·가사·형사·기타 서류(부록 A-6~A-12)' },
  },
};

/**
 * 서류 이름으로 기능 분할을 고른다(2026-12-12). 호스트가 화면 주소에 `doc=<서류 이름>`만 넘기면 `field` 없이도 맞는 분할이 실린다.
 * 부록 A의 `### A-n.` 제목과 표의 첫 칸(문서종류)을 서류 이름과 견주어 가장 잘 맞는 A-n을 찾는다.
 */
const _norm = v => String(v || '').replace(/\([^)]*\)|（[^）]*）/g, '').replace(/[\s·ㆍ,./\-_·]/g, '').toLowerCase();
export function docAreaNumber(text, doc) {
  const d = _norm(doc);
  if (!d || d.length < 2 || typeof text !== 'string') return null;
  const lines = text.split('\n');
  let n = null, fence = false, best = null, bestScore = 0;
  const toks = String(doc).split(/[\s·,/]+/).map(_norm).filter(t => t.length >= 2);
  const score = (name, w) => {
    const a = _norm(name); if (a.length < 2) return 0;
    if ((a.includes(d)) || (a.length >= 3 && d.includes(a))) return Math.min(a.length, d.length) * w;
    let b = 0; for (const t of toks) if (Math.min(a.length, t.length) >= 3 && (a.includes(t) || t.includes(a))) b = Math.max(b, Math.min(a.length, t.length));
    return b * w * 0.5;   // 낱말 단위 부분 일치는 절반 점수
  };
  for (const l of lines) {
    if (FENCE.test(l)) fence = !fence;
    if (fence) continue;
    const h = /^### A-(\d+)\. (.*)$/.exec(l);
    if (h) { n = Number(h[1]); const sc = score(h[2].replace(/[(（].*$/, ''), 1); if (sc > bestScore) { bestScore = sc; best = n; } continue; }
    if (/^#{1,3} /.test(l)) { n = null; continue; }
    if (n != null && /^\|/.test(l) && !/^\|[\s|:-]+$/.test(l)) {
      const cell = l.split('|')[1] || '';
      for (const nm of cell.split(/[·/]|,/)) { const sc = score(nm, 2); if (sc > bestScore) { bestScore = sc; best = n; } }
      const sc = score(cell, 2); if (sc > bestScore) { bestScore = sc; best = n; }
    }
  }
  return best;
}
export function trimByField(text, manifestKey, field, doc) {
  const spec = FIELD_SPLITS[manifestKey];
  if (typeof text !== 'string' || !text || !spec) return text;
  const names = Object.keys(spec);
  let f = names.includes(field) ? field : null;
  if (!f && doc) { const n = docAreaNumber(text, doc); if (n != null) f = names.find(k => spec[k].keep(n)) || null; }
  if (!f) f = names[0];
  const lines = text.split('\n');
  const r = findSections(lines, 3, l => { const m = /^### A-(\d+)\. /.exec(l); return !!m && !spec[f].keep(Number(m[1])); });
  if (!r.length) return text;
  const others = names.filter(n => n !== f).map(n => `${spec[n].label}는 field=${n} 화면`).join(', ');
  const note = `\n> **기능 분할본(2026-12-12)**: 이 SP는 ${spec[f].label}만 다룬다. 다른 서류 요청이 오면 작성하지 않고 "${others}에서 작성하세요"로 한 줄 안내한다.\n`;
  return insertAfterFirst(removeRanges(lines, r), /^## 부록 A /, note);
}
function insertAfterFirst(text, re, note) {
  const lines = text.split('\n');
  const i = lines.findIndex(l => re.test(l));
  if (i < 0) return text;
  lines.splice(i + 1, 0, note);
  return lines.join('\n');
}

/**
 * 변리사 보조 SP(SP_patent-attorney-assistant) 서류 작성 모드의 기능 분할: 기본은 출원 서류(부록 A)만, field=invention이면 발명 출원 트랙(STEP T)만.
 */
export function trimPatentAttorneyField(text, field) {
  if (typeof text !== 'string' || !text) return text;
  const lines = text.split('\n');
  const invention = field === 'invention';
  const r = findSections(lines, 2, l => (invention ? /^## 부록 [AB] / : /^## STEP T /).test(l));
  if (!r.length) return text;
  const note = invention
    ? '\n> **기능 분할본(2026-12-12)**: 이 SP는 발명 출원 트랙(STEP T)만 다룬다. 개별 출원·심사 서류는 field 없는 변리사 서류 작성 화면에서 작성하도록 한 줄 안내한다.\n'
    : '\n> **기능 분할본(2026-12-12)**: 이 SP는 개별 출원·심사 서류(부록 A)만 다룬다. 신규 발명의 출원 준비 전 과정(STEP T)은 field=invention 화면에서 진행하도록 한 줄 안내한다.\n';
  const body = removeRanges(lines, r);
  return insertAfterFirst(body, /^# /, note);
}

/**
 * 변호사 상위 SP(SP_lawyer)를 세부분야(lawyer-*)의 조상으로 실을 때 STEP R-1v(세부분야 자문 호출, 약 8KB)를 뺀다(2026-12-12, 주피터 지시: 90K 이상 분할·축소).
 * R-1v는 상위 변호사 페르소나가 세부분야 SP를 부르는 절차라 세부분야 대화에서는 쓰이지 않는다. 변호사 상위 화면 자체에는 그대로 실린다.
 */
export const LAWYER_ANCESTOR_NOTE = '## STEP R-1v (세부분야 화면에서는 제공하지 않음)\n세부분야 자문 호출은 변호사 상위 화면의 절차이며 이 화면에서는 하지 않는다.\n';
export function trimLawyerConsult(text) { return replaceH2(text, /^## 행동 예시 /, '## 행동 예시 (상담 화면에서는 생략)\n위 STEP 규칙을 그대로 적용한다.\n'); }
export function trimLawyerAncestor(text) { return replaceH2(text, /^## STEP R-1v /, LAWYER_ANCESTOR_NOTE); }

/** 직역 키 체인(자기 자신 + 조상)에 변리사 계열이 있는가 */
export function isIpChain(chainKeys) {
  return Array.isArray(chainKeys) && chainKeys.some(k => typeof k === 'string' && /^(?:SP_)?patent-attorney(?:-|$)/.test(k));
}

/** def 자신과 조상의 key 목록(순환·과잉 방지: 최대 6단) */
export function chainKeysOf(def, registry) {
  const keys = [];
  const seen = new Set();
  let cur = def;
  for (let i = 0; cur && i < 6; i++) {
    if (seen.has(cur.key)) break;
    seen.add(cur.key);
    keys.push(cur.key);
    cur = cur.parentKey ? registry?.[cur.parentKey] : null;
  }
  return keys;
}

/** 주소의 sp_full=1 또는 localStorage 'sp_full'='1'이면 전체 원문을 쓴다. */
export function measureFull(g = globalThis) {
  try {
    if (/[?&]sp_full=1(?:&|$)/.test(g?.location?.search || '')) return true;
  } catch { /* 주소를 못 읽으면 무시 */ }
  try {
    if (g?.localStorage?.getItem('sp_full') === '1') return true;
  } catch { /* 저장소를 못 읽으면 무시 */ }
  return false;
}

/**
 * 매니페스트 키별로 알맞은 절 제거를 적용한다. 다른 키는 그대로 돌려준다.
 * ctx: { orchestration?: boolean, ip?: boolean, full?: boolean }
 */
export function applySpModules(manifestKey, text, ctx = {}) {
  if (ctx.full) return text;
  if (manifestKey === 'SP_common_guardrails') return trimGuardrails(text, ctx);
  if (manifestKey === 'SP_DOC_FORM') return trimDocForm(text, ctx);
  if (manifestKey === 'UNIVERSAL-common') return trimUniversalCommon(text);
  if (manifestKey === 'UNIVERSAL-INTEGRITY') return trimIntegrity(text);
  if (manifestKey === 'SP_EXPERT_BASE') return trimExpertBase(text, ctx);
  if (manifestKey === 'SP_tax-accounting-assistant' && ctx.docWrite) return trimTaxAccountingDocWrite(text);
  if (ctx.ancestor && manifestKey === 'SP_lawyer') return trimLawyerAncestor(text);
  if (ctx.consult && manifestKey === 'SP_lawyer') return trimLawyerConsult(text);
  if (ctx.docWrite && FIELD_SPLITS[manifestKey]) return trimByField(text, manifestKey, ctx.field, ctx.doc);
  if (ctx.docWrite && manifestKey === 'SP_patent-attorney-assistant') return trimPatentAttorneyField(text, ctx.field);
  if (manifestKey === 'SP_tax-accounting' && ctx.consult) return trimTaxAccountingConsult(text, ctx.field);
  if (manifestKey === 'SP_hospital' && ctx.consult) return trimHospitalConsult(text);
  return text;
}
