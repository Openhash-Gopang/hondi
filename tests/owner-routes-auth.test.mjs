// 일정 · 프로젝트 상태 · 공용 PC 원문 전달 — 본인 로그인 증명과 소유권 확인 (2026-11-30)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../worker.js';

const SECRET = 'sec';
const MASTER = 'master-key-for-test-only-0123456789';
const pvt = (id, ttl = 3600000) => { const p = `${id}:${Date.now() + ttl}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('hex'); };
const walletTok = (ipv6, svc = 'p2p-signal') => { const p = Buffer.from(JSON.stringify({ svc, ipv6, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url'); return p + '.' + crypto.createHmac('sha256', MASTER).update(p).digest('base64url'); };
const users = [
  { id: 'a', guid: 'g-alice', handle: 'tid-alice', pubkey_ed25519: 'k' },
  { id: 'b', guid: 'g-bob', handle: 'tid-bob', pubkey_ed25519: 'k' },
  { id: 'c', guid: 'g-nokey', handle: 'tid-nokey' },
];
const A = { phone_verify_token: pvt('tid-alice') };
const B = { phone_verify_token: pvt('tid-bob') };

let db, l1Calls;
const kv = new Map();
const env = { PHONE_VERIFY_SECRET: SECRET, SIMPLE_AUTH_TEST: '1', GOPANG_MASTER_KEY: MASTER, L1_ADMIN_EMAIL: 'a', L1_ADMIN_PASSWORD: 'b',
  QR_SESSIONS_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } } };
const reset = () => {
  kv.clear(); l1Calls = [];
  db = {
    citizen_schedule: [{ id: 'sch000000000001', user_guid: 'g-alice', title: '병원', status: 'upcoming' }],
    project_states: [{ id: 'prj000000000001', project_id: 'p-1', guid: 'g-alice', goal: '원래 목표', status: 'awaiting_human_action' }],
  };
};
// L1 흉내: 두 컬렉션은 관리자 토큰이 있어야 한다. 필터는 field='v' / field="v" 의 AND 만 해석한다.
async function mockFetch(url, opts = {}) {
  const u = new URL(String(url)); const m = opts.method || 'GET';
  const f = u.searchParams.get('filter') || '';
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (u.pathname.includes('auth-with-password')) return J({ token: 'adm' });
  if (u.pathname.includes('/collections/profiles/')) return J({ items: users.filter((x) => f.includes(`'${x.handle}'`) || f.includes(`'${x.guid}'`)) });
  const hit = u.pathname.match(/\/api\/collections\/(citizen_schedule|project_states)\/records(?:\/(.*))?$/);
  if (!hit) { l1Calls.push(`${m} ${u.pathname}`); return J({ items: [] }); }
  const [, col, id] = hit; l1Calls.push(`${m} ${u.pathname}`);
  if ((opts.headers || {}).Authorization !== 'Bearer adm') return J({}, 403);
  const rows = db[col];
  if (id !== undefined) {
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) return J({}, 404);
    if (m === 'GET') return J(rows[i]);
    if (m === 'PATCH') { Object.assign(rows[i], JSON.parse(opts.body)); return J(rows[i]); }
    if (m === 'DELETE') { rows.splice(i, 1); return new Response(null, { status: 204 }); }
  }
  if (m === 'POST') { const r = { id: 'new' + rows.length, ...JSON.parse(opts.body) }; rows.push(r); return J(r); }
  const conds = [...f.matchAll(/(\w+)=(?:'([^']*)'|"([^"]*)")/g)].map((c) => [c[1], c[2] ?? c[3]]);
  return J({ items: rows.filter((r) => conds.every(([k, v]) => r[k] === v)) });
}
async function call(path, body, method = 'POST') {
  const real = globalThis.fetch; globalThis.fetch = mockFetch;
  try {
    const r = await worker.fetch(new Request('https://hondi-proxy.example' + path, { method, headers: { 'Content-Type': 'application/json', Origin: 'https://naviweb.kr' }, body: method === 'GET' ? undefined : JSON.stringify(body) }), env, { waitUntil() {} });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  } finally { globalThis.fetch = real; }
}
const snapshot = () => JSON.stringify([db, [...kv]]);

const attacks = (guid) => [
  ['/schedule/list', { guid }],
  ['/schedule/save', { guid, title: '끼워넣기', scheduled_at: '2026-12-01T00:00:00Z' }],
  ['/schedule/save', { guid, id: 'sch000000000001', status: 'done' }],
  ['/schedule/delete', { guid, id: 'sch000000000001' }],
  ['/orchestration/project-state/save', { guid, project_id: 'p-1', goal: '덮어쓰기', status: 'abandoned' }],
  ['/orchestration/project-state/query', { guid }],
  ['/pdv/relay/push', { guid, sealed: { x: 1 } }],
  ['/pdv/relay/pull', { guid }],
  ['/pdv/relay/ack', { guid, ids: [crypto.createHash('sha256').update('"s"').digest('hex')] }],
];

test('아홉 요청 모두: 증명이 없거나, 남의 증명이거나, 만료·위조면 거절하고 아무것도 읽거나 바꾸지 않는다', async () => {
  const cases = [
    ['증명 없음', {}, 401], ['남의 전화 토큰', B, 403], ['남의 지갑 토큰', { gopang_token: walletTok('g-bob') }, 403],
    ['만료', { phone_verify_token: pvt('tid-alice', -1000) }, 401], ['위조', { phone_verify_token: pvt('tid-alice').slice(0, -2) + '00' }, 401],
    ['다른 용도 토큰', { gopang_token: walletTok('g-alice', 'ai') }, 401],
  ];
  for (const [path, body] of attacks('g-alice')) for (const [name, proof, status] of cases) {
    reset(); kv.set('pdvrelay:g-alice', JSON.stringify([{ sealed: 's', ts: 1 }]));
    const before = snapshot();
    const r = await call(path, { ...body, ...proof });
    assert.equal(r.status, status, `${path} ${name}`);
    assert.equal(snapshot(), before, `${path} ${name}: 상태 불변`);
    assert.deepEqual(l1Calls, [], `${path} ${name}: 자료 조회 없음`);
    assert.ok(!r.data.items, `${path} ${name}: 내용 없음`);
  }
});

test('공개키가 등록되지 않은 계정의 지갑 토큰은 받지 않는다', async () => {
  reset();
  assert.equal((await call('/schedule/list', { guid: 'g-nokey', gopang_token: walletTok('g-nokey') })).status, 401);
});

test('옛 GET 방식(guid 만)은 아무것도 주지 않는다', async () => {
  reset(); kv.set('pdvrelay:g-alice', JSON.stringify([{ sealed: 's', ts: 1 }]));
  for (const p of ['/schedule/list?guid=g-alice', '/pdv/relay/pull?guid=g-alice', '/orchestration/project-state/query?guid=g-alice']) {
    const r = await call(p, null, 'GET');
    assert.ok(r.status >= 400, p);
    assert.ok(!r.data.items, p);
  }
  assert.ok(kv.has('pdvrelay:g-alice'), '대기열은 남아 있다');
});

test('로그인한 사람도 남의 일정 id 는 수정·삭제할 수 없다', async () => {
  reset(); const before = snapshot();
  assert.equal((await call('/schedule/save', { guid: 'g-bob', id: 'sch000000000001', title: '바꿈', ...B })).status, 404);
  assert.equal((await call('/schedule/delete', { guid: 'g-bob', id: 'sch000000000001', ...B })).status, 404);
  assert.equal(snapshot(), before);
});

test('일정 id 로 다른 컬렉션을 가리킬 수 없다', async () => {
  for (const id of ['../../profiles/records/a', 'x/../../project_states/records/prj000000000001', 'a?x=1', 'a#b', '%2e%2e']) {
    for (const path of ['/schedule/delete', '/schedule/save']) {
      reset();
      assert.equal((await call(path, { guid: 'g-bob', id, ...B })).status, 400, `${path} ${id}`);
      assert.deepEqual(l1Calls, []);
    }
  }
});

test('로그인한 사람도 남의 project_id 를 덮어쓸 수 없다', async () => {
  reset(); const before = snapshot();
  const r = await call('/orchestration/project-state/save', { guid: 'g-bob', project_id: 'p-1', goal: '덮어쓰기', status: 'abandoned', ...B });
  assert.equal(r.status, 403);
  assert.equal(snapshot(), before);
});

test('필터 문자열에 끼워 넣는 값은 거절한다', async () => {
  reset();
  assert.equal((await call('/orchestration/project-state/save', { guid: 'g-bob', project_id: 'x" || guid!="', goal: 'g', status: 's', ...B })).status, 400);
  assert.equal((await call('/orchestration/project-state/query', { guid: 'g-bob', status: 'x" || guid!="', ...B })).status, 400);
  assert.equal((await call('/schedule/list', { guid: "g-bob' || user_guid!='", ...B })).status, 400);
  assert.deepEqual(l1Calls, []);
});

test('본인: 일정 조회·추가·완료·삭제', async () => {
  reset();
  const l = await call('/schedule/list', { guid: 'g-alice', ...A });
  assert.deepEqual([l.status, l.data.items.length], [200, 1]);
  const n = await call('/schedule/save', { guid: 'g-alice', title: '새 일정', scheduled_at: '2026-12-01T00:00:00Z', ...A });
  assert.equal(n.status, 200); assert.equal(n.data.item.user_guid, 'g-alice');
  const d = await call('/schedule/save', { guid: 'g-alice', id: 'sch000000000001', status: 'done', ...A });
  assert.deepEqual([d.status, d.data.item.status, d.data.item.title], [200, 'done', '병원']);
  assert.equal((await call('/schedule/delete', { guid: 'g-alice', id: 'sch000000000001', ...A })).status, 200);
  assert.equal((await call('/schedule/delete', { guid: 'g-alice', id: 'sch000000000001', ...A })).status, 200, '이미 없으면 성공');
  assert.equal(db.citizen_schedule.length, 1);
});

test('본인: 지갑 토큰, 그리고 쿠키가 다른 계정이어도 지갑 토큰이 맞으면 통과', async () => {
  reset();
  assert.equal((await call('/schedule/list', { guid: 'g-alice', gopang_token: walletTok('g-alice') })).status, 200);
  assert.equal((await call('/schedule/list', { guid: 'g-alice', ...B, gopang_token: walletTok('g-alice') })).status, 200);
});

test('본인: 프로젝트 상태 저장·갱신·조회(증명은 저장하지 않는다)', async () => {
  reset();
  const body = { guid: 'g-alice', project_id: 'p-2', goal: '새 목표', status: 'awaiting_human_action', ...A };
  assert.equal((await call('/orchestration/project-state/save', body)).status, 200);
  assert.equal((await call('/orchestration/project-state/save', { ...body, goal: '고친 목표' })).status, 200);
  assert.equal(db.project_states.length, 2);
  assert.ok(!JSON.stringify(db).includes(A.phone_verify_token));
  const q = await call('/orchestration/project-state/query', { guid: 'g-alice', ...A });
  assert.deepEqual([q.status, q.data.items.map((i) => i.goal).sort()], [200, ['고친 목표', '원래 목표']]);
});

test('본인: 가져가도 지워지지 않고, 저장했다고 알린 항목만 지운다', async () => {
  reset();
  const tok = { gopang_token: walletTok('g-alice') };
  const pull = async () => (await call('/pdv/relay/pull', { guid: 'g-alice', ...tok })).data.items;
  for (const c of ['x', 'y']) assert.equal((await call('/pdv/relay/push', { guid: 'g-alice', sealed: { c }, ...A })).status, 200);
  const first = await pull();
  assert.deepEqual(first.map((i) => i.sealed), [{ c: 'x' }, { c: 'y' }]);
  assert.deepEqual(await pull(), first, '두 번 가져가도 그대로');
  // 가져간 뒤에 새로 들어온 항목은 지우기에 휩쓸리지 않는다
  await call('/pdv/relay/push', { guid: 'g-alice', sealed: { c: 'z' }, ...A });
  const r = await call('/pdv/relay/ack', { guid: 'g-alice', ids: [first[0].id], ...tok });
  assert.deepEqual([r.status, r.data.removed, r.data.remaining], [200, 1, 2]);
  assert.deepEqual((await pull()).map((i) => i.sealed.c), ['y', 'z']);
  const rest = (await pull()).map((i) => i.id);
  assert.equal((await call('/pdv/relay/ack', { guid: 'g-alice', ids: rest, ...tok })).data.remaining, 0);
  assert.ok(!kv.has('pdvrelay:g-alice'));
});

test('지우기 알림: ids 가 없으면 거절하고, 남의 대기열은 건드리지 못한다', async () => {
  reset();
  await call('/pdv/relay/push', { guid: 'g-alice', sealed: { c: 'x' }, ...A });
  const id = (await call('/pdv/relay/pull', { guid: 'g-alice', ...A })).data.items[0].id;
  assert.equal((await call('/pdv/relay/ack', { guid: 'g-alice', ...A })).status, 400);
  assert.equal((await call('/pdv/relay/ack', { guid: 'g-bob', ids: [id], ...B })).status, 200);
  assert.equal(JSON.parse(kv.get('pdvrelay:g-alice')).length, 1);
});

test('남은 항목의 보관 기한은 늘어나지 않는다', async () => {
  reset(); const puts = []; const orig = env.QR_SESSIONS_KV.put;
  kv.set('pdvrelay:g-alice', JSON.stringify([{ sealed: 'a', ts: Date.now() - 500000 }, { sealed: 'b', ts: Date.now() - 400000 }]));
  env.QR_SESSIONS_KV.put = async (k, v, o) => { puts.push(o); kv.set(k, v); };
  try {
    const items = (await call('/pdv/relay/pull', { guid: 'g-alice', ...A })).data.items;
    await call('/pdv/relay/ack', { guid: 'g-alice', ids: [items[0].id], ...A });
  } finally { env.QR_SESSIONS_KV.put = orig; }
  assert.ok(puts[0].expirationTtl >= 60 && puts[0].expirationTtl <= 201, String(puts[0].expirationTtl));
});

test('화면 코드: 세 호출부가 POST 로 증명을 보낸다', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  const rec = read('src/gopang/pdv/record.js'), wal = read('gopang-wallet.js'), sch = read('schedule.html');
  assert.ok(!/project-state\/query'\s*\+/.test(rec));
  assert.equal((rec.match(/\.\.\.\(await pdvProof\(guid\)\)/g) || []).length >= 2, true);
  assert.ok(!wal.includes('/pdv/relay/pull?'));
  assert.ok(wal.includes('...(await relayProof(guid, global.gopangWallet))'));
  assert.ok(!/fetch\(`\$\{WORKER_URL\}\/schedule\//.test(sch));
  assert.equal((sch.match(/api\('\/schedule\//g) || []).length, 4);
});
