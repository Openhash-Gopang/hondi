// src/worker/test-quota.js — 무료 이용 기간(전화번호 본인 인증 후) 판정
//
// 정책(2026-11-06, 주피터 지시 — 이전의 "테스트 계정 500원" 정책을 바꿈):
//   · 모든 사용자(유료·무료 불문)는 전화번호 본인 인증을 마친 시점부터 무료 이용이 시작된다.
//   · 무료 이용은 AI 사용 비용(AI 사용 원가) 1,000원을 다 쓰거나 인증 후 30일(720시간)이 지나는 것 중 먼저 오는 때 끝난다.
//   · 끝난 뒤: 테스트 계정은 사용이 중단되고(유료 회원 전환 안내), 정식 계정은 GDC 잔액으로 계속 쓴다(워커가 판단).
//   · [무료 플랜 삭제 2026-11-14] 무료 기간이 끝난 뒤 이어 쓰는 "무료 플랜"(10원 소진마다 5시간 쉼)은 없앴다. 이제 무료 기간 뒤에는 유료 플랜이나 GDC 결제로 이어진다.
//   · [유료 플랜 — 2026-12-01 주피터 지시: 순수 종량제] 플랜 입금은 할인된 값으로 사 두는 AI 사용 잔액이다. 입금할 때마다
//     포함 사용량(결제한 공급가액의 절반 — AI 사용 원가 기준, state.inc_krw)을 잔액(state.credit_krw)에 더한다. 남은 잔액은 기간과
//     관계없이 이월되며, 다 쓰면 멈추지 않고 바로 GDC 잔액에서 사용분만큼 차감한다("추가 사용량" 설정·월 한도는 없앴다).
//     30일 기간(paid_until)은 플랜 가입 상태(1:1 대화 Openhash 등)에만 쓴다.
//     [2026-12-01 추가] 잔액은 입금분(state.lots)별로 보관한다. GDC 와 같이 입금일부터 3년까지 유효하고 먼저 입금한 것부터 쓴다.
//     환불은 이월된 이전 입금분을 포함해 입금분마다 "낸 금액 × 남은 사용량 ÷ 받은 사용량"이다(유효기간이 지난 것은 제외).
//     관리자 지정·옛 기록의 등급 기본값은 env PLAN_INCLUDED_KRW(JSON, 예 {"p10":5000,"p100":50000,"p200":100000})로 바꾼다.
//   · 차단돼도 정식 아이디로 전환(데이터 이동)과 한도 조회는 계속 허용한다.
//   · 한도·시간은 환경 변수 FREE_TRIAL_KRW(기본 1000)·FREE_TRIAL_HOURS(기본 720)로 바꿀 수 있다.
//     (옛 변수 TEST_QUOTA_KRW·TEST_GRACE_HOURS는 더 이상 읽지 않는다 — 클라우드플레어에 남아 있어도 무시된다.)
//
// KV만 주입받는 순수 모듈이다(worker.js 밖에서도 단위 시험 가능).
//   키: hondi:test_quota:<guid> → { spent_krw, started_at(ms), exceeded_at(ms|null), recent[] }
//   ⚠ KV는 원자적이지 않다 — 동시에 여러 호출이 겹치면 합계가 조금 덜 쌓일 수 있고(한도가 약간
//     늦게 걸리는 쪽으로만 틀린다), 같은 키에 초당 1회를 넘는 쓰기는 거부될 수 있어 쓰기 실패는 무시한다.

export const FREE_TRIAL_DEFAULT_KRW = 1000;   // 2026-11-15(주피터 지시): 모든 가입자의 무료 한도를 1,000원으로 일괄 변경(500 → 1000). 한도는 계정별로 저장하지 않고 이 값을 매번 읽으므로 기존 가입자에게도 바로 적용된다.
export const FREE_TRIAL_DEFAULT_HOURS = 720;   // 2026-11-17(주피터 지시): 모든 가입자의 무료 이용 기간을 30일(720시간)로 변경(24 → 48 → 72시간 → 30일). 시작 시각만 계정에 저장하고 길이는 이 값을 매번 읽으므로 기존 가입자에게도 적용된다.
export const PLAN_DEFAULT_INCLUDED_KRW = { p1: 0, p10: 5000, p50: 25000, p100: 50000, p200: 100000 };
export const STORAGE_TIER = 'p1';    // Openhash+대용량 저장(1GB당 월 $1, 준비 중). AI 사용량은 포함하지 않는다(AI 는 자유 충전과 같이 GDC 에서 차감). 메신저는 무료다.
export const PLAN_PERIOD_DAYS = 30;
export const TEST_QUOTA_DEFAULT_KRW = FREE_TRIAL_DEFAULT_KRW;   // 옛 이름(호환)

const keyOf = (guid) => `hondi:test_quota:${guid}`;

// 2026-11-19(주피터 지시) — 계정별 추가 무료 한도. 전체 공통 한도(cfg.limitKrw)에 계정에 저장된 bonus_krw 를 더한다.
// GDC 를 발행·지급하는 것이 아니라 무료로 쓸 수 있는 AI 사용 비용 한도만 늘린다. 무료 이용 기간(30일)은 그대로다.
export const limitOf = (state, cfg) => cfg.limitKrw + Math.max(0, Number(state && state.bonus_krw) || 0);

export function quotaConfig(env) {
  const lim = Number(env && env.FREE_TRIAL_KRW);
  const hrs = Number(env && env.FREE_TRIAL_HOURS);
  const h = hrs > 0 ? hrs : FREE_TRIAL_DEFAULT_HOURS;
  let inc = PLAN_DEFAULT_INCLUDED_KRW;
  try { const j = env && env.PLAN_INCLUDED_KRW ? JSON.parse(env.PLAN_INCLUDED_KRW) : null; if (j && typeof j === 'object') inc = { ...inc, ...j }; } catch (e) { /* 잘못된 JSON이면 기본값 */ }
  return { included: inc, periodMs: PLAN_PERIOD_DAYS * 86400000, limitKrw: lim > 0 ? lim : FREE_TRIAL_DEFAULT_KRW, freeHours: h, freeMs: h * 3600 * 1000, graceHours: 0, graceMs: 0 };
}

export function paidActive(state, now) { return !!(state && state.tier && Number(state.paid_until) > now); }

const round2 = (n) => Math.round(n * 100) / 100;

export const CREDIT_VALID_YEARS = 3;                     // GDC 와 같은 유효기간(최장 3년)
export function creditExpiry(at) { const d = new Date(at); d.setUTCFullYear(d.getUTCFullYear() + CREDIT_VALID_YEARS); return d.getTime(); }
const round4 = (n) => Math.round(n * 10000) / 10000;

// 입금분(lots)이 없는 옛 기록의 남은 잔액. credit_krw 가 있으면 그 값, 30일마다 다시 채우던 기록은 여기서 환산한다:
//   이용 중이면 이번 기간의 남은 양 + 이미 입금해 둔 다음 기간들, 기간이 끝났으면 입금으로 적용한 마지막 기간의 남은 양.
function legacyCredit(state, now, cfg) {
  if (!state) return 0;
  if (state.credit_krw !== undefined) return Math.max(0, Number(state.credit_krw) || 0);
  if (!state.tier || state.tier === STORAGE_TIER) return 0;
  const active = paidActive(state, now), paidInc = Number(state.inc_krw) > 0 ? Number(state.inc_krw) : 0;
  const inc = paidInc || (Number(cfg.included[state.tier]) || 0);
  if (!active && !paidInc) return 0;                       // 끝난 관리자 지정분(입금 없음)은 되살리지 않는다
  const used = Number(state.inc_used) || 0, until = Number(state.paid_until) || 0;
  const ps = Number(state.period_start) || now, len = cfg.periodMs;
  const at = active ? now : until - 1;
  const n = Math.max(0, Math.floor((at - ps) / len));
  let left = Math.max(0, inc - (n === 0 ? used : 0));
  if (active) left += inc * Math.max(0, Math.round((until - (ps + (n + 1) * len)) / len));
  return round2(left);
}
// 입금분 목록(먼저 입금한 순). 한 입금분 = { at, exp, granted, left, paid }. paid 는 낸 금액(원, 부가세 포함) — 모르면 null, 관리자 지정분은 0.
function lotsOf(state, now, cfg) {
  if (!state) return [];
  if (Array.isArray(state.lots)) return state.lots;
  const left = legacyCredit(state, now, cfg);
  if (!(left > 0)) return [];
  const at = Number(state.credit_since) || Number(state.period_start) || now;
  return [{ at, exp: creditExpiry(at), granted: Math.max(left, Number(state.credit_base) || Number(state.inc_krw) || 0), left, paid: null }];
}
const liveLots = (state, now, cfg) => lotsOf(state, now, cfg).filter(l => l.exp > now && l.left > 0);
export function creditOf(state, now, cfg) { return round4(liveLots(state, now, cfg).reduce((s, l) => s + l.left, 0)); }
// 남은 사용량이 있는데 유효기간이 지난 양 — "마지막 입금 뒤 사용분"에 섞이지 않게 기준값에서 뺀다
const expiredLeft = (state, now, cfg) => lotsOf(state, now, cfg).reduce((s, l) => s + (l.exp <= now ? l.left : 0), 0);
export function lotRefundKrw(l) { return l.paid === null || l.paid === undefined ? null : (l.granted > 0 ? Math.floor(l.paid * Math.min(1, l.left / l.granted)) : 0); }

// 옛 기록을 입금분 방식으로 바꾸고, 다 쓴 것·유효기간이 지난 것은 지운다(저장하기 전에 부른다)
function toCredit(st, now, cfg) {
  const lots = lotsOf(st, now, cfg), gone = expiredLeft(st, now, cfg);
  if (!Array.isArray(st.lots)) {
    st.credit_base = lots.length ? lots[0].granted : 0;
    st.credit_since = lots.length ? lots[0].at : (Number(st.period_start) || now);
  } else if (gone > 0) st.credit_base = Math.max(0, round4((Number(st.credit_base) || 0) - gone));
  st.lots = lots.filter(l => l.exp > now && l.left > 0);
  delete st.credit_krw; delete st.inc_used; delete st.extra_used; delete st.extra_on; delete st.extra_limit_krw; delete st.period_start;
  return st;
}

// 저장된 상태 → 판정(순수 함수). phase: 'paid'(플랜 잔액에서 사용) | 'payg'(GDC 에서 차감). 멈춤 상태는 없다.
export function evaluate(state, now, cfg) {
  const active = paidActive(state, now), left = creditOf(state, now, cfg);
  // 2026-11-30(주피터 지시): 무료 플랜·무료 체험 삭제. 플랜 잔액이 없으면 사용한 만큼 GDC(자유 충전)에서 차감한다.
  if (!active && !(left > 0)) return { status: 'active', phase: 'payg', plan: null, openhash: false, ended_reason: null };   // 무료 대화에는 Openhash 를 적용하지 않는다
  const lots = liveLots(state, now, cfg);
  const stored = Array.isArray(state.lots) ? (Number(state.credit_base) || 0) - expiredLeft(state, now, cfg) : (lots.length ? lots[0].granted : 0);
  const base = Math.max(left, stored);
  const since = Number(state.credit_since) || Number(state.period_start) || 0;
  const iso = (ms) => new Date(ms).toISOString();
  return { status: 'active', phase: left > 0 ? 'paid' : 'payg', plan: active ? state.tier : null, tier: active ? state.tier : null,
    openhash: active, paid_until: active ? iso(Number(state.paid_until)) : null,   // Openhash 는 플랜 가입 기간의 1:1 대화에 적용
    credit_krw: round2(left), included_krw: round2(base), used_krw: round2(base - left),
    credit_since: since ? iso(since) : null, credit_expires_at: lots.length ? iso(Math.min(...lots.map(l => l.exp))) : null,   // 가장 먼저 만료되는 입금분
    refund_krw: lots.reduce((s, l) => s + (lotRefundKrw(l) || 0), 0), refund_needs_check: lots.some(l => lotRefundKrw(l) === null),
    lots: lots.map(l => ({ deposited_at: iso(l.at), expires_at: iso(l.exp), granted_krw: round2(l.granted), left_krw: round2(l.left), paid_krw: l.paid, refund_krw: lotRefundKrw(l) })),
    ended_reason: null };
}

async function readRaw(kv, guid) {
  if (!kv) return null;
  try {
    const t = await kv.get(keyOf(guid));
    return t ? JSON.parse(t) : null;
  } catch (e) { return null; }
}
async function writeRaw(kv, guid, state) {
  if (!kv) return;
  try { await kv.put(keyOf(guid), JSON.stringify(state)); } catch (e) { /* 쓰기 한도·일시 오류는 무시 — 위 주석 */ }
}

// 무료 이용 시작(전화번호 본인 인증 직후). 이미 시작했으면 아무것도 바꾸지 않는다(다시 인증해도 24시간이 새로 시작되지 않는다).
export async function startFree(kv, guid, now) {
  if (!kv || !guid) return null;
  const st = await readRaw(kv, guid);
  if (st && Number(st.started_at)) return st;
  const next = st || { spent_krw: 0, exceeded_at: null };
  next.started_at = now;
  await writeRaw(kv, guid, next);
  return next;
}

// 무료 이용 기간 다시 시작(관리자): 사용액·플랜·유료·추가 사용량 기록을 지우고 지금부터 새로 센다.
export async function resetFree(kv, guid, now) {
  if (!kv || !guid) return null;
  const next = { spent_krw: 0, exceeded_at: null, started_at: now };
  await writeRaw(kv, guid, next);
  return next;
}

// 플랜 선택. 2026-11-14(주피터 지시)부터 요금제에서 무료 플랜을 없앴다 — 'free'를 줘도 플랜 없음으로 처리한다(옛 기록의 plan:'free'는 무시되어 무료 기간이 끝나면 일반 정식 계정처럼 GDC 결제로 이어진다).
export async function setPlan(kv, guid, plan, now) {
  if (!kv || !guid) return null;
  const st = (await readRaw(kv, guid)) || { spent_krw: 0, exceeded_at: null };
  if (!Number(st.started_at)) st.started_at = now;
  delete st.plan; delete st.fp_spent; delete st.fp_exhausted_at;
  await writeRaw(kv, guid, st);
  return st;
}

// 유료 플랜 지정(입금 확인 또는 관리자). tier 가 null 이면 해제하고 잔액도 없앤다(관리자 정정·환불).
//   입금(includedKrw > 0)이면 그만큼 잔액에 더한다. 금액 없이 지정(관리자)하면 새로 가입시킬 때만 등급 기본값을 더하고, 기간 연장에는 더하지 않는다.
export async function setPaid(kv, guid, tier, paidUntil, now, includedKrw, cfg = quotaConfig({}), paidKrw = null) {
  if (!kv || !guid) return null;
  const st = (await readRaw(kv, guid)) || { spent_krw: 0, exceeded_at: null };
  if (!Number(st.started_at)) st.started_at = now;
  toCredit(st, now, cfg);
  if (!tier) { delete st.tier; delete st.paid_until; delete st.inc_krw; st.lots = []; st.credit_base = 0; }
  else {
    const renew = paidActive(st, now) && st.tier === tier;
    if (st.tier !== tier) delete st.inc_krw;
    const paid = Number(includedKrw) > 0 ? Math.floor(Number(includedKrw)) : 0;
    if (paid) st.inc_krw = paid;
    const grant = tier === STORAGE_TIER ? 0 : (paid || (renew ? 0 : Number(cfg.included[tier]) || 0));
    if (grant > 0) {
      const paidMoney = paid ? (Number(paidKrw) > 0 ? Math.floor(Number(paidKrw)) : null) : 0;   // 금액 없는 관리자 지정분은 환불액 0
      st.lots.push({ at: now, exp: creditExpiry(now), granted: grant, left: grant, paid: paidMoney });
      st.credit_base = creditOf(st, now, cfg); st.credit_since = now;
    }
    st.tier = tier; st.paid_until = paidUntil;
  }
  await writeRaw(kv, guid, st);
  return st;
}

// 사용분을 플랜 잔액에서 뺀다. 돌려주는 값 covered = 잔액으로 처리한 원가(0 ~ krw). 모자라는 부분은 호출한 쪽이 GDC 에서 차감한다.
//   allOrNothing: 정액 요금은 잔액이 요금 전액 이상일 때만 잔액에서 처리한다.
//   dedupKey(정산 키): 같은 정산을 다시 실행하면 잔액을 또 빼지 않고 처음 결과를 돌려준다.
export async function consumeCredit(kv, guid, krw, now, cfg, dedupKey = null, allOrNothing = false) {
  const want = Number(krw);
  if (!kv || !guid || !(want > 0)) return 0;
  const st = await readRaw(kv, guid);
  if (!st) return 0;
  if (dedupKey) {
    const hit = (Array.isArray(st.credit_recent) ? st.credit_recent : []).find(x => x[0] === dedupKey);
    if (hit) return hit[1];
  }
  const left = creditOf(st, now, cfg);
  if (!(left > 0) || (allOrNothing && left < want)) return 0;
  toCredit(st, now, cfg);
  const covered = Math.min(left, want);
  let need = covered;
  for (const l of st.lots) {                     // 선입선출: 먼저 입금한 것부터
    const take = Math.min(l.left, need);
    l.left = round4(l.left - take); need -= take;
    if (l.left < 0.005) l.left = 0;
    if (!(need > 0)) break;
  }
  st.lots = st.lots.filter(l => l.left > 0);
  if (dedupKey) st.credit_recent = (Array.isArray(st.credit_recent) ? st.credit_recent : []).concat([[dedupKey, covered]]).slice(-30);
  await writeRaw(kv, guid, st);
  return covered;
}

// 읽기 전용 판정(쓰기 없음) — 관리자 시험 실행(dry-run)용. 저장된 상태가 없으면 null.
export async function peek(kv, guid, now, cfg) {
  const st = await readRaw(kv, guid);
  return st ? evaluate(st, now, cfg) : null;
}

// 추가 무료 한도 지급(관리자). tag 는 지급 건의 이름 — 같은 tag 는 계정당 한 번만 반영된다(여러 번 호출해도 안전).
// 한도가 늘어 다시 쓸 수 있게 되면 이전에 기록된 초과 시각을 지운다. 무료 기간(started_at)은 건드리지 않는다.
export async function addBonus(kv, guid, krw, tag, now, cfg) {
  const add = Math.floor(Number(krw));
  if (!kv || !guid || !tag || !(add > 0)) return { applied: false, reason: 'BAD_INPUT' };
  const st = (await readRaw(kv, guid)) || { spent_krw: 0, exceeded_at: null };
  const tags = Array.isArray(st.bonus_tags) ? st.bonus_tags : [];
  if (tags.includes(tag)) return { applied: false, reason: 'ALREADY', status: evaluate(st, now, cfg) };
  st.bonus_krw = (Number(st.bonus_krw) || 0) + add;
  st.bonus_tags = tags.concat(tag).slice(-20);
  if ((Number(st.spent_krw) || 0) < limitOf(st, cfg)) st.exceeded_at = null;
  await writeRaw(kv, guid, st);
  return { applied: true, status: evaluate(st, now, cfg) };
}

// 현재 상태 조회. 시작 시각이 없으면(이 정책 이전부터 쓰던 계정 등) 지금을 시작 시각으로 기록한다.
export async function getStatus(kv, guid, now, cfg) {
  const st = (await readRaw(kv, guid)) || { spent_krw: 0, exceeded_at: null };
  if (!Number(st.started_at)) {
    st.started_at = now;
    if (Number(st.spent_krw) >= limitOf(st, cfg) && !st.exceeded_at) st.exceeded_at = now;
    await writeRaw(kv, guid, st);
  }
  return evaluate(st, now, cfg);
}

// 사용분 누적. krw ≤ 0 이거나 KV가 없으면 아무것도 하지 않는다(차단하지 않는 쪽으로 실패).
// dedupKey(정산 키)를 주면, 같은 키는 한 번만 센다 — 최근 키 30개를 같은 KV 항목에 같이 저장해
// KV 호출을 늘리지 않는다(무료 플랜은 요청당 하위 요청이 50개까지라 호출 수가 중요하다).
export async function addSpend(kv, guid, krw, now, cfg, dedupKey = null) {
  const add = Number(krw);
  if (!kv || !(add > 0)) return null;
  const st = (await readRaw(kv, guid)) || { spent_krw: 0, exceeded_at: null };
  if (!Number(st.started_at)) st.started_at = now;
  if (dedupKey) {
    const recent = Array.isArray(st.recent) ? st.recent : [];
    if (recent.includes(dedupKey)) return evaluate(st, now, cfg);   // 이미 센 건 — 쓰기도 하지 않는다
    recent.push(dedupKey);
    st.recent = recent.slice(-30);
  }
  st.spent_krw = (Number(st.spent_krw) || 0) + add;
  if (st.spent_krw >= limitOf(st, cfg) && !st.exceeded_at) st.exceeded_at = now;
  await writeRaw(kv, guid, st);
  return evaluate(st, now, cfg);
}

export function blockedMessage(ev) {
  const why = ev && ev.ended_reason === 'time' ? `무료 이용 기간(${ev.free_hours}시간)이 끝났습니다.` : `무료 한도(AI 사용 비용 ${ev.limit_krw}원)를 모두 사용했습니다.`;
  return `${why} 유료 회원으로 전환하려면 먼저 정식 아이디로 로그인하거나 새로 만든 뒤, 테스트 데이터를 옮겨 계속 이용해 주세요.`;
}
