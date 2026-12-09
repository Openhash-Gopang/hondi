import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitizeProposal, checkFiles, maskName, listView, WARN_VER } from '../src/worker/agency-proposal.js';
import { makeAgencyProposalHandler } from '../src/worker/agency-proposal-handler.js';

const ok = { code: '0647102114', change_type: 'correction', target: 'contact', after_text: '064-000-0000', reason: '누리집 안내와 같음', warn_ver: WARN_VER, agree: '1' };

test('제안서 검증: 정상·필수·동의·주소·날짜', () => {
  assert.equal(sanitizeProposal(ok).ok, true);
  assert.equal(sanitizeProposal({ ...ok, code: '1234' }).code, 'BAD_CODE');
  assert.equal(sanitizeProposal({ ...ok, agree: '0' }).code, 'CONSENT_REQUIRED');
  assert.equal(sanitizeProposal({ ...ok, warn_ver: 'v0.9' }).code, 'CONSENT_REQUIRED');
  assert.equal(sanitizeProposal({ ...ok, reason: '짧' }).code, 'REASON_REQUIRED');
  assert.equal(sanitizeProposal({ ...ok, evidence_urls: 'javascript:alert(1)' }).code, 'BAD_URL');
  assert.equal(sanitizeProposal({ ...ok, effective_date: '12/10' }).code, 'BAD_DATE');
  assert.deepEqual(sanitizeProposal({ ...ok, evidence_urls: 'https://www.jeju.go.kr/a https://x.go.kr/b' }).value.evidence_urls.length, 2);
});

test('첨부 검사: 개수·형식·크기', () => {
  assert.equal(checkFiles([{ name: 'a.pdf', type: 'application/pdf', size: 10 }]).ok, true);
  assert.equal(checkFiles([{ name: 'a.exe', type: 'application/x-msdownload', size: 10 }]).code, 'BAD_FILE_TYPE');
  assert.equal(checkFiles([{ name: 'a.pdf', type: 'application/pdf', size: 6 * 1024 * 1024 }]).code, 'FILE_TOO_BIG');
  assert.equal(checkFiles(Array(6).fill({ name: 'a.png', type: 'image/png', size: 1 })).code, 'TOO_MANY_FILES');
});

test('작성자 이름은 가려서 나가고 날짜 필드가 실린다', () => {
  assert.equal(maskName('도영민'), '도*민'); assert.equal(maskName('이몽'), '이*'); assert.equal(maskName('남궁민수'), '남**수');
  const v = listView({ id: 'x', by: 'h', by_name: '도영민', created: '2026-12-10 01:02:03.000Z', verified_at: '2026-12-11 00:00:00.000Z', applied_at: '', status: 'verified', change_type: 'correction', target: 'contact', after_text: '내용', attachments: ['a'] }, 'h');
  assert.equal(v.by_name, '도*민'); assert.equal(v.mine, true); assert.equal(v.submitted_at, '2026-12-10'); assert.equal(v.verified_at, '2026-12-11'); assert.equal(v.applied_at, ''); assert.equal(v.files, 1);
  assert.ok(!('by' in v));
  const other = listView({ id: 'y', by: 'zz', by_name: '김철수', created: '2026-12-10', status: 'verified', verdict_note: '사유', change_type: 'addition', target: 'duties', after_text: '개인 전화 010-1234-5678' }, 'h');
  assert.ok(!other.summary.includes('010') && other.verdict_note === '');   // 검토 전 내용은 남에게 보이지 않는다
  assert.ok(listView({ id: 'y', by: 'zz', status: 'published', after_text: '공개 내용' }, 'h').summary.includes('공개 내용'));
});

function mk(store) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    if (u.includes('/profiles/records')) return new Response(JSON.stringify({ items: [{ real_name: '도영민' }] }), { status: 200 });
    if (init.method === 'POST') { const rec = { id: 'abc123def456ghi', created: '2026-12-10 00:00:00.000Z' }; store.push(init.body); return new Response(JSON.stringify(rec), { status: 200 }); }
    if (init.method === 'PATCH') return new Response('{}', { status: 200 });
    if (u.includes('filter=') && u.includes('perPage=1&')) return new Response(JSON.stringify({ totalItems: store.length >= 5 ? 5 : 0, items: [] }), { status: 200 });
    return new Response(JSON.stringify({ items: [{ id: 'r1', by: 'zz', by_name: '김철수', created: '2026-12-09 00:00:00.000Z', status: 'submitted', change_type: 'addition', target: 'duties', after_text: 'x' }] }), { status: 200 });
  };
  const kAuth = { resolveGuid: async (env, b) => (b.phone_verify_token === 'good' ? { ok: true, guid: 'G1' } : { ok: false, status: 400, code: 'LOGIN_REQUIRED', message: '로그인' }) };
  const h = makeAgencyProposalHandler({ kAuth, requireAdmin: async (r) => (r.headers.get('authorization') === 'Bearer adm' ? { admin: 'a' } : null), base: 'http://pb', getToken: async () => 't', fetchImpl, now: () => Date.parse('2026-12-10T00:00:00Z') });
  return { h, calls };
}
const form = (o, files = []) => { const fd = new FormData(); for (const [k, v] of Object.entries(o)) fd.set(k, v); for (const f of files) fd.append('files', f); return new Request('http://x/agency-proposals/submit', { method: 'POST', body: fd }); };

test('제출: 로그인 필수, 작성자는 서버가 정하고, 검토 대기로만 저장된다', async () => {
  const store = []; const { h, calls } = mk(store);
  let r = await h.handle(form({ ...ok }), new URL('http://x/agency-proposals/submit'), {}, {});
  assert.equal(r.status, 400); assert.equal((await r.json()).code, 'LOGIN_REQUIRED');
  r = await h.handle(form({ ...ok, phone_verify_token: 'good', by: 'attacker', by_name: '가짜', status: 'published' }, [new File(['x'], 'a.pdf', { type: 'application/pdf' })]), new URL('http://x/agency-proposals/submit'), {}, {});
  const j = await r.json(); assert.equal(j.ok, true); assert.equal(j.status, 'submitted');
  const body = store[0]; assert.equal(body.get('status'), 'submitted'); assert.equal(body.get('by_name'), '도영민'); assert.notEqual(body.get('by'), 'attacker'); assert.match(body.get('by'), /^[0-9a-f]{32}$/);
  assert.equal(body.getAll('attachments').length, 1);
});

test('제출: 동의 없이는 저장하지 않고, 하루 한도를 넘으면 막는다', async () => {
  const store = []; const { h } = mk(store);
  const bad = await h.handle(form({ ...ok, agree: '0', phone_verify_token: 'good' }), new URL('http://x/agency-proposals/submit'), {}, {});
  assert.equal(bad.status, 400); assert.equal(store.length, 0);
  for (let i = 0; i < 5; i++) store.push('x');
  const lim = await h.handle(form({ ...ok, phone_verify_token: 'good' }), new URL('http://x/agency-proposals/submit'), {}, {});
  assert.equal(lim.status, 429);
});

test('이력: 로그인 필요, 이름을 가려 돌려준다 / 관리자 검토는 날짜를 서버가 찍는다', async () => {
  const { h, calls } = mk([]);
  const req = (b) => new Request('http://x/agency-proposals/list', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  assert.equal((await h.handle(req({ code: ok.code }), new URL('http://x/agency-proposals/list'), {}, {})).status, 400);
  const j = await (await h.handle(req({ code: ok.code, phone_verify_token: 'good' }), new URL('http://x/agency-proposals/list'), {}, {})).json();
  assert.equal(j.items[0].by_name, '김*수'); assert.equal(j.items[0].mine, false);
  const rv = (auth, body) => new Request('http://x/admin/agency-proposals/review', { method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const u = new URL('http://x/admin/agency-proposals/review');
  assert.equal((await h.handle(rv('no', { id: 'abc123def456ghi', status: 'verified' }), u, {}, {})).status, 401);
  const pub = await (await h.handle(rv('Bearer adm', { id: 'abc123def456ghi', status: 'published', applied_ver: 'v1.1' }), u, {}, {})).json();
  assert.ok(pub.applied_at && pub.applied_ver === 'v1.1');
  const ver = await (await h.handle(rv('Bearer adm', { id: 'abc123def456ghi', status: 'verified' }), u, {}, {})).json();
  assert.ok(ver.verified_at);
});

test('화면: 상단 갱신 제안 단추가 naviweb.kr 의 제안 페이지를 연다', () => {
  const w = readFileSync(new URL('../webapp.html', import.meta.url), 'utf8');
  const i = w.indexOf("addEventListener('hondi-agency-sp'"), j = w.indexOf('if (window.parent !== window && window.EmbedDelegate) {');
  assert.ok(i > 0 && i < j, '기관 대화 이벤트 수신은 iframe 조건 밖(폰 직접 열기)에 있어야 한다');
  assert.ok(w.includes("id = 'agency-propose'") && w.includes('https://naviweb.kr/agency-proposal.html?code='));
  const p = readFileSync(new URL('../pages/agency-proposal.html', import.meta.url), 'utf8');
  assert.ok(p.includes('location.replace(to)') && p.includes('https://naviweb.kr/agency-proposal.html'));   // 본체는 naviweb.kr(mail 저장소)
  const m = readFileSync(new URL('../pb_migrations/1796400005_created_agency_proposals.js', import.meta.url), 'utf8');
  assert.ok(m.includes('"listRule": null') && m.includes('verified_at') && m.includes('applied_at'));
});
