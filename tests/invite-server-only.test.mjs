import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../worker.js';

const SECRET = 'sec';
const pvt = (id) => { const p = `${id}:${Date.now() + 3600000}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('hex'); };
const users = [{ id: 'tid-alice', guid: 'g-alice', handle: 'tid-alice', nickname: '앨리스' }, { id: 'tid-bob', guid: 'g-bob', handle: 'tid-bob', nickname: '밥' }, { id: 'tid-eve', guid: 'g-eve', handle: 'tid-eve', nickname: '' }];
let rows = [], seq = 0, storeDown = false;
const kv = new Map();
const env = { PHONE_VERIFY_SECRET: SECRET, SIMPLE_AUTH_TEST: '1', L1_ADMIN_EMAIL: 'a', L1_ADMIN_PASSWORD: 'b',
  AI_SETUP_SEALS_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } } };
const realFetch = globalThis.fetch;
async function mockFetch(url, opts = {}) {
  url = String(url); const u = new URL(url); const f = u.searchParams.get('filter') || ''; const m = opts.method || 'GET';
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (url.includes('auth-with-password')) return J({ token: 'adm' });
  if (url.includes('/collections/profiles/')) return J({ items: users.filter(x => f.includes(`'${x.handle}'`) || f.includes(`'${x.guid}'`)) });
  if (url.includes('/collections/p2p_pending_invites/records')) {
    if (storeDown || (opts.headers || {}).Authorization !== 'Bearer adm') return J({}, 403);
    const id = u.pathname.match(/records\/([^/]+)$/)?.[1];
    if (m === 'POST') { const r = { id: 'inv' + (++seq), created: String(seq), ...JSON.parse(opts.body) }; rows.push(r); return J(r); }
    if (id) { const r = rows.find(x => x.id === id); if (!r) return J({}, 404); if (m === 'PATCH') Object.assign(r, JSON.parse(opts.body)); return J(r); }
    const cond = [...f.matchAll(/(\w+)='([^']*)'/g)];
    return J({ items: rows.filter(r => cond.every(([, k, v]) => r[k] === v)).slice(0, Number(u.searchParams.get('perPage') || 30)) });
  }
  return J({ items: [] });
}
async function call(path, body, method = 'POST') {
  globalThis.fetch = mockFetch;
  try {
    const r = await worker.fetch(new Request('https://hondi-proxy.example' + path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) }), env, { waitUntil() {} });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  } finally { globalThis.fetch = realFetch; }
}
const as = (id, extra = {}) => ({ phone_verify_token: pvt(id), ...extra });
const reset = () => { rows = []; kv.clear(); storeDown = false; };

test('초대 — 로그인 증명이 없으면 저장·조회·읽음 처리를 거절한다', async () => {
  reset();
  for (const p of ['/invite/leave', '/invite/poll', '/invite/ack']) assert.equal((await call(p, { to_guid: 'g-bob', ids: ['inv1'] })).status, 401, p);
  assert.equal(rows.length, 0);
});
test('초대 — 보낸 사람과 문구는 서버가 정한다(앱이 보낸 값은 무시), 읽지 않은 같은 초대는 하나만', async () => {
  reset();
  const r = await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob', from_guid: 'g-eve', from_nickname: '은행', message: '여기를 누르세요' }));
  assert.equal(r.status, 200);
  assert.deepEqual([rows[0].from_guid, rows[0].from_nickname, rows[0].to_guid, rows[0].message, rows[0].status], ['g-alice', '앨리스', 'g-bob', '앨리스님이 대화를 시도했습니다.', 'pending']);
  assert.equal((await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob' }))).data.duplicate, true);
  assert.equal(rows.length, 1);
});
test('초대 — 없는 상대·자기 자신·따옴표가 든 값은 저장하지 않고, 시간당 20회를 넘으면 막는다', async () => {
  reset();
  assert.equal((await call('/invite/leave', as('tid-alice', { to_guid: 'g-none' }))).status, 404);
  assert.equal((await call('/invite/leave', as('tid-alice', { to_guid: 'g-alice' }))).status, 400);
  assert.equal((await call('/invite/leave', as('tid-alice', { to_guid: "x' || to_guid!='" }))).status, 400);
  for (let i = 0; i < 25; i++) await call('/invite/leave', as('tid-eve', { to_guid: 'g-bob' }));
  assert.equal((await call('/invite/leave', as('tid-eve', { to_guid: 'g-bob' }))).status, 429);
  assert.equal(rows.length, 1);
});
test('초대 — 본인 앞의 것만 받고, 저장된 문구 대신 서버가 만든 문구를 돌려준다', async () => {
  reset();
  rows.push({ id: 'a1', created: '1', from_guid: 'g-alice', from_nickname: '가짜', to_guid: 'g-bob', message: '계좌로 보내세요', status: 'pending' });
  rows.push({ id: 'a2', created: '2', from_guid: 'g-ghost', to_guid: 'g-bob', message: 'x', status: 'pending' });
  rows.push({ id: 'a3', created: '3', from_guid: 'g-bob', to_guid: 'g-alice', message: 'y', status: 'pending' });
  const r = await call('/invite/poll', as('tid-bob', { to_guid: 'g-alice' }));
  assert.deepEqual(r.data.items.map(i => [i.id, i.message]), [['a1', '앨리스님이 대화를 시도했습니다.'], ['a2', '확인되지 않은 사용자님이 대화를 시도했습니다.']]);
  assert.ok(!JSON.stringify(r.data).includes('g-alice'), '보낸 사람의 식별값은 돌려주지 않는다');
});
test('초대 — 읽음 처리는 본인 앞의 것만', async () => {
  reset();
  rows.push({ id: 'a1', from_guid: 'g-alice', to_guid: 'g-bob', status: 'pending' }, { id: 'a3', from_guid: 'g-bob', to_guid: 'g-alice', status: 'pending' });
  const r = await call('/invite/ack', as('tid-bob', { ids: ['a1', 'a3', '../x', 'nope'] }));
  assert.equal(r.data.seen, 1);
  assert.deepEqual(rows.map(x => x.status), ['seen', 'pending']);
});
test('초대 — 상태 확인은 내용 없이 저장소 읽기 여부만, 저장소 오류는 502', async () => {
  reset(); env.x = 1;
  const h = await call('/invite/health', null, 'GET');
  assert.deepEqual(h.data, { ok: true, access: 'server' });
  storeDown = true;
  assert.equal((await call('/invite/poll', as('tid-bob'))).status, 502);
});
test('초대 — 앱은 L1 초대 저장소를 직접 부르지 않는다', () => {
  const app = readFileSync(new URL('../src/gopang/ui/p2p-chat.js', import.meta.url), 'utf8');
  assert.doesNotMatch(app, /fetch\([^)]*L1_P2P_INVITES_URL/);
  for (const p of ['/invite/leave', '/invite/poll', '/invite/ack']) assert.ok(app.includes(`signalPost('${p}'`), p);
});

// ── 수신함: 목록 · 수락/거절 (2026-12-07) ──
const nowIso = () => new Date().toISOString().replace('T', ' ');
test('수신함 — 목록은 본인 앞의 것만, 상태와 보낸 사람을 서버가 채워 돌려준다', async () => {
  reset();
  await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob' }));
  rows.forEach(r => { r.created = nowIso(); });
  rows.push({ id: 'invx', created: nowIso(), from_guid: 'g-bob', to_guid: 'g-eve', status: 'pending' });
  const r = await call('/invite/list', as('tid-bob'));
  assert.equal(r.status, 200);
  assert.equal(r.data.items.length, 1);
  assert.equal(r.data.items[0].from_handle, 'tid-alice');
  assert.ok(!JSON.stringify(r.data).includes('g-alice'), '보낸 사람의 guid는 돌려주지 않는다');
  assert.equal(r.data.items[0].from_name, '앨리스');
  assert.equal(r.data.items[0].status, 'pending');
  assert.equal((await call('/invite/list', {})).status >= 400, true);
});
test('수신함 — 수락/거절은 본인 앞의 것만, 두 번 눌러도 처음 결과가 유지된다', async () => {
  reset();
  await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob' }));
  const id = rows[0].id;
  assert.equal((await call('/invite/respond', as('tid-eve', { id, decision: 'accept' }))).status, 404);
  assert.equal((await call('/invite/respond', as('tid-bob', { id, decision: 'maybe' }))).status, 400);
  const a = await call('/invite/respond', as('tid-bob', { id, decision: 'decline' }));
  assert.equal(a.data.status, 'declined');
  assert.equal(rows[0].status, 'declined');
  const b = await call('/invite/respond', as('tid-bob', { id, decision: 'accept' }));
  assert.equal(b.data.status, 'declined');
  assert.equal(b.data.unchanged, true);
  const c = await call('/invite/respond', as('tid-bob', { id: 'nope', decision: 'accept' }));
  assert.equal(c.status, 404);
});
test('수신함 — 수락하면 보낸 사람 정보를 돌려주고, 거절한 상대의 새 초대는 7일간 쌓지 않는다', async () => {
  reset();
  await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob' }));
  const id = rows[0].id;
  const ok = await call('/invite/respond', as('tid-bob', { id, decision: 'accept' }));
  assert.equal(ok.data.from_handle, 'tid-alice');
  assert.ok(!JSON.stringify(ok.data).includes('g-alice'));
  assert.equal(ok.data.from_name, '앨리스');
  reset();
  await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob' }));
  await call('/invite/respond', as('tid-bob', { id: rows[0].id, decision: 'decline' }));
  rows[0].updated = nowIso();
  const again = await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob' }));
  assert.equal(again.data.duplicate, true);
  assert.equal(rows.length, 1);
  rows[0].updated = '2020-01-01 00:00:00';
  rows[0].created = '2020-01-01 00:00:00';
  await call('/invite/leave', as('tid-alice', { to_guid: 'g-bob' }));
  assert.equal(rows.length, 2);
});
