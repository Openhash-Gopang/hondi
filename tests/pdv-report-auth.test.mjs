import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import worker from '../worker.js';

const SECRET = 'sec';
const MASTER = 'master-key-for-test-only-0123456789';
const pvt = (id) => { const p = `${id}:${Date.now() + 3600000}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('hex'); };
const users = [{ id: 'tid-alice', guid: 'g-alice', handle: 'tid-alice', pubkey_ed25519: 'k' }, { id: 'tid-bob', guid: 'g-bob', handle: 'tid-bob', pubkey_ed25519: 'k' }];
const walletTok = (ipv6, svc = 'p2p-signal') => { const p = Buffer.from(JSON.stringify({ svc, ipv6, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url'); return p + '.' + crypto.createHmac('sha256', MASTER).update(p).digest('base64url'); };
let rows = [], writes = [];
const kv = new Map();
const env = { PHONE_VERIFY_SECRET: SECRET, SIMPLE_AUTH_TEST: '1', GOPANG_MASTER_KEY: MASTER, L1_ADMIN_EMAIL: 'a', L1_ADMIN_PASSWORD: 'b',
  AI_SETUP_SEALS_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } } };
const realFetch = globalThis.fetch;
// L1 흉내: pdv_records 는 관리자 토큰이 있어야만 만들 수 있다(공개 생성 권한을 닫은 상태)
async function mockFetch(url, opts = {}) {
  url = String(url); const f = new URL(url).searchParams.get('filter') || ''; const m = opts.method || 'GET';
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (url.includes('auth-with-password')) return J({ token: 'adm' });
  if (url.includes('/collections/profiles/')) return J({ items: users.filter(x => f.includes(`'${x.handle}'`) || f.includes(`'${x.guid}'`)) });
  if (url.includes('/collections/pdv_records/records')) {
    const admin = (opts.headers || {}).Authorization === 'Bearer adm';
    if (m === 'POST') { writes.push(admin); if (!admin) return J({}, 403); rows.push(JSON.parse(opts.body)); return J({ id: 'r' + rows.length }); }
    return admin ? J({ items: [] }) : J({}, 403);
  }
  return J({ items: [] });
}
async function call(w, path, body, method = 'POST') {
  globalThis.fetch = mockFetch;
  try {
    const r = await w.fetch(new Request('https://hondi-proxy.example' + path, { method, headers: { 'Content-Type': 'application/json', Origin: 'https://naviweb.kr' }, body: method === 'GET' ? undefined : JSON.stringify(body) }), env, { waitUntil() {} });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  } finally { globalThis.fetch = realFetch; }
}
async function withFlag(value, fn) {
  const src = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const re = /const PDV_REPORT_AUTH_REQUIRED = (true|false);/;
  assert.match(src, re);
  const tmp = new URL(`../.worker-pdv-${value}.tmp.mjs`, import.meta.url);
  writeFileSync(tmp, src.replace(re, `const PDV_REPORT_AUTH_REQUIRED = ${value};`));
  try { return await fn((await import(tmp.href)).default); } finally { rmSync(tmp, { force: true }); }
}
const rep = (guid, extra = {}) => ({ ...extra, report: { svc: 'gopang', type: 'session_end', session_id: 's-' + guid + '-' + rows.length, who: { ipv6: guid }, content_hash: 'ab'.repeat(32), what: { summary: '비밀 내용' } } });
const reset = () => { rows = []; writes = []; kv.clear(); };

test('PDV — 서버는 관리자 권한으로만 기록한다(공개 생성 권한이 닫혀도 동작)', async () => {
  reset();
  const r = await call(worker, '/pdv/report', rep('g-alice', { phone_verify_token: pvt('tid-alice') }));
  assert.equal(r.status, 200);
  assert.deepEqual(writes, [true]);
  assert.ok(!JSON.stringify(rows).includes('비밀 내용'), '평문은 저장하지 않는다');
});
test('PDV — worker.js 의 모든 pdv_records 생성은 관리자 토큰을 붙인다', () => {
  const src = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const parts = src.split('/api/collections/pdv_records/records`, {').slice(1);
  const creates = parts.map(p => p.slice(0, 220)).filter(p => /method:\s*'POST'/.test(p));
  assert.equal(creates.length, 5);
  for (const c of creates) assert.match(c, /Authorization/);
});
test('PDV — 1단계: 증명이 없거나 다른 계정이어도 받되, 상태별로 센다', () => withFlag(false, async (worker) => {
  reset();
  assert.equal((await call(worker, '/pdv/report', rep('g-alice'))).status, 200);
  assert.equal((await call(worker, '/pdv/report', rep('g-alice', { phone_verify_token: pvt('tid-bob') }))).status, 200);
  assert.equal((await call(worker, '/pdv/report', rep('g-alice', { phone_verify_token: 'tid-x:1.bad' }))).status, 200);
  assert.equal((await call(worker, '/pdv/report', rep('g-alice', { phone_verify_token: pvt('tid-alice') }))).status, 200);
  const h = await call(worker, '/pdv/report-health', null, 'GET');
  assert.deepEqual([h.status, h.data.ok, h.data.auth_required], [200, true, false]);
  assert.deepEqual(h.data.totals, { gopang: { none: 1, mismatch: 1, invalid: 1, verified: 1 } });
  assert.ok(!JSON.stringify(h.data).includes('g-alice'), '상태 확인에는 개인 식별값이 없다');
}));
test('PDV — 2단계(필수): 증명 없음 401, 다른 계정 403, 본인만 저장. 쿠키가 다른 계정이어도 지갑 증명이 맞으면 통과', () => withFlag(true, async (strict) => {
  reset();
  assert.equal((await call(strict, '/pdv/report', rep('g-alice'))).status, 401);
  assert.equal((await call(strict, '/pdv/report', rep('g-alice', { phone_verify_token: pvt('tid-bob') }))).status, 403);
  assert.equal((await call(strict, '/pdv/report', rep('g-alice', { phone_verify_token: 'tid-x:1.bad' }))).status, 401);
  assert.equal(rows.length, 0);
  assert.equal((await call(strict, '/pdv/report', rep('g-alice', { phone_verify_token: pvt('tid-alice') }))).status, 200);
  // 공유 쿠키는 다른 계정이지만 지갑 토큰이 본인이면 통과
  const wallet = await call(strict, '/pdv/report', rep('g-alice', { phone_verify_token: pvt('tid-bob'), gopang_token: walletTok('g-alice') }));
  assert.equal(wallet.status, 200);
  assert.equal((await call(strict, '/pdv/report', rep('g-alice', { gopang_token: walletTok('g-bob') }))).status, 403);
  assert.equal((await call(strict, '/pdv/report', rep('g-alice', { gopang_token: walletTok('g-alice', 'ai') }))).status, 401, '다른 용도의 토큰은 받지 않는다');
  assert.equal(rows.length, 2);
}));
test('PDV — 앱은 L1 에 직접 쓰지 않고, 모든 보고에 로그인 증명을 붙인다', () => {
  const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
  for (const p of ['src/gopang/core/auth.js', 'src/gopang/core/session.js', 'src/gopang/ui/p2p-chat.js']) {
    const s = read(p);
    assert.doesNotMatch(s, /fetch\(L1_PDV_URL/, p);
    assert.match(s, /pdvProof\(/, p);
  }
  assert.equal(read('src/gopang/pdv/record.js').match(/pdvProof\(/g).length, 4);   // 보고 2 + 프로젝트 상태 저장·조회 2
  assert.equal(read('src/gopang/gwp/gwp-report-client.js').match(/await _pdvProof\(/g).length, 2);
});
