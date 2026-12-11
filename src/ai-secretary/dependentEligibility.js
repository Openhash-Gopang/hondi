// 건강보험 직장가입자 피부양자 자격 유지 여부 판단 (참고용 초안 — 확정은 국민건강보험공단).
// 기준 근거: 국민건강보험법 시행규칙 [별표 1의2](소득 및 재산요건) 와 공단 안내(2026-12-11 웹 확인, 2차 자료 다수 교차).
// 금액·비율이 바뀌면 RULES 만 고친다. 확인이 약한 가장자리(이자·배당 1천만 원 제외, 농어업 사업소득 예외)는 판정에 반영하되 notes 에 "확인 필요"로 남긴다.
// 이 모듈은 순수 함수다: 입력은 사용자가 승인해 건네준 값뿐이고, 저장·전송을 하지 않는다.

export const RULES = Object.freeze({
  asOf: '2026-12-11',
  sourceNote: '국민건강보험법 시행규칙 별표 1의2 및 공단 안내. 법령·기준은 개정될 수 있어 공단 확인이 필요하다.',
  incomeMax: 20_000_000,               // 소득 합계 연 2천만 원 이하
  businessUnregisteredMax: 5_000_000,  // 사업자등록 없는 사업소득: 연 500만 원 이하
  businessAgriMax: 10_000_000,         // 농업·어업·임업 사업소득 예외 한도(확인 필요)
  financialExcludeMax: 10_000_000,     // 이자·배당 합계가 이 금액 이하면 소득 합산에서 제외(확인 필요)
  propertyLow: 540_000_000,            // 재산세 과세표준 합계 5.4억 이하: 소득 요건만 충족하면 통과
  propertyHigh: 900_000_000,           // 9억 초과: 소득과 무관하게 상실
  incomeWhenPropertyMid: 10_000_000,   // 5.4억 초과 ~ 9억 이하: 소득 연 1천만 원 이하여야 유지
  propertySiblingMax: 180_000_000,     // 형제·자매: 1.8억 이하
});

export const REQUIRED_FIELDS = ['incomeTotal', 'propertyTaxBase'];
export const FIELD_LABEL = {
  incomeTotal: '연간 소득 합계(근로·연금·기타 포함, 원)',
  businessIncome: '사업소득(원)과 사업자등록 여부',
  interestDividend: '이자·배당소득 합계(원)',
  propertyTaxBase: '재산세 과세표준 합계(토지·건축물·주택 등, 원)',
  relationship: '직장가입자와의 관계(배우자·직계존비속 / 형제·자매)',
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const won = (n) => `${Math.round(n).toLocaleString('ko-KR')}원`;

/**
 * @param {{incomeTotal?:number, businessIncome?:{amount:number, registered:boolean, kind?:'general'|'agri'}, interestDividend?:number,
 *          propertyTaxBase?:number, relationship?:'lineal'|'sibling'}} d  incomeTotal 은 사업·이자·배당을 뺀 나머지 소득 합계가 아니라 "소득 전체 합계"를 원칙으로 하되,
 *   businessIncome·interestDividend 를 따로 주면 그 값을 소득 합계 판단에서 규칙대로 처리한다.
 * @returns {{verdict:'maintain'|'lose'|'needs_info', reasons:string[], missing:string[], notes:string[], disclaimer:string}}
 */
export function assessDependent(d = {}) {
  const R = RULES, reasons = [], notes = [], missing = [];
  for (const k of REQUIRED_FIELDS) if (!isNum(d[k])) missing.push(k);
  if (d.businessIncome != null && !(isNum(d.businessIncome.amount) && typeof d.businessIncome.registered === 'boolean')) missing.push('businessIncome');
  if (missing.length) return { verdict: 'needs_info', reasons: [], missing, notes: [], disclaimer: DISCLAIMER };

  // 이자·배당 1천만 원 이하는 소득 합산에서 제외(넘으면 전액 합산) — 확인 필요
  let income = d.incomeTotal;
  const fin = isNum(d.interestDividend) ? d.interestDividend : 0;
  if (fin > 0 && fin <= R.financialExcludeMax) { income = Math.max(0, income - fin); notes.push(`이자·배당 ${won(fin)}은 ${won(R.financialExcludeMax)} 이하라 소득 합산에서 뺐습니다(확인 필요).`); }

  const biz = d.businessIncome;
  if (biz && biz.amount > 0) {
    if (biz.registered) reasons.push(`사업자등록이 있는 사업소득 ${won(biz.amount)} — 사업소득이 있으면 상실 사유가 됩니다.`);
    else if (biz.kind === 'agri' && biz.amount <= R.businessAgriMax) notes.push(`농·어·임업 사업소득 ${won(biz.amount)}는 한도(${won(R.businessAgriMax)}) 이내입니다(확인 필요).`);
    else if (biz.amount > R.businessUnregisteredMax) reasons.push(`사업자등록 없는 사업소득 ${won(biz.amount)}이 ${won(R.businessUnregisteredMax)}를 넘습니다.`);
  }
  if (income > R.incomeMax) reasons.push(`연간 소득 합계 ${won(income)}이 ${won(R.incomeMax)}를 넘습니다.`);

  const p = d.propertyTaxBase;
  if (d.relationship === 'sibling' && p > R.propertySiblingMax) reasons.push(`형제·자매는 재산세 과세표준 ${won(R.propertySiblingMax)} 이하여야 하는데 ${won(p)}입니다.`);
  if (p > R.propertyHigh) reasons.push(`재산세 과세표준 합계 ${won(p)}이 ${won(R.propertyHigh)}를 넘으면 소득과 관계없이 상실됩니다.`);
  else if (p > R.propertyLow && income > R.incomeWhenPropertyMid) reasons.push(`재산세 과세표준 ${won(p)}이 ${won(R.propertyLow)}를 넘으면 소득이 연 ${won(R.incomeWhenPropertyMid)} 이하여야 하는데 ${won(income)}입니다.`);

  notes.push('소득·재산 외에 부양요건(관계, 직장가입자 본인이 부양하는지 등)과 장애인·국가유공자 예외는 이 판단에 넣지 않았습니다. 공단이 최종 판단합니다.');
  return { verdict: reasons.length ? 'lose' : 'maintain', reasons, missing: [], notes, disclaimer: DISCLAIMER };
}

export const DISCLAIMER = '참고용 판단입니다. 공식 서비스가 아니며, 자격 상실·취득은 국민건강보험공단이 확인해 처리합니다.';
