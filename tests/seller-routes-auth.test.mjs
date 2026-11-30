// 업체(판매자) 경로의 본인 확인·소유권, 그리고 L1 주소의 점 경로 차단 (2026-11-30)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../worker.js';

const SECRET = 'sec';
const pvt = (id, ttl = 3600000) => { const p = `${id}:${Date.now() + ttl}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('hex'); };
const users = [{ guid: 'g-alice', handle: 'tid-alice', pubkey_ed25519: 'k' }, { guid: 'g-bob', handle: 'tid-bob', pubkey_ed25519: 'k' }];
const A = { phone_verify_token: pvt('tid-alice') }, B = { phone_verify_token: pvt('tid-bob') };
const env = { PHONE_VERIFY_SECRET: SECRET, SIMPLE_AUTH_TEST: '1', GOPANG_MASTER_KEY: 'master-key-for-test-only-0123456789', L1_ADMIN_EMAIL: 'a', L1_ADMIN_PASSWORD: 'b' };
let db, calls;
const reset = () => {
  calls = [];
  db = {
    biz_suppliers: [{ id: 'sup1', seller_guid: 'g-alice', name: '공급' }],
    biz_staff: [{ id: 'stf1', seller_guid: 'g-alice', name: '직원', contact: '010', record_type: 'employee', status: 'active' }],
    biz_staff_tasks: [{ id: 'tsk1', seller_guid: 'g-alice', title: '업무', status: 'todo' }],
    seller_reviews: [{ id: 'rev1', seller_guid: 'g-alice', rating: 5, text: '좋음' }],
    seller_products: [{ id: 'prd1', seller_guid: 'g-alice', product_id: 'p1', name: '귤', price: 1000, stock_qty: 3 }],
    order_queue: [], profiles_victim: [],
  };
};
async function mockFetch(url, opts = {}) {
  const u = new URL(String(url)); const m = opts.method || 'GET'; const f = u.searchParams.get('filter') || '';
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (u.pathname.includes('auth-with-password')) return J({ token: 'adm' });
  if (u.pathname.includes('/collections/profiles/')) {
    if (m !== 'GET') calls.push(`${m} ${u.pathname}`);
    return J({ items: users.filter((x) => f.includes(`'${x.handle}'`) || f.includes(`'${x.guid}'`)) });
  }
  const hit = u.pathname.match(/\/api\/collections\/(\w+)\/records(?:\/(.*))?$/);
  if (!hit) return J({ items: [] });
  const [, col, id] = hit; calls.push(`${m} ${u.pathname}`);
  if ((opts.headers || {}).Authorization !== 'Bearer adm') return J({}, 403);
  const rows = db[col] || [];
  if (id !== undefined) {
    const r = rows.find((x) => x.id === id);
    if (!r) return J({}, 404);
    if (m === 'PATCH') Object.assign(r, JSON.parse(opts.body));
    return J(r);
  }
  if (m === 'POST') { const r = { id: 'new' + rows.length, ...JSON.parse(opts.body) }; rows.push(r); return J(r); }
  const conds = [...f.matchAll(/(?<![<>])\b(\w+)='([^']*)'/g)].map((c) => [c[1], c[2]]);
  return J({ items: rows.filter((r) => conds.every(([k, v]) => r[k] === v)) });
}
async function call(path, body, method = 'POST') {
  const real = globalThis.fetch; globalThis.fetch = mockFetch;
  try {
    const r = await worker.fetch(new Request('https://hondi-proxy.example' + path, { method, headers: { 'Content-Type': 'application/json', Origin: 'https://market.naviweb.kr' }, body: method === 'GET' ? undefined : JSON.stringify(body) }), env, { waitUntil() {} });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  } finally { globalThis.fetch = real; }
}
const requests = [
  ['/biz/suppliers/list', {}], ['/biz/staff/list', {}], ['/biz/staff-tasks/list', {}],
  ['/biz/inventory/reorder-suggestions', {}], ['/biz/finance/revenue-report', {}],
  ['/biz/suppliers/save', { name: '새' }], ['/biz/suppliers/save', { id: 'sup1', name: '바꿈' }],
  ['/biz/staff/save', { name: '새', record_type: 'employee', status: 'active' }], ['/biz/staff/save', { id: 'stf1', name: '바꿈', record_type: 'employee', status: 'terminated' }],
  ['/biz/staff-tasks/save', { title: '새' }], ['/biz/staff-tasks/save', { id: 'tsk1', status: 'done' }],
  ['/biz/products/set-cost-price', { product_id: 'p1', cost_price: 1 }], ['/biz/reviews/reply', { review_id: 'rev1', reply_text: '답글' }],
];
const sellerKey = (path) => (path === '/biz/products/set-cost-price' || /list|reorder|revenue/.test(path) ? 'guid' : 'seller_guid');

test('업체 요청 13가지: 증명이 없으면 401, 남의 계정을 지정하면 403 — 자료를 읽거나 바꾸지 않는다', async () => {
  for (const [path, body] of requests) {
    for (const [name, extra, status] of [['증명 없음', { [sellerKey(path)]: 'g-alice' }, 401], ['증명·guid 모두 없음', {}, 401],
      ['남의 증명', { [sellerKey(path)]: 'g-alice', ...B }, 403], ['만료', { [sellerKey(path)]: 'g-alice', phone_verify_token: pvt('tid-alice', -1000) }, 401]]) {
      reset(); const before = JSON.stringify(db);
      const r = await call(path, { ...body, ...extra });
      assert.equal(r.status, status, `${path} ${name}`);
      assert.equal(JSON.stringify(db), before, `${path} ${name}`);
      assert.deepEqual(calls, [], `${path} ${name}`);
    }
  }
});

test('남의 레코드 id 로는 수정할 수 없다(본인 계정으로 로그인해도)', async () => {
  for (const [path, body, status] of [
    ['/biz/suppliers/save', { id: 'sup1', name: '탈취' }, 404], ['/biz/staff/save', { id: 'stf1', name: '탈취', record_type: 'employee', status: 'active' }, 404],
    ['/biz/staff-tasks/save', { id: 'tsk1', status: 'done' }, 404], ['/biz/reviews/reply', { review_id: 'rev1', reply_text: 'x' }, 403]]) {
    reset(); const before = JSON.stringify(db);
    assert.equal((await call(path, { ...body, ...B })).status, status, path);
    assert.equal(JSON.stringify(db), before, path);
  }
});

test('남의 목록은 내 것에 섞이지 않는다', async () => {
  reset();
  for (const [p, k] of [['/biz/suppliers/list', 'suppliers'], ['/biz/staff/list', 'staff'], ['/biz/staff-tasks/list', 'tasks']]) {
    const r = await call(p, { ...B });
    assert.deepEqual([r.status, r.data.guid, r.data[k]], [200, 'g-bob', []], p);
  }
});

test('저장 id 에 다른 경로를 넣을 수 없다', async () => {
  for (const id of ['../../profiles/records/x', '..', '%2e%2e/x', 'a?b', 'a/b']) {
    for (const [path, body] of [['/biz/suppliers/save', { name: 'n' }], ['/biz/staff/save', { name: 'n', record_type: 'employee', status: 'active' }], ['/biz/staff-tasks/save', {}]]) {
      reset();
      assert.equal((await call(path, { ...body, id, ...B })).status, 400, `${path} ${id}`);
      assert.deepEqual(calls, []);
    }
  }
});

test('개별 확인이 없는 경로도 점 경로는 L1 에 보내지 않는다(전체 차단)', async () => {
  const send = (id) => call('/biz/reservation/status', { reservation_id: id, actor_guid: 'g', seller_guid: 'g', new_status: 'cancelled' }, 'PATCH');
  reset(); await send('plain1');
  assert.ok(calls.some((c) => c.endsWith('/reservations/records/plain1')), '일반 id 는 L1 까지 간다');
  for (const id of ['../../vault/records/x', '../../vault/records/x?y=', '.%2e/.%2E/vault/records/x', '.\t./.\n./vault/records/x', '..\\..\\vault\\records\\x', '../../vault/records/x ']) {
    reset(); await send(id);
    assert.deepEqual(calls.filter((c) => /\/(reservations|vault)(\/|$)/.test(c)), [], JSON.stringify(id));
  }
});

test('본인: 조회·등록·수정·원가·답글이 된다(guid 를 안 보내도 로그인 계정으로 처리)', async () => {
  reset();
  const l = await call('/biz/suppliers/list', { ...A });
  assert.deepEqual([l.status, l.data.guid, l.data.suppliers.length], [200, 'g-alice', 1]);
  for (const [path, body] of requests) {
    const r = await call(path, { ...body, ...A });
    assert.equal(r.status, 200, `${path} ${JSON.stringify(body)} ${JSON.stringify(r.data).slice(0, 150)}`);
  }
  assert.equal(db.biz_suppliers.find((x) => x.id === 'sup1').name, '바꿈');
  assert.equal(db.seller_products[0].cost_price, 1);
  assert.equal(db.seller_reviews[0].reply_text, '답글');
  assert.ok(db.biz_suppliers.every((x) => x.seller_guid === 'g-alice'));
  assert.ok(!JSON.stringify(db).includes(A.phone_verify_token));
});

test('리뷰 목록은 공개로 두되 필터 문자열은 보호한다', async () => {
  reset();
  assert.equal((await call('/biz/reviews/list?guid=g-alice', null, 'GET')).data.reviews.length, 1);
  assert.equal((await call(`/biz/reviews/list?guid=${encodeURIComponent("x' || seller_guid!='")}`, null, 'GET')).status, 400);
});
