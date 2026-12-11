// 사용자 쪽 갱신: 통화에서 알게 된 것을 이용자의 PDV 와 나만의 SP(개인 메모)에 반영한다.
// 기관 쪽(부서 SP → SP Author)과 달리 이 내용은 이용자 기기·PDV 안에만 머문다 — SP Author 로 올라가지 않는다.
// 근거: 항목마다 직원 발화에서 그대로 따온 짧은 인용(quote)이 있어야 하고, 그 인용이 실제 직원 발화에 들어 있어야 한다(지어낸 답 차단).
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const SENSITIVE = [/\d{6}-?[1-4]\d{6}/, /01[016789]-?\d{3,4}-?\d{4}/, /(계좌|비밀번호|인증번호)\s*[:：]?\s*\S+/];

// 추출기 입력: { asks, staff_turns:[{i,text}] }  출력: { items:[{ask, answer, quote, kind?}], nextSteps:[str], contactPath?:str }
export async function buildUserLearning({ asks, turns, extractUser, call, lowConfidence = false }) {
  if (lowConfidence) return { items: [], unanswered: (asks || []).map(norm), nextSteps: [], contactPath: null, dropped: [], call, notice: '음성 인식 신뢰도가 낮아 답을 저장하지 않았습니다 — 녹음을 직접 확인해 주세요' };
  const staff = turns.map((t, i) => ({ i, who: t.who, text: t.text })).filter((t) => t.who === 'staff');
  const raw = await extractUser({ asks, staff_turns: staff.map((t) => ({ i: t.i, text: t.text })) });
  const staffText = staff.map((t) => norm(t.text));
  const items = [], dropped = [];
  for (const it of raw?.items || []) {
    const q = norm(it.quote), a = norm(it.answer);
    if (!a || !q) { dropped.push({ why: '답 또는 인용 없음', ask: it.ask }); continue; }
    if (!staffText.some((t) => t.includes(q))) { dropped.push({ why: '직원 발화에 없는 인용', ask: it.ask }); continue; }
    if (SENSITIVE.some((re) => re.test(a) || re.test(q))) { dropped.push({ why: '민감 값', ask: it.ask }); continue; }
    items.push({ ask: norm(it.ask).slice(0, 120), answer: a.slice(0, 500), quote: q.slice(0, 200), label: '통화 기반 — 기관 직원 답변(확인일 ' + call.at.slice(0, 10) + ')' });
  }
  const answered = new Set(items.map((i) => i.ask));
  const unanswered = (asks || []).filter((a) => !answered.has(norm(a)));
  return { items, unanswered, nextSteps: (raw?.nextSteps || []).map((x) => norm(x).slice(0, 160)).filter(Boolean).slice(0, 5), contactPath: raw?.contactPath ? norm(raw.contactPath).slice(0, 160) : null, dropped, call };
}

// 나만의 SP 개인 메모 저장소(버전·되돌리기). store = { read() → obj, write(obj) } — 이용자 PDV 어댑터.
export async function applyUserLearning(store, learning) {
  const cur = (await store.read()) || { ver: 'v0.1', notes: [] };
  const note = { id: `call-${learning.call.at}`, agency: learning.call.agencyCode, agencyName: learning.call.agencyName, dept: learning.call.dept || null, at: learning.call.at, items: learning.items, unanswered: learning.unanswered, nextSteps: learning.nextSteps, contactPath: learning.contactPath, prevVer: cur.ver };
  const m = /^v(\d+)\.(\d+)$/.exec(cur.ver || 'v0.1');
  const next = { ver: m ? `v${m[1]}.${Number(m[2]) + 1}` : 'v0.2', notes: [...cur.notes, note] };
  await store.write(next);
  return { ver: next.ver, noteId: note.id, items: learning.items.length };
}
export async function rollbackUserLearning(store, noteId) {
  const cur = await store.read(); const n = cur?.notes?.find((x) => x.id === noteId);
  if (!n) return false;
  await store.write({ ver: n.prevVer, notes: cur.notes.filter((x) => x.id !== noteId) });
  return true;
}
// 나만의 AI 비서(AC)가 다음 대화에서 읽는 줄 — 이 기관·부서를 다시 문의할 때 쓴다. 인용은 넣지 않고 답과 확인일만.
export function userSpLines(state, agencyCode, { max = 6 } = {}) {
  return (state?.notes || []).filter((n) => n.agency === agencyCode).flatMap((n) => [
    ...(n.contactPath ? [`연결 경로: ${n.contactPath} (${n.at.slice(0, 10)})`] : []),
    ...n.items.map((i) => `${i.ask} → ${i.answer} [${i.label}]`),
    ...n.unanswered.map((a) => `미확인: ${a}`),
  ]).slice(0, max);
}
