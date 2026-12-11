// [CALL_TASK] 요청 → 이용자 승인 카드 → 통화 승인(authorize 입력). 전화는 이용자 승인 뒤에만 건다.
import { unitType } from '../worker/sp-diffusion-core.js';

const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

// 기관 이름(+부서 이름)으로 기관 코드 표에서 대상을 찾는다. 하나로 정해질 때만 { ok:true }. 여럿이면 후보를 돌려줘 이용자가 고르게 한다(추측해서 걸지 않는다).
export function resolveTarget({ agency, dept }, codes, { limit = 5 } = {}) {
  const a = norm(agency), d = norm(dept);
  if (!a) return { ok: false, reason: '기관 이름이 없습니다', candidates: [] };
  const rows = Object.entries(codes || {}).map(([code, v]) => ({ code, name: v.n || '', n: norm(v.n), phone: v.t || null }));
  let hits = rows.filter((r) => r.n.includes(a) && (!d || r.n.includes(d)));
  if (!hits.length && d) hits = rows.filter((r) => r.n.includes(a));   // 부서가 표에 없으면 기관(대표번호 → 민원실)으로
  const exact = hits.filter((r) => r.n === (d ? a + d : a));
  if (exact.length === 1) hits = exact;
  if (!hits.length) return { ok: false, reason: '기관 코드 표에서 찾지 못했습니다', candidates: [] };
  if (hits.length > 1) return { ok: false, reason: '후보가 여럿입니다 — 이용자가 고릅니다', candidates: hits.slice(0, limit).map(({ code, name, phone }) => ({ code, name, phone })) };
  const h = hits[0];
  // 부서에 번호가 없으면 기관 대표번호(민원실)로 걸고 부서로 연결을 청한다. 번호를 지어내지 않는다.
  const org = h.phone ? null : rows.find((r) => r.n === a && r.phone);
  const callCode = h.phone ? h.code : (org ? org.code : h.code), phone = h.phone || (org && org.phone) || null;
  return { ok: true, code: h.code, callCode, name: h.name, phone, viaReception: !h.phone || (!!d && !h.n.includes(d)), unit: unitType(h.name), deptCode: d ? h.code : null };
}

// 승인 카드에 보일 내용. 이 값이 곧 이용자가 승인하는 범위다 — 승인 뒤 바뀌면 안 된다(freeze).
export function approvalCard(task, target, { maxMinutes = 5 } = {}) {
  if (!target?.ok) return { ok: false, reason: target?.reason || '대상 미정', candidates: target?.candidates || [] };
  if (!target.phone) return { ok: false, reason: '이 기관의 공식 전화번호가 없어 걸 수 없습니다(번호를 추측하지 않습니다)' };
  return Object.freeze({
    ok: true,
    title: `${target.name}에 전화`,
    agencyCode: target.code, callCode: target.callCode, deptCode: target.deptCode, agencyName: target.name, phone: target.phone,
    deptName: task.dept || null, viaReception: target.viaReception || !!task.dept,
    purpose: task.purpose || '', questions: Object.freeze([...task.ask]),
    maxMinutes: Math.min(Number(maxMinutes) || 5, 10),
    notices: Object.freeze(['나비가 AI 비서임과 통화가 기록됨을 먼저 밝힙니다.', '주민등록번호·계좌번호·비밀번호·휴대전화번호는 말하지 않습니다.', '통화 내용은 내 PDV 에 저장되고, 알게 된 것은 내 나만의 SP 에 반영됩니다. 기관 쪽 AI 도 자기 기록으로 남깁니다.']),
  });
}

// 이용자가 카드를 승인했을 때 phoneCallFlow.authorize 에 넘길 입력.
export function toAuthorization(card, { userName } = {}) {
  if (!card?.ok) throw new Error('승인할 수 없는 카드');
  return { agencyCode: card.callCode || card.agencyCode, deptCode: card.deptCode || null, purpose: card.purpose || `${card.agencyName} 문의`, questions: [...card.questions], maxMinutes: card.maxMinutes, share: [], userName, agencyName: card.agencyName, deptName: card.deptName || null, direct: !card.viaReception };
}
