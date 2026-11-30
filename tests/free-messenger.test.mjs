// 메신저 무료화: Openhash 적용 대상, 저장 플랜 준비 중, K-Mail 저장 요금, 대화 요약에 내용이 없는지(네트워크 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import worker from '../worker.js';
import { kmailStorageCharge, PLAN_NOT_READY } from '../src/worker/plan-pay.js';
import { conversationHashAllowed } from '../src/gopang/p2p/openhash-plan.js';

const MB = 1024 * 1024;
test('K-Mail 첨부 저장: 1MB 무료, 10MB 단위, 1GB당 월 $1(부가세 포함 원)', () => {
  const rate = 1400;   // 1GB = 1,400원 + 부가세 140원 = 1,540원
  assert.equal(kmailStorageCharge(MB, rate).krw, 0);
  assert.deepEqual([kmailStorageCharge(MB + 1, rate).units, kmailStorageCharge(MB + 1, rate).krw], [1, 16]);
  assert.equal(kmailStorageCharge(MB + 1024 * MB * 10, rate).krw, Math.ceil(1024 * 1540 * 10 / 1024));
});

const SECRET = 'sec';
const pvt = (id) => { const p = `${id}:${Date.now() + 3600000}`; return p + '.' + crypto.createHmac('sha256', SECRET).update(p).digest('hex'); };
function mockEnv() {
  const m = new Map();
  return { PHONE_VERIFY_SECRET: SECRET, SIMPLE_AUTH_TEST: '1', L1_ADMIN_EMAIL: 'a', L1_ADMIN_PASSWORD: 'b',
    AI_SETUP_SEALS_KV: { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } } };
}
async function call(env, path, init) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const J = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (String(url).includes('auth-with-password')) return J({ token: 'adm' });
    if (String(url).includes('/collections/profiles/')) return J({ items: [{ id: 'tid-free', guid: 'g-free', handle: 'tid-free', nickname: '무료' }] });
    return J({ items: [] });
  };
  try { const r = await worker.fetch(new Request('https://hondi-proxy.test' + path, init), env, { waitUntil() {} }); return { status: r.status, body: await r.json() }; }
  finally { globalThis.fetch = real; }
}
const post = (b) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

test('저장 플랜은 준비 중이라 입금 요청을 만들지 않는다', async () => {
  const env = mockEnv();
  assert.deepEqual(PLAN_NOT_READY, ['p1']);
  const r = await call(env, '/biz/plan-request', post({ phone_verify_token: pvt('tid-free'), tier: 'p1' }));
  assert.deepEqual([r.status, r.body.error], [400, 'PLAN_NOT_READY']);
  assert.equal([...env.AI_SETUP_SEALS_KV.m.keys()].some((k) => k.startsWith('hondi:plan_req:')), false);
  const g = await call(env, '/biz/plan-request', { method: 'GET' });
  assert.deepEqual([g.body.messenger_free, g.body.not_ready], [true, ['p1']]);
});

test('/auth/openhash-plan: 플랜이 없으면 false, AI 플랜이면 true, 증명이 없으면 거절', async () => {
  const env = mockEnv();
  assert.equal((await call(env, '/auth/openhash-plan', post({}))).status, 401);
  const free = await call(env, '/auth/openhash-plan', post({ phone_verify_token: pvt('tid-free') }));
  assert.deepEqual([free.status, free.body.openhash], [200, false]);
  env.AI_SETUP_SEALS_KV.m.set('hondi:test_quota:g-free', JSON.stringify({ started_at: 1, tier: 'p50', paid_until: Date.now() + 86400000, inc_used: 0 }));
  const paid = await call(env, '/auth/openhash-plan', post({ phone_verify_token: pvt('tid-free') }));
  assert.equal(paid.body.openhash, true);
});

test('앱: 서버 답을 따르고, 묻지 못하면 저장해 둔 만료일이 남은 경우만 적용', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const fail = async () => { throw new Error('offline'); };
  assert.equal(await conversationHashAllowed('g', fail), false);
  assert.equal(await conversationHashAllowed('g', async () => ({ ok: true, data: { ok: true, openhash: true, paid_until: new Date(Date.now() + 86400000).toISOString() } })), true);
  assert.equal(await conversationHashAllowed('g', fail), true);
  assert.equal(await conversationHashAllowed('g', async () => ({ ok: true, data: { ok: true, openhash: false } })), false);
  assert.equal(await conversationHashAllowed('g', fail), false);
  delete globalThis.localStorage;
});

test('대화 저장: 서버로 보내는 요약에 대화 내용이 없고, Openhash 는 확인한 뒤에만', () => {
  const s = readFileSync(new URL('../src/gopang/ui/p2p-chat.js', import.meta.url), 'utf8');
  const f = s.slice(s.indexOf('async function _saveP2PSession'), s.indexOf('// ── 발신측 취소 신호 처리'));
  assert.doesNotMatch(f, /slice\(0, 40\)|\.content/);
  assert.match(f, /if \(await conversationHashAllowed\(_USER\.ipv6\)\) try \{\s+const \{ anchor \}/);
});
