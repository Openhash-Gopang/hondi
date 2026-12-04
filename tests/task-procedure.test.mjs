import test from 'node:test';
import assert from 'node:assert/strict';
import { taskStem, isOfficialUrl, sanitizeDraft, matchProcedures, publicView } from '../src/worker/task-procedure.js';
import { makeTaskProcedureHandler } from '../src/worker/task-procedure-handler.js';

const good = () => ({ title: '위치기반서비스사업 신고', agency: '시험 기관', entry_url: 'https://www.gov.kr/x', legal_kind: '신고',
  steps: [{ actor: 'user', action: '로그인' }, { actor: 'helper', action: '신고서 제출', confirm_before: false }],
  required_fields: ['상호', '사업자등록번호'], documents: ['사업계획서'], sources: [{ title: '법령', url: 'https://www.law.go.kr/a' }] });

test('같은 업무의 다른 표현은 같은 줄기, 위치정보사업은 다른 줄기', () => {
  const s = taskStem('위치기반서비스 등록');
  for (const t of ['위치기반서비스 신고', '위치기반서비스사업 신고 해 줘', '위치기반서비스 등록해 줘', '위치기반 서비스 신청']) assert.equal(taskStem(t), s, t);
  assert.notEqual(taskStem('위치정보사업 등록'), s);
  assert.notEqual(taskStem('사업자 등록'), taskStem('사업 등록'));
  assert.equal(taskStem('위치기반서비스 사업자 등록해 줘'), s); assert.equal(taskStem('위치기반서비스 사업자 신고'), s);
  assert.equal(taskStem('개인사업자 등록'), '개인사업자');
});
test('공공기관 https 주소만 받는다', () => {
  for (const u of ['https://www.gov.kr', 'https://www.law.go.kr/x', 'https://www.nps.or.kr']) assert.equal(isOfficialUrl(u), true, u);
  for (const u of ['http://www.gov.kr', 'https://gov.kr.evil.com', 'https://evilgov.kr', 'https://a@www.gov.kr', 'https://example.or.kr', 'javascript:alert(1)']) assert.equal(isOfficialUrl(u), false, u);
});
test('초안은 항상 검토 대기, 제출 단계는 확인 필수, 모르는 칸은 버린다', () => {
  const r = sanitizeDraft({ ...good(), stage: 'completed', approval: 'approved', values: { 상호: '홍길동상회' } }, '2026-11-26');
  assert.ok(r.ok); assert.equal(r.record.stage, 'draft'); assert.equal(r.record.approval, 'pending'); assert.equal(r.record.values, undefined);
  assert.equal(r.record.steps[1].confirm_before, true);
});
test('개인 자료·비공식 주소·출처 없음은 거절', () => {
  for (const t of ['담당 010-1234-5678', '900101-1234567', 'a@b.com', '번호 123-45-67890']) assert.equal(sanitizeDraft({ ...good(), steps: [{ action: t }] }, 'd').code, 'PERSONAL_DATA', t);
  assert.equal(sanitizeDraft({ ...good(), entry_url: 'https://evil.com' }, 'd').code, 'UNOFFICIAL_URL');
  assert.equal(sanitizeDraft({ ...good(), steps: [{ action: 'x', url: 'https://evil.com' }] }, 'd').code, 'UNOFFICIAL_URL');
  assert.equal(sanitizeDraft({ ...good(), sources: [{ url: 'https://blog.example.com' }] }, 'd').code, 'MISSING_SOURCE');
});
test('검색은 승인분의 최신 판만, 초안 단계는 재확인 표시', () => {
  const base = sanitizeDraft(good(), '2026-11-26').record;
  const rows = [{ ...base, version: 1, approval: 'approved' }, { ...base, version: 2, approval: 'approved' }, { ...base, version: 3, approval: 'pending' }];
  const m = matchProcedures(rows, '위치기반서비스 등록해 줘');
  assert.equal(m.length, 1); assert.equal(m[0].version, 2);
  assert.equal(publicView(m[0], Date.parse('2026-11-27')).needs_recheck, true);
  assert.equal(publicView({ ...m[0], stage: 'completed' }, Date.parse('2026-11-27')).needs_recheck, false);
  assert.equal(publicView({ ...m[0], stage: 'completed' }, Date.parse('2027-06-01')).needs_recheck, true);
  assert.equal(publicView(m[0], 0).submitted_by, undefined);
});
test('API: 초안은 로그인, 승인은 관리자만. 저장 표식에 guid 가 남지 않는다', async () => {
  const saved = [];
  const fetchImpl = async (url, opt = {}) => {
    if (opt.method === 'POST') { saved.push(JSON.parse(opt.body)); return Response.json({ id: 'abcdefghij12345' }); }
    return Response.json({ items: [] });
  };
  const h = makeTaskProcedureHandler({ base: 'https://l1', getToken: async () => 't', fetchImpl, requireAdmin: async () => null,
    kAuth: { resolveGuid: async (_e, b) => (b.token === 'ok' ? { ok: true, guid: 'guid-123' } : { ok: false, status: 401, code: 'LOGIN_REQUIRED', message: 'x' }) } });
  const call = (path, body) => { const u = new URL('https://w' + path); return h.handle(new Request(u, body ? { method: 'POST', body: JSON.stringify(body) } : {}), u, {}, {}); };
  assert.equal((await call('/procedures/draft', { procedure: good() })).status, 401);
  assert.equal((await call('/procedures/draft', { token: 'ok', procedure: good() })).status, 200);
  assert.equal(saved[0].version, 1); assert.ok(!JSON.stringify(saved[0]).includes('guid-123'));
  assert.equal((await call('/admin/procedures')).status, 401);
  assert.equal((await call('/admin/procedures/review', { id: 'abcdefghij12345', approval: 'approved' })).status, 401);
  assert.equal((await (await call('/procedures/search?q=' + encodeURIComponent('위치기반서비스 신고'))).json()).status, 'miss');
});

import { sanitizeDeviation, groupDeviations } from '../src/worker/task-procedure.js';
test('계획서 단계 필드: 순번·선행·사이트·행위·서류를 받고 잘못된 값은 버린다', () => {
  const r = sanitizeDraft({ ...good(), steps: [
    { actor: 'helper', action: '등본 발급', seq: 1, site: '정부24', kind: '발급', docs_out: ['주민등록등본'] },
    { actor: 'helper', action: '소장 작성 후 첨부', seq: 2, after: [1, 2, 99, 'x'], site: '전자소송', kind: '첨부', docs_in: ['주민등록등본'], docs_out: ['소장'] },
    { actor: 'user', action: '로그인', kind: '엉터리' }] }, '2026-12-05');
  assert.ok(r.ok);
  assert.deepEqual(r.record.steps[1].after, [1]); assert.equal(r.record.steps[1].site, '전자소송'); assert.deepEqual(r.record.steps[1].docs_in, ['주민등록등본']);
  assert.equal(r.record.steps[2].kind, undefined);
  assert.equal(sanitizeDraft({ ...good(), steps: [{ action: '발급', site: '010-1234-5678' }] }, 'd').code, 'PERSONAL_DATA');
});
test('차이 기록: 개인 자료 거절, 같은 사용자는 한 번만 센다', () => {
  const ok = sanitizeDeviation({ title: '민사 소송', kind: 'added', template_version: 2, step_seq: 3, note: '가족관계증명서가 추가로 필요했음' });
  assert.ok(ok.ok); assert.equal(ok.record.review, 'pending');
  assert.equal(sanitizeDeviation({ title: '민사 소송', kind: 'added', note: '연락처 010-1234-5678' }).code, 'PERSONAL_DATA');
  assert.equal(sanitizeDeviation({ title: '민사 소송', kind: 'x', note: 'a' }).code, 'INVALID_KIND');
  const g = groupDeviations([{ id: 'a', task_stem: 's', template_version: 2, step_seq: 3, kind: 'added', submitted_by: 'u1', note: 'n1' },
    { id: 'b', task_stem: 's', template_version: 2, step_seq: 3, kind: 'added', submitted_by: 'u1', note: 'n1' },
    { id: 'c', task_stem: 's', template_version: 2, step_seq: 3, kind: 'added', submitted_by: 'u2', note: 'n2' }]);
  assert.equal(g.length, 1); assert.equal(g[0].users, 2);
});
test('차이 API: 로그인 필요, 저장은 해시 표식만, 같은 차이는 중복 처리', async () => {
  const saved = []; let existing = false;
  const fetchImpl = async (url, opt = {}) => {
    if (opt.method === 'POST') { saved.push(JSON.parse(opt.body)); return Response.json({ id: 'abcdefghij12345' }); }
    if (String(url).includes('step_seq')) return Response.json({ items: existing ? [{ id: 'x' }] : [] });
    return Response.json({ items: [] });
  };
  const h = makeTaskProcedureHandler({ base: 'https://l1', getToken: async () => 't', fetchImpl, requireAdmin: async () => null,
    kAuth: { resolveGuid: async (_e, b) => (b.token === 'ok' ? { ok: true, guid: 'guid-123' } : { ok: false, status: 401, code: 'LOGIN_REQUIRED', message: 'x' }) } });
  const call = (path, body) => { const u = new URL('https://w' + path); return h.handle(new Request(u, { method: 'POST', body: JSON.stringify(body) }), u, {}, {}); };
  const dev = { title: '민사 소송', kind: 'changed', template_version: 1, step_seq: 2, note: '양식 이름이 바뀌었음' };
  assert.equal((await call('/procedures/deviation', { deviation: dev })).status, 401);
  assert.equal((await call('/procedures/deviation', { token: 'ok', deviation: dev })).status, 200);
  assert.ok(!JSON.stringify(saved[0]).includes('guid-123')); assert.equal(saved[0].review, 'pending');
  existing = true; const again = await (await call('/procedures/deviation', { token: 'ok', deviation: dev })).json();
  assert.equal(again.duplicate, true); assert.equal(saved.length, 1);
  assert.equal((await call('/admin/procedures/deviations/review', { ids: ['abcdefghij12345'], review: 'accepted' })).status, 401);
});

import { triageChange, sanitizeChange, applyChanges } from '../src/worker/task-change.js';
const tpl0 = () => ({ id: 'tplaaaaaaaaaa1', task_stem: 'x', version: 1, approval: 'approved', stage: 'completed', variant: '', ...sanitizeDraft({ ...good(), steps: [
  { seq: 1, actor: 'helper', action: '등본 발급', site: '정부24', kind: '발급', url: 'https://www.gov.kr/a' },
  { seq: 2, actor: 'helper', action: '신고서 제출', site: '위치정보 포털', kind: '제출', after: [1] }] }, '2026-12-05').record });
const set = (o) => sanitizeChange({ op: 'set', seq: 1, ...o }).change;
test('수정 분류: 사이트·공식 주소 변경을 직접 확인했으면 즉시 반영, 의미 없는 변경은 무시, 나머지는 추후 검증', () => {
  const t = tpl0();
  assert.equal(triageChange(set({ set: { site: '민원24', url: 'https://www.gov.kr/b' }, observed: true }), t).triage, 'apply');
  assert.equal(triageChange(set({ set: { site: '민원24' } }), t).triage, 'verify', '직접 확인하지 않았으면 검증');
  assert.equal(triageChange(set({ set: { url: 'https://evil.com' }, observed: true }), t).triage, 'verify', '비공식 주소는 즉시 반영 불가');
  assert.equal(triageChange(set({ set: { action: '등본  발급.' } }), t).triage, 'ignore');
  assert.equal(triageChange(set({ set: { action: '초본 발급' }, decision: 'ignore' }), t).triage, 'verify', '무시를 요청해도 의미가 있으면 검증');
  assert.equal(triageChange(set({ set: { site: '민원24', url: 'https://www.gov.kr/b' }, observed: true, decision: 'apply' }), t).triage, 'apply');
  assert.equal(triageChange(set({ set: { site: '민원24' }, decision: 'apply' }), t).triage, 'verify', '즉시 반영을 요청해도 조건 미달이면 검증');
  assert.equal(triageChange(set({ set: { site: '민원24', url: 'https://www.gov.kr/b' }, observed: true, decision: 'verify' }), t).triage, 'verify', 'SP 가 검증을 고르면 따른다');
  assert.equal(triageChange(set({ seq: 9, set: { site: 'a' } }), t).triage, 'verify');
});
test('수정 적용: 칸만 고치면 순번·선행을 두고, 더하거나 빼면 순번을 다시 매기며, 비공식 주소·개인 자료는 거절', () => {
  const t = tpl0();
  const r = applyChanges(t, [set({ set: { site: '민원24', url: 'https://www.gov.kr/b' } })], '2026-12-06');
  assert.ok(r.ok); assert.equal(r.record.steps[0].site, '민원24'); assert.deepEqual(r.record.steps[1].after, [1]);
  const r2 = applyChanges(t, [sanitizeChange({ op: 'remove', seq: 1 }).change], '2026-12-06');
  assert.ok(r2.ok); assert.equal(r2.record.steps.length, 1); assert.equal(r2.record.steps[0].seq, 1);
  assert.equal(applyChanges(t, [set({ set: { url: 'https://evil.com' } })], 'd').code, 'UNOFFICIAL_URL');
  assert.equal(applyChanges(t, [set({ set: { site: '010-1234-5678' } })], 'd').code, 'PERSONAL_DATA');
});

function fakeL1() {
  const cols = { task_procedures: [], plan_deviations: [], plan_uses: [] }; let n = 0;
  const match = (row, f) => f.split('&&').every((c) => { const m = c.trim().match(/^\(?(\w+)\s*(=|~)\s*'?([^')]*)'?\)?$/); if (!m) return true; return m[2] === '~' ? String(row[m[1]] ?? '').includes(m[3]) : String(row[m[1]]) === m[3]; });
  const fetchImpl = async (url, opt = {}) => {
    const u = new URL(url), parts = u.pathname.split('/'), name = parts[3], id = parts[5], m = opt.method || 'GET', rows = cols[name];
    if (m === 'POST') { const r = { id: name.slice(0, 2) + String(rows.length + 1).padStart(13, '0'), _n: ++n, ...JSON.parse(opt.body) }; rows.push(r); return Response.json(r); }
    if (m === 'PATCH') { Object.assign(rows.find((r) => r.id === id), JSON.parse(opt.body)); return Response.json({}); }
    if (id) { const r = rows.find((x) => x.id === id); return r ? Response.json(r) : new Response('{}', { status: 404 }); }
    const f = u.searchParams.get('filter') || '';
    const items = rows.filter((r) => match(r, f.replace(/\(approval='approved' \|\| approval='trial'\) && /, ''))).sort((a, b) => ((u.searchParams.get('sort') || '').startsWith('-created') ? b._n - a._n : b.version - a.version));
    return Response.json({ items });
  };
  const h = makeTaskProcedureHandler({ base: 'https://l1', getToken: async () => 't', fetchImpl, requireAdmin: async () => null,
    kAuth: { resolveGuid: async (_e, b) => (b.token ? { ok: true, guid: 'g-' + b.token } : { ok: false, status: 401, code: 'LOGIN_REQUIRED', message: 'x' }) } });
  const post = async (path, body) => { const u = new URL('https://w' + path); const r = await h.handle(new Request(u, { method: 'POST', body: JSON.stringify(body) }), u, {}, {}); return { http: r.status, ...(await r.json()) }; };
  return { cols, post, h };
}
test('최종본: 템플릿이 없으면 첫 사용자의 최종본이 최초 템플릿이 되고, 이미 있으면 새로 만들지 않는다', async () => {
  const { cols, post } = fakeL1();
  assert.equal((await post('/procedures/final', { procedure: good() })).http, 401);
  const a = await post('/procedures/final', { token: 'a', procedure: good() });
  assert.equal(a.status, 'template_created'); assert.equal(a.version, 1);
  assert.equal(cols.task_procedures[0].approval, 'approved'); assert.ok(!JSON.stringify(cols.task_procedures[0]).includes('g-a'));
  const b = await post('/procedures/final', { token: 'b', procedure: good() });
  assert.equal(b.status, 'template_exists'); assert.equal(cols.task_procedures.length, 1);
});
test('수정: 즉시 반영은 새 판을 만들고, 불분명한 것은 검증으로 두었다가 서로 다른 3명이 같은 수정을 올리면 반영하며, 무시는 저장하지 않는다', async () => {
  const { cols, post } = fakeL1();
  const proc = { ...good(), steps: [{ seq: 1, actor: 'helper', action: '등본 발급', site: '정부24', kind: '발급', url: 'https://www.gov.kr/a' }, { seq: 2, actor: 'helper', action: '신고서 제출', site: '위치정보 포털', kind: '제출', after: [1] }] };
  const created = await post('/procedures/final', { token: 'a', procedure: proc });
  const tid = created.id;
  // 무시
  let r = await post('/procedures/change', { token: 'b', template_id: tid, changes: [{ op: 'set', seq: 1, set: { action: '등본  발급.' } }] });
  assert.equal(r.results[0].triage, 'ignore'); assert.equal(cols.plan_deviations.length, 0);
  // 즉시 반영
  r = await post('/procedures/change', { token: 'b', template_id: tid, changes: [{ op: 'set', seq: 1, set: { site: '민원24', url: 'https://www.gov.kr/b' }, observed: true, reason: '정부24 개편' }] });
  assert.equal(r.results[0].triage, 'apply'); assert.equal(r.applied.version, 2);
  const v2 = cols.task_procedures.find((x) => x.version === 2);
  assert.equal(v2.approval, 'approved'); assert.equal(v2.steps[0].site, '민원24'); assert.equal(v2.reviewed_by, 'auto:sp');
  assert.equal(cols.task_procedures.find((x) => x.version === 1).steps[0].site, '정부24', '옛 판은 그대로');
  assert.equal(cols.plan_deviations.at(-1).triage, 'apply');
  // 추후 검증 — 같은 사용자는 한 번만, 서로 다른 3명이면 반영
  const v2id = v2.id, ch = { op: 'set', seq: 2, set: { action: '신고서를 작성해 제출한다' }, reason: '문구가 더 정확함' };
  r = await post('/procedures/change', { token: 'c', template_id: v2id, changes: [ch] }); assert.equal(r.results[0].users, 1);
  r = await post('/procedures/change', { token: 'c', template_id: v2id, changes: [ch] }); assert.equal(r.results[0].users, 1, '같은 사용자는 한 번만');
  r = await post('/procedures/change', { token: 'd', template_id: v2id, changes: [ch] }); assert.equal(r.results[0].users, 2);
  assert.equal(cols.task_procedures.length, 2);
  r = await post('/procedures/change', { token: 'e', template_id: v2id, changes: [ch] });
  assert.equal(r.results[0].promoted, true); assert.equal(r.applied.version, 3);
  assert.equal(cols.task_procedures.find((x) => x.version === 3).steps[1].action, '신고서를 작성해 제출한다');
  assert.ok(cols.plan_deviations.filter((x) => x.triage === 'verify').every((x) => x.review === 'merged'));
  // 개인 자료
  r = await post('/procedures/change', { token: 'f', template_id: cols.task_procedures.find((x) => x.version === 3).id, changes: [{ op: 'set', seq: 1, set: { action: '010-1234-5678 로 연락' } }] });
  assert.equal(r.results[0].code, 'PERSONAL_DATA');
});

test('연속 규칙: 수정 없이 끝낸 이용이나 다른 수정이 끼면 끊기고, 이용 기록은 사용자당 한 판에 한 건이다', async () => {
  const { cols, post } = fakeL1();
  const proc = { ...good(), steps: [{ seq: 1, actor: 'helper', action: '등본 발급', site: '정부24', kind: '발급', url: 'https://www.gov.kr/a' }, { seq: 2, actor: 'helper', action: '신고서 제출', site: '위치정보 포털', kind: '제출', after: [1] }] };
  const tid = (await post('/procedures/final', { token: 'a', procedure: proc })).id;
  const ch = { op: 'set', seq: 2, set: { action: '신고서를 작성해 제출한다' }, reason: '문구' };
  assert.equal((await post('/procedures/change', { token: 'c', template_id: tid, changes: [ch] })).results[0].users, 1);
  assert.equal((await post('/procedures/change', { token: 'd', template_id: tid, changes: [ch] })).results[0].users, 2);
  assert.equal((await post('/procedures/used', { token: 'x', template_id: tid })).ok, true);   // 수정 없이 끝낸 이용 → 연속이 끊긴다
  const r = await post('/procedures/change', { token: 'e', template_id: tid, changes: [ch] });
  assert.equal(r.results[0].users, 1); assert.equal(r.applied, null);
  assert.equal((await post('/procedures/change', { token: 'f', template_id: tid, changes: [ch] })).results[0].users, 2);
  const g = await post('/procedures/change', { token: 'g', template_id: tid, changes: [ch] });
  assert.equal(g.results[0].promoted, true); assert.equal(g.applied.version, 2);
  assert.equal(cols.plan_uses.filter((u) => u.submitted_by === cols.plan_uses[0].submitted_by).length, 1, '사용자당 한 건');
  // 같은 사용자가 같은 판을 다시 써도 이용 기록은 늘지 않는다
  const before = cols.plan_uses.length;
  await post('/procedures/used', { token: 'x', template_id: cols.task_procedures[1].id });
  await post('/procedures/used', { token: 'x', template_id: cols.task_procedures[1].id });
  assert.equal(cols.plan_uses.length, before + 1);
  // 옛 판에 올리면 새 판이 있다고 알린다
  const stale = await post('/procedures/change', { token: 'h', template_id: tid, changes: [ch] });
  assert.equal(stale.http, 409); assert.equal(stale.code, 'STALE_TEMPLATE'); assert.equal(stale.latest_version, 2);
});
test('자동 되돌림: 자동 반영된 판을 앞 판의 값으로 되돌리는 수정이 연속 3명에게서 나오면 그 판을 retired 로 돌려 앞 판으로 복귀한다', async () => {
  const { cols, post } = fakeL1();
  const proc = { ...good(), steps: [{ seq: 1, actor: 'helper', action: '등본 발급', site: '정부24', kind: '발급', url: 'https://www.gov.kr/a' }, { seq: 2, actor: 'helper', action: '신고서 제출', site: '위치정보 포털', kind: '제출', after: [1] }] };
  const v1 = (await post('/procedures/final', { token: 'a', procedure: proc })).id;
  const v2 = (await post('/procedures/change', { token: 'b', template_id: v1, changes: [{ op: 'set', seq: 1, set: { site: '민원24', url: 'https://www.gov.kr/b' }, observed: true }] })).applied.id;
  const back = { op: 'set', seq: 1, set: { site: '정부24', url: 'https://www.gov.kr/a' }, reason: '다시 정부24로 되돌아감' };
  await post('/procedures/change', { token: 'c', template_id: v2, changes: [back] });
  await post('/procedures/change', { token: 'd', template_id: v2, changes: [back] });
  const r = await post('/procedures/change', { token: 'e', template_id: v2, changes: [back] });
  assert.deepEqual(r.reverted, { retired_version: 2, back_to: 1 });
  assert.equal(cols.task_procedures.find((x) => x.version === 2).approval, 'retired');
  assert.equal(cols.task_procedures.length, 2, '새 판을 만들지 않는다');
});
