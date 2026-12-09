// 갱신 제안 제출자 제재 규칙(2026-12-10 확정안, 사용자가 "적절히 결정하라"고 위임)
//   단계: 경고(warn) → 정지(suspend, 30일) → 제명(expel, 영구). 제재는 사람(관리자)만 부과한다 — 검증 SP의 반려·보류만으로는 부과하지 않는다.
//   일반 사유: 경고 이력이 없으면 경고, 경고가 있으면 정지, 정지 이력이 있으면 제명.
//   중대 사유(증빙 위조·변조, 프롬프트 주입 시도, 타 기관·타인 사칭이 확인된 경우)는 바로 제명.
//   해제된(lifted) 제재는 단계 계산에서 뺀다. 이의 신청: 통지일부터 14일 이내, 제재 한 건당 1회, 관리자는 접수 후 14일 안에 처리한다.
//   이의 중에도 제재 효력은 유지하고, 해제로 결정하면 그때부터 풀린다.
export const KINDS = { warn: '경고', suspend: '정지', expel: '제명' };
export const SUSPEND_DAYS = 30;
export const APPEAL_DAYS = 14;
export const DECIDE_DAYS = 14;
export const DAY = 24 * 3600 * 1000;

const ts = (s) => { const t = Date.parse(String(s || '').replace(' ', 'T')); return Number.isFinite(t) ? t : NaN; };
export const fmt = (ms) => new Date(ms).toISOString().replace('T', ' ');

// 다음에 부과할 단계
export function nextKind(history = [], grave = false) {
  if (grave) return 'expel';
  const live = history.filter((s) => s.status !== 'lifted');
  if (live.some((s) => s.kind === 'suspend' || s.kind === 'expel')) return 'expel';
  if (live.some((s) => s.kind === 'warn')) return 'suspend';
  return 'warn';
}
// 지금 제출을 막는 제재(없으면 null)
export function activeBlock(list = [], nowMs = Date.now()) {
  for (const s of list) {
    if (s.status === 'lifted') continue;
    if (s.kind === 'expel') return s;
    if (s.kind === 'suspend') { const e = ts(s.ends_at); if (!Number.isFinite(e) || e > nowMs) return s; }
  }
  return null;
}
export function buildSanction({ by, kind, reason, proposal_id = '', nowMs = Date.now() }) {
  return {
    by, kind, reason: String(reason || '').slice(0, 500), proposal_id, status: 'active',
    starts_at: fmt(nowMs), ends_at: kind === 'suspend' ? fmt(nowMs + SUSPEND_DAYS * DAY) : '',
    appeal_deadline: fmt(nowMs + APPEAL_DAYS * DAY), appeal_result: '',
  };
}
export function canAppeal(s, nowMs = Date.now()) {
  if (!s || s.status === 'lifted') return { ok: false, code: 'NOT_ACTIVE', message: '이미 해제된 제재입니다' };
  if (s.appeal_at) return { ok: false, code: 'ALREADY_APPEALED', message: '이의 신청은 제재 한 건에 한 번만 할 수 있습니다' };
  const d = ts(s.appeal_deadline);
  if (Number.isFinite(d) && nowMs > d) return { ok: false, code: 'APPEAL_EXPIRED', message: `이의 신청 기한(통지일부터 ${APPEAL_DAYS}일)이 지났습니다` };
  return { ok: true };
}
// 본인에게 보여 줄 모양(내부 필드 제외)
export function sanctionView(s, nowMs = Date.now()) {
  const d = (x) => String(x || '').slice(0, 10);
  const blocking = !!activeBlock([s], nowMs);
  return {
    id: s.id, kind: s.kind, kind_label: KINDS[s.kind] || s.kind, reason: s.reason, status: s.status, blocking,
    starts_at: d(s.starts_at), ends_at: d(s.ends_at), appeal_deadline: d(s.appeal_deadline),
    can_appeal: canAppeal(s, nowMs).ok, appealed_at: d(s.appeal_at), appeal_result: s.appeal_result || '', appeal_note: s.appeal_result ? (s.appeal_note || '') : '', decided_at: d(s.decided_at),
  };
}
