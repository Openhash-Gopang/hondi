// 템플릿 수정 사항의 분류와 적용(2026-12-05, 주피터 지시) — 다른 사용자가 템플릿을 이용하다가 고칠 점이 생기면
// 과제 SP 가 "즉시 반영 / 추후 검증 / 무시" 중 하나를 정한다. 서버는 SP 의 결정을 받되 위험이 큰 쪽으로 가지 못하게 막는다.
//   apply  : 즉시 반영 — 정부24 사이트 개편처럼 사이트·주소(발급 기관)가 바뀐 것. 새 판을 만들어 승인한다(옛 판은 남는다).
//   verify : 추후 검증 — 보편적인 갱신인지 불분명. 서로 다른 사용자 여러 명이 같은 수정을 보고하면 그때 반영한다.
//   ignore : 무시 — 공백·문장부호만 다른 것처럼 의미 없는 변경. 저장하지 않는다.
// SP 가 apply 를 말해도 아래 조건을 못 채우면 verify 로, ignore 를 말해도 실제로 의미가 있으면 verify 로 내린다(위험이 큰 쪽으로는 올리지 않는다).
import { isOfficialUrl, sanitizeDraft, taskStem } from './task-procedure.js';

export const SET_FIELDS = ['site', 'url', 'action', 'kind', 'docs_in', 'docs_out'];
export const DECISIONS = ['apply', 'verify', 'ignore'];
const norm = (v) => JSON.stringify(Array.isArray(v) ? v.map((x) => normText(x)) : normText(v));
const normText = (s) => String(s ?? '').replace(/[\s.,·ㆍ()'"“”‘’!?-]/g, '').toLowerCase();

// 한 건의 수정 → 정리된 수정. { op:'set', seq, set:{site,url,...} } | { op:'add', after_seq, step } | { op:'remove', seq }
export function sanitizeChange(c) {
  const bad = (code, message) => ({ ok: false, code, message });
  const op = c?.op;
  const decision = DECISIONS.includes(c?.decision) ? c.decision : '';
  const reason = String(c?.reason || '').trim().slice(0, 200);
  const observed = c?.observed === true;
  if (op === 'set') {
    const seq = c.seq;
    if (!Number.isInteger(seq) || seq < 1 || seq > 40) return bad('INVALID_SEQ', 'seq(단계 순번)가 필요합니다');
    const set = {};
    for (const k of SET_FIELDS) if (c.set && c.set[k] !== undefined) set[k] = c.set[k];
    if (!Object.keys(set).length) return bad('EMPTY_CHANGE', '바꿀 칸이 없습니다');
    return { ok: true, change: { op, seq, set, decision, reason, observed } };
  }
  if (op === 'add') {
    if (!c.step || typeof c.step !== 'object') return bad('INVALID_STEP', 'step 이 필요합니다');
    const after = Number.isInteger(c.after_seq) && c.after_seq >= 0 && c.after_seq <= 40 ? c.after_seq : 0;
    return { ok: true, change: { op, after_seq: after, step: c.step, decision, reason, observed } };
  }
  if (op === 'remove') {
    if (!Number.isInteger(c.seq) || c.seq < 1 || c.seq > 40) return bad('INVALID_SEQ', 'seq(단계 순번)가 필요합니다');
    return { ok: true, change: { op, seq: c.seq, decision, reason, observed } };
  }
  return bad('INVALID_OP', 'op 는 set·add·remove 중 하나');
}

const stepOf = (tpl, seq) => (tpl.steps || []).find((s, i) => (s.seq || i + 1) === seq);

// 분류 → { triage, reason }
export function triageChange(change, tpl) {
  const asked = change.decision;
  let cosmetic = false, eligible = false;
  if (change.op === 'set') {
    const st = stepOf(tpl, change.seq);
    if (!st) return { triage: 'verify', reason: '템플릿에 없는 단계라 검증이 필요합니다' };
    const keys = Object.keys(change.set);
    cosmetic = keys.every((k) => norm(change.set[k]) === norm(st[k]));
    const siteOnly = keys.every((k) => k === 'site' || k === 'url');
    const urlOk = change.set.url === undefined || isOfficialUrl(change.set.url);
    eligible = !cosmetic && siteOnly && urlOk && change.observed === true;
  }
  if (cosmetic) return { triage: asked === 'verify' ? 'verify' : 'ignore', reason: '의미 없는 변경(공백·문장부호)' };
  if (asked === 'ignore') return { triage: 'verify', reason: '무시를 요청했으나 실제로 달라진 내용이라 검증으로 둔다' };
  if (asked === 'verify') return { triage: 'verify', reason: change.reason || '보편적인 갱신인지 불분명' };
  if (eligible) return { triage: 'apply', reason: change.reason || '사이트·주소(발급 기관) 변경을 확인함' };
  if (asked === 'apply') return { triage: 'verify', reason: '즉시 반영 조건(사이트·공식 주소만 바뀜, 직접 확인함)을 채우지 못해 검증으로 둔다' };
  return { triage: 'verify', reason: change.reason || '보편적인 갱신인지 불분명' };
}

// 수정 목록을 템플릿에 적용해 새 판 후보(sanitizeDraft 를 다시 통과한 레코드)를 만든다. → { ok, record } | { ok:false, code, message }
export function applyChanges(tpl, changes, today) {
  let steps = (tpl.steps || []).map((s, i) => ({ ...s, seq: s.seq || i + 1 }));
  for (const c of changes) {
    if (c.op === 'set') {
      const i = steps.findIndex((s) => s.seq === c.seq);
      if (i < 0) return { ok: false, code: 'NO_SUCH_STEP', message: `${c.seq}번 단계가 없습니다` };
      steps[i] = { ...steps[i], ...c.set };
    } else if (c.op === 'remove') {
      steps = steps.filter((s) => s.seq !== c.seq);
    } else if (c.op === 'add') {
      const at = steps.findIndex((s) => s.seq === c.after_seq);
      steps.splice(at < 0 ? steps.length : at + 1, 0, { ...c.step, seq: undefined });
    }
  }
  // 단계를 더하거나 뺀 경우에만 순번을 다시 매긴다(선행 관계가 어긋나므로 직전 단계로 이어 붙인다). 칸만 고친 경우는 순번·선행을 그대로 둔다.
  if (changes.some((c) => c.op !== 'set')) steps = steps.map((s, i) => ({ ...s, seq: i + 1, after: i ? [i] : undefined }));
  const made = sanitizeDraft({ ...tpl, steps }, today);
  if (!made.ok) return made;
  return { ok: true, record: made.record };
}

// 같은 수정인지 가리는 키 — 서로 다른 사용자가 같은 수정을 올렸는지 센다.
export function changeKey(change) {
  if (change.op === 'set') return 'set|' + change.seq + '|' + Object.keys(change.set).sort().map((k) => k + '=' + norm(change.set[k])).join('&');
  if (change.op === 'remove') return 'remove|' + change.seq;
  return 'add|' + change.after_seq + '|' + norm(change.step?.action) + '|' + norm(change.step?.site);
}

export function changeKind(change) {
  if (change.op === 'add') return 'added';
  if (change.op === 'remove') return 'removed';
  const ks = Object.keys(change.set);
  if (ks.every((k) => k === 'site' || k === 'url')) return 'site_changed';
  if (ks.every((k) => k === 'docs_in' || k === 'docs_out')) return 'doc_changed';
  return 'changed';
}
export { taskStem };

// 연속 같은 수정 세기 — uses 는 같은 업무·같은 판의 이용 기록을 새것부터 나열한 것. 수정 없이 끝냈거나 다른 수정만 올린 이용이 끼면 거기서 끊긴다.
// 같은 사용자는 한 번만 센다. → 그 키를 올린 서로 다른 사용자 수(연속)
export function consecutiveRun(uses, key) {
  const seen = new Set();
  for (const u of uses) {
    if (!(u.keys || []).includes(key)) break;
    seen.add(u.submitted_by);
  }
  return seen.size;
}

// 방금 반영하려는 수정이 바로 앞 판의 값으로 되돌리는 것인가(자동 되돌림 판정)
export function isRevert(change, parent) {
  if (change.op !== 'set' || !parent) return false;
  const st = (parent.steps || []).find((s, i) => (s.seq || i + 1) === change.seq);
  return !!st && Object.keys(change.set).every((k) => norm(change.set[k]) === norm(st[k]));
}
