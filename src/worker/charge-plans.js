// src/worker/charge-plans.js — 필드 테스트 기간의 정액 입금 → 지급 GDC (순수 함수)
//
// 정책(2026-11-02, 주피터 지시):
//   · 필드 테스트 기간(2026년 12월 말까지)에는 연 100,000원을 정확히 입금하면 GDC 120,000(120,000T)을 지급한다.
//   · 월 10,000원 입금은 예외가 아니다 — 10,000T(1원 = 1T)로, 일반 입금과 같다. (2026-11-02 정정: 앞서 100,000으로 잘못 적었다.)
//   · 그 밖의 금액과 기간이 끝난 뒤에는 배율 없이 1원 = 1 GDC다(구간별 보너스 배율 ×1.6/×1.8/×2.0은 2026-11-02에 없앴다).
//   · "월/연"은 화면에 붙이는 이름일 뿐이다 — 지급된 GDC는 만료·기간 제한 없이 일반 잔액과 같이 쓴다(A안 유지).
//   · 금액은 1회 입금 건별로 정확히 일치할 때만 적용한다(분할 입금·초과 입금은 합산하지 않는다).

export const FIELD_TEST_END_MS = Date.parse('2027-01-01T00:00:00+09:00');   // 2026-12-31 24:00 KST 직전까지

// 2026-11-30(주피터 지시: 할인 삭제, GDC 는 원가의 2.5배): 연 100,000원 → 120,000 GDC 정액을 없앴다. 모든 금액이 1원 = 1 GDC다.
export const FIELD_TEST_PLANS = [];

// 해당 입금액이 필드 테스트 정액이면 지급 GDC, 아니면 null.
export function fieldTestPlanGdc(confirmedKrw, now = Date.now()) {
  if (!(Number(now) < FIELD_TEST_END_MS)) return null;
  const krw = Number(confirmedKrw);
  const plan = FIELD_TEST_PLANS.find(p => p.krw === krw);
  return plan ? plan.gdc : null;
}

// 입금 확정 금액 → 지급 GDC. 정액 예외가 아니면 1원 = 1 GDC(음수·숫자가 아닌 값은 0).
export function computeChargeGdc(confirmedKrw, now = Date.now()) {
  const planGdc = fieldTestPlanGdc(confirmedKrw, now);
  if (planGdc !== null) return planGdc;
  const krw = Number(confirmedKrw);
  return Number.isFinite(krw) && krw > 0 ? krw : 0;
}
