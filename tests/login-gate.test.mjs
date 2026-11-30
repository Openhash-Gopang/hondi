import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { checkLoginGate, isLoginGatePath, _clearLoginGateCache } from '../src/worker/login-gate.js';

const deps = {
  resolvePhone: async t => t === 'PT-A' ? { ok: true, guid: 'A' } : { ok: false, code: 'TOKEN_INVALID' },
  parseToken: async t => ({ 'WT-B': { ipv6: 'B', svc: 'ai' }, 'WT-UNPINNED': { ipv6: 'U', svc: 'ai' }, 'WT-OTHER': { ipv6: 'B', svc: 'gopang' } })[t] || null,
  findProfile: async g => g === 'B' ? { pubkey_ed25519: 'k' } : { pubkey_ed25519: '' },
};
const run = async (body, env = {}, pathname = '/deepseek') => {
  _clearLoginGateCache();
  const r = await checkLoginGate({ bodyText: JSON.stringify(body), pathname, env, deps });
  return { ...r, body: r.ok ? JSON.parse(r.bodyText) : null };
};

test('증명이 확인되면 남의 guid 를 자칭해도 확인된 계정으로 바뀌고 증명 필드는 지워진다', async () => {
  const r = await run({ guid: 'VICTIM', phone_verify_token: 'PT-A', messages: [] });
  assert.equal(r.body.guid, 'A');
  assert.equal(r.verified, true);
  assert.equal(r.mismatch, true);
  assert.deepEqual(Object.keys(r.body).sort(), ['guid', 'messages']);
});
test('지갑 토큰: svc=ai 이고 공개키가 고정된 계정만', async () => {
  assert.equal((await run({ guid: 'B', gopang_token: 'WT-B' })).method, 'wallet');
  assert.equal((await run({ guid: 'U', gopang_token: 'WT-UNPINNED' }, { LOGIN_GATE_MODE: 'log' })).code, 'KEY_NOT_PINNED');
  assert.equal((await run({ guid: 'B', gopang_token: 'WT-OTHER' }, { LOGIN_GATE_MODE: 'log' })).verified, false);
});
test('두 증명이 함께 오면 본문 guid 와 맞는 것을 고른다', async () => {
  const r = await run({ guid: 'B', phone_verify_token: 'PT-A', gopang_token: 'WT-B' });
  assert.equal(r.body.guid, 'B');
});
test('log 모드: 확인 안 돼도 막지 않으며, trust 로 두면 guid 를 그대로 둔다', async () => {
  const r = await run({ guid: 'X', phone_verify_token: 'bad' }, { LOGIN_GATE_MODE: 'log', LOGIN_GATE_UNVERIFIED_GUID: 'trust' });
  assert.equal(r.ok, true);
  assert.equal(r.body.guid, 'X');
  assert.equal('phone_verify_token' in r.body, false);
});
test('log 모드: 확인 안 된 guid 는 대화 경로에서만 버린다(남의 계정에 과금되지 않음)', async () => {
  const env = { LOGIN_GATE_MODE: 'log' };
  assert.equal('guid' in (await run({ guid: 'X' }, env)).body, false);
  assert.equal('guid' in (await run({ guid: 'X' }, env, '/chat/completions')).body, false);
  assert.equal((await run({ guid: 'X' }, env, '/business/relay')).body.guid, 'X');
});
test('enforce 는 401, off 는 확인 없이 증명 필드만 지운다', async () => {
  const e = await run({ guid: 'X' }, { LOGIN_GATE_MODE: 'enforce' });
  assert.deepEqual([e.ok, e.status, e.code], [false, 401, 'LOGIN_REQUIRED']);
  const o = await run({ guid: 'X', gopang_token: 'WT-B' }, { LOGIN_GATE_MODE: 'off' });
  assert.deepEqual(o.body, { guid: 'X' });
});
test('확인 중 오류가 나도 log 모드는 통과', async () => {
  _clearLoginGateCache();
  const r = await checkLoginGate({ bodyText: '{"guid":"X","phone_verify_token":"t"}', pathname: '/deepseek', env: { LOGIN_GATE_MODE: 'log' }, deps: { ...deps, resolvePhone: async () => { throw new Error('L1'); } } });
  assert.deepEqual([r.ok, r.verified, r.code], [true, false, 'VERIFY_ERROR']);
});
test('기본(설정 없음)은 차단: 로그인 증명이 없는 AI 호출은 401', async () => {
  for (const p of ['/deepseek', '/chat/completions', '/ai/chat', '/gemini/x', '/llm/relay', '/business/relay', '/gov/task/registry/match']) {
    const r = await run({ guid: 'X' }, {}, p);
    assert.deepEqual([r.ok, r.status, r.code], [false, 401, 'LOGIN_REQUIRED'], p);
  }
});
test('대상 경로', () => {
  for (const p of ['/deepseek', '/chat/completions', '/ai/chat', '/gemini/x', '/llm/relay', '/business/relay']) assert.ok(isLoginGatePath(p), p);
  assert.equal(isLoginGatePath('/auth/issue'), false);
});

// ── 화면 스크립트 ──
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
test('두 공용 스크립트에 원본과 같은 블록이 들어 있다', () => {
  const src = read('auth/ai-proof.js').trimEnd();
  for (const f of ['gopang-wallet.js', 'auth/k-service-auth-client.js']) assert.ok(read(f).includes('// >>> hondi-ai-proof\n' + src + '\n// <<< hondi-ai-proof'), f);
});
const PROXY = 'https://hondi-proxy.tensor-city.workers.dev';
function page({ cookie = '', wallet = null, issue = { token: 'WT' } } = {}) {
  const calls = [];
  const window = {
    document: { cookie }, gopangWallet: wallet,
    localStorage: { getItem: () => JSON.stringify({ ipv6: 'G' }) }, sessionStorage: { getItem: () => null },
    fetch: async (url, init) => { calls.push({ url: String(url), init }); return { json: async () => issue }; },
  };
  vm.runInNewContext(read('auth/ai-proof.js'), { window, setTimeout: (f, ms) => setTimeout(f, ms).unref(), Date, JSON, Promise, decodeURIComponent });
  const send = async (url, body) => { await window.fetch(url, { method: 'POST', body: JSON.stringify(body) }); return JSON.parse(calls.at(-1).init.body); };
  return { window, calls, send };
}
test('AI 요청에는 쿠키·지갑 증명을 붙이고, 다른 주소에는 아무것도 붙이지 않는다', async () => {
  const wallet = { publicKeyB64u: 'PK', signPayload: async () => 'SIG' };
  const p = page({ cookie: 'hondi_pvt=PT', wallet });
  assert.deepEqual(await p.send(PROXY + '/deepseek', { a: 1 }), { a: 1, phone_verify_token: 'PT', gopang_token: 'WT' });
  const issue = JSON.parse(p.calls.find(c => c.url.endsWith('/auth/issue')).init.body);
  assert.deepEqual([issue.guid, issue.svc], ['G', 'ai']);
  for (const url of ['https://api.deepseek.com/chat/completions', PROXY + '/biz/order', PROXY + '.evil.example/deepseek']) {
    assert.deepEqual(await p.send(url, { a: 1 }), { a: 1 }, url);
  }
});
test('증명이 없거나 지갑이 팝업 대리 서명이면 원래 요청 그대로', async () => {
  assert.deepEqual(await page().send(PROXY + '/deepseek', { a: 1 }), { a: 1 });
  let signed = 0;
  const p = page({ wallet: { _isSessionProxy: true, publicKeyB64u: 'PK', signPayload: async () => { signed++; } } });
  assert.deepEqual(await p.send(PROXY + '/deepseek', { a: 1 }), { a: 1 });
  assert.equal(signed, 0);
});
test('서명·발급이 실패해도 대화 요청은 나간다', async () => {
  const p = page({ wallet: { publicKeyB64u: 'PK', signPayload: async () => { throw new Error('x'); } } });
  assert.deepEqual(await p.send(PROXY + '/deepseek', { a: 1 }), { a: 1 });
});
