import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import worker from '../worker.js';

const SECRET = 'sec';
const MASTER = 'master-key-for-test-only-0123456789';
const pvt = (id) => { const p = `${id}:${Date.now() + 3600000}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('hex'); };
const users = [{ id: 'tid-alice', guid: 'g-alice', handle: 'tid-alice', pubkey_ed25519: 'k' }, { id: 'tid-bob', guid: 'g-bob', handle: 'tid-bob', pubkey_ed25519: 'k' }];
const walletTok = (ipv6, svc = 'p2p-signal') => { const p = Buffer.from(JSON.stringify({ svc, ipv6, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url'); return p + '.' + crypto.createHmac('sha256', MASTER).update(p).digest('base64url'); };
const env = { PHONE_VERIFY_SECRET: SECRET, SIMPLE_AUTH_TEST: '1', GOPANG_MASTER_KEY: MASTER, L1_ADMIN_EMAIL: 'a', L1_ADMIN_PASSWORD: 'b',
  AI_SETUP_SEALS_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } } };
const kv = new Map();
let feeRecord = null;
const calls = [];   // 로그인 확인용 프로필 조회를 뺀 모든 L1 접근
const realFetch = globalThis.fetch;
async function mockFetch(url, opts = {}) {
  url = String(url); const f = new URL(url).searchParams.get('filter') || '';
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  if (url.includes('auth-with-password')) return J({ token: 'adm' });
  if (url.includes('/collections/profiles/')) return J({ items: users.filter(x => f.includes(`'${x.handle}'`) || f.includes(`'${x.guid}'`)) });
  calls.push((opts.method || 'GET') + ' ' + new URL(url).pathname);
  if (url.includes('/collections/gov_fee_charges/records')) return J({ items: feeRecord ? [feeRecord] : [] });
  return J({ items: [] });
}
async function call(path, body) {
  globalThis.fetch = mockFetch;
  try {
    const r = await worker.fetch(new Request('https://hondi-proxy.example' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://naviweb.kr' }, body: JSON.stringify(body) }), env, { waitUntil() {} });
    const text = await r.text(); let data = {}; try { data = JSON.parse(text); } catch {}
    return { status: r.status, data, text };
  } finally { globalThis.fetch = realFetch; }
}
const submit = (guid, extra = {}) => ({ guid, agency: 'jeju', task_key: 'resident-cert', ...extra });
const approve = (guid, extra = {}) => ({ guid, receipt_no: 'R-1', ...extra });

for (const [path, make] of [['/gov/task/submit', submit], ['/gov/task/fee-approve', approve]]) {
  test(`${path} — 증명 없음·위조·다른 계정·다른 용도 토큰은 거절하고, 조회·기록·차감을 시작하지 않는다`, async () => {
    calls.length = 0;
    feeRecord = { id: 'f1', user_guid: 'g-alice', status: 'pending_approval', hondi_service_fee: 100, agency: 'jeju' };
    for (const [extra, status, code] of [
      [{}, 401, 'AUTH_REQUIRED'],
      [{ phone_verify_token: 'tid-alice:1.bad' }, 401, 'AUTH_REQUIRED'],
      [{ gopang_token: walletTok('g-alice', 'ai') }, 401, 'AUTH_REQUIRED'],
      [{ phone_verify_token: pvt('tid-bob') }, 403, 'GUID_MISMATCH'],
      [{ gopang_token: walletTok('g-bob') }, 403, 'GUID_MISMATCH'],
    ]) {
      const r = await call(path, make('g-alice', extra));
      assert.equal(r.status, status, JSON.stringify(extra));
      assert.ok(r.text.includes(code), r.text);
    }
    assert.deepEqual(calls, []);
  });
  test(`${path} — 본인의 증명(쿠키 또는 지갑)이면 처리를 이어간다`, async () => {
    for (const extra of [{ phone_verify_token: pvt('tid-alice') }, { gopang_token: walletTok('g-alice') }, { phone_verify_token: pvt('tid-bob'), gopang_token: walletTok('g-alice') }]) {
      calls.length = 0; feeRecord = null;
      const r = await call(path, make('g-alice', extra));
      assert.ok(![401, 403].includes(r.status), r.status + ' ' + r.text);
      assert.ok(calls.length > 0, '본인 확인 뒤에는 L1 처리가 시작된다');
    }
  });
  test(`${path} — 조회 조건을 바꾸는 문자는 받지 않는다`, async () => {
    calls.length = 0;
    const r = await call(path, make('g-alice', { receipt_no: "x' || receipt_no!='", phone_verify_token: pvt('tid-alice') }));
    assert.equal(r.status, 400);
    assert.deepEqual(calls, []);
  });
}
test('/gov/task/fee-approve — 본인이어도 남의 접수 건은 청구하지 않는다', async () => {
  calls.length = 0;
  feeRecord = { id: 'f2', user_guid: 'g-bob', status: 'pending_approval', hondi_service_fee: 100, agency: 'jeju' };
  const r = await call('/gov/task/fee-approve', approve('g-alice', { phone_verify_token: pvt('tid-alice') }));
  assert.equal(r.status, 403);
  assert.equal(calls.length, 1);
});
test('앱 — 접수·수수료 승인 요청에 로그인 증명을 붙이고, 거절되면 완료했다고 말하지 않게 한다', () => {
  const s = readFileSync(new URL('../src/gopang/ai/call-ai.js', import.meta.url), 'utf8');
  for (const [url, word] of [['/gov/task/submit`', '접수'], ['/gov/task/fee-approve`', '청구']]) {
    const block = s.slice(s.indexOf('fetch(`${base}' + url), s.indexOf('fetch(`${base}' + url) + 2000);
    assert.match(block, /\.\.\.\(await pdvProof\(/, url);
    assert.ok(block.includes('res.status === 401 || res.status === 403'), url);
    assert.ok(block.includes(`로그인 확인에 실패해 ${word}되지 않았습니다`), url);
  }
});

const batch = (guid, extra = {}) => ({ guid, batch_id: 'B-1', ...extra });
test('/gov/task/batch-status — 본인의 증명이 없으면 거절하고 접수 기록을 조회하지 않는다', async () => {
  calls.length = 0;
  for (const [extra, status, code] of [
    [{}, 401, 'AUTH_REQUIRED'],
    [{ phone_verify_token: 'tid-alice:1.bad' }, 401, 'AUTH_REQUIRED'],
    [{ gopang_token: walletTok('g-alice', 'ai') }, 401, 'AUTH_REQUIRED'],
    [{ phone_verify_token: pvt('tid-bob') }, 403, 'GUID_MISMATCH'],
    [{ gopang_token: walletTok('g-bob') }, 403, 'GUID_MISMATCH'],
  ]) {
    const r = await call('/gov/task/batch-status', batch('g-alice', extra));
    assert.equal(r.status, status, JSON.stringify(extra));
    assert.ok(r.text.includes(code), r.text);
  }
  assert.deepEqual(calls, []);
});
test('/gov/task/batch-status — 본인이면 조회한다(기록이 없으면 404)', async () => {
  for (const extra of [{ phone_verify_token: pvt('tid-alice') }, { gopang_token: walletTok('g-alice') }]) {
    calls.length = 0;
    const r = await call('/gov/task/batch-status', batch('g-alice', extra));
    assert.equal(r.status, 404, r.text);
    assert.deepEqual(calls, ['GET /api/collections/pdv_records/records']);
  }
});
test('/gov/task/batch-status — 조회 범위를 넓히는 문자는 받지 않는다', async () => {
  calls.length = 0;
  const r = await call('/gov/task/batch-status', batch("x' || type!='", { phone_verify_token: pvt('tid-alice') }));
  assert.equal(r.status, 400);
  assert.deepEqual(calls, []);
});
