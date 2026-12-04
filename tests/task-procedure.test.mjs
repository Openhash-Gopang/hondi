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

import { pickPromotion, stepsSignature } from '../src/worker/task-procedure.js';
test('최종본: 검증 중으로 저장하고, 서로 다른 사용자 3명이 같은 구조를 올리면 자동 승인한다', async () => {
  const rows = [];
  const fetchImpl = async (url, opt = {}) => {
    const m = opt.method || 'GET';
    if (m === 'POST') { const r = { id: 'rec' + String(rows.length + 1).padStart(10, '0'), ...JSON.parse(opt.body) }; rows.push(r); return Response.json(r); }
    if (m === 'PATCH') { const id = url.split('/').pop(); Object.assign(rows.find((r) => r.id === id), JSON.parse(opt.body)); return Response.json({}); }
    return Response.json({ items: [...rows].sort((a, b) => b.version - a.version) });
  };
  const h = makeTaskProcedureHandler({ base: 'https://l1', getToken: async () => 't', fetchImpl, requireAdmin: async () => null,
    kAuth: { resolveGuid: async (_e, b) => (b.token ? { ok: true, guid: 'g-' + b.token } : { ok: false, status: 401, code: 'LOGIN_REQUIRED', message: 'x' }) } });
  const final = async (token, procedure = good()) => { const u = new URL('https://w/procedures/final'); const r = await h.handle(new Request(u, { method: 'POST', body: JSON.stringify({ token, procedure }) }), u, {}, {}); return { status: r.status, ...(await r.json()) }; };
  assert.equal((await final('')).status, 401);
  const a = await final('a'); assert.equal(a.approval, 'trial'); assert.equal(a.users, 1);
  assert.equal(rows[0].stage, 'completed'); assert.ok(rows[0].signature && !JSON.stringify(rows[0]).includes('g-a'));
  assert.equal((await final('a')).duplicate, true); assert.equal(rows.length, 1, '같은 사용자의 같은 구조는 한 번만 센다');
  const b = await final('b'); assert.equal(b.approval, 'trial'); assert.equal(b.users, 2);
  // 검증 중 기록은 검색에 나가되 trial 표시가 붙는다
  const s = await (await h.handle(new Request('https://w/procedures/search?q=' + encodeURIComponent('위치기반서비스 신고')), new URL('https://w/procedures/search?q=' + encodeURIComponent('위치기반서비스 신고')), {}, {})).json();
  assert.equal(s.procedures[0].trial, true);
  const c = await final('c'); assert.equal(c.approval, 'approved'); assert.equal(c.promoted, true);
  assert.equal(rows.filter((r) => r.approval === 'approved').length, 1);
  assert.equal(rows.filter((r) => r.approval === 'retired').length, 2, '나머지는 합쳐진다');
  assert.equal((await final('d')).duplicate, true);   // 이미 승인된 같은 구조는 새 판을 만들지 않는다
  assert.equal(rows.length, 3);
  // 다른 구조는 따로 센다
  const other = { ...good(), steps: [...good().steps, { actor: 'helper', action: '접수증 저장' }] };
  assert.equal((await final('a', other)).approval, 'trial');
});
test('최종본: 승인된 판이 검증 중 판보다 앞서고, 같은 사용자·같은 구조는 한 번만 센다', async () => {
  const m = matchProcedures([{ approval: 'trial', task_stem: taskStem('위치기반서비스 신고'), version: 5 }, { approval: 'approved', task_stem: taskStem('위치기반서비스 신고'), version: 2 }], '위치기반서비스 신고');
  assert.equal(m.length, 1); assert.equal(m[0].approval, 'approved');
  assert.equal(pickPromotion([{ approval: 'trial', submitted_by: 'a', version: 1 }, { approval: 'trial', submitted_by: 'a', version: 2 }], 2), null, '같은 사용자는 한 번');
  assert.equal(stepsSignature([{ actor: 'user', action: '다른 문장', kind: '확인' }]), stepsSignature([{ actor: 'user', action: '또 다른 문장', kind: '확인' }]), '문장이 달라도 구조가 같으면 같은 서명');
});
