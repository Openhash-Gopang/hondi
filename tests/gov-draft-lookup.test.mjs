import test from 'node:test';
import assert from 'node:assert/strict';
const w = (await import('../worker.js')).default;
const call = async (q, env = {}) => { const r = await w.fetch(new Request('https://x/sp-author/gov-draft/lookup' + q), env, { waitUntil() {} }); return [r.status, await r.json()]; };

test('gov-draft lookup: 기관명 없으면 400, PocketBase 미설정이면 조용히 found:false', async () => {
  assert.deepEqual(await call(''), [400, { found: false, error: 'institution 필수(200자 이내)' }]);
  assert.deepEqual(await call('?institution=' + encodeURIComponent('한국은행')), [200, { found: false }]);
  assert.equal((await call('?institution=' + 'x'.repeat(201)))[0], 400);
});

test('gov-draft lookup: 읽기 전용(GET 만) — POST 는 이 경로로 처리되지 않는다', async () => {
  const r = await w.fetch(new Request('https://x/sp-author/gov-draft/lookup?institution=a', { method: 'POST', body: '{}' }), {}, { waitUntil() {} });
  assert.notEqual(r.status, 200);
});

test('gov-draft lookup: diag=1 은 PocketBase 미설정이면 그대로 found:false(내용 없음)', async () => {
  assert.deepEqual(await call('?institution=a&diag=1'), [200, { found: false }]);
});

test('gov-draft retry: 기관명 없으면 400, PocketBase 미설정이면 skipped, GET 은 처리 안 됨', async () => {
  const post = async (b, env = {}) => { const r = await w.fetch(new Request('https://x/sp-author/gov-draft/retry', { method: 'POST', body: JSON.stringify(b) }), env, { waitUntil() {} }); return [r.status, await r.json()]; };
  assert.equal((await post({}))[0], 400);
  assert.deepEqual(await post({ institution: '한국은행' }), [200, { status: 'skipped', reason: 'pocketbase_not_configured' }]);
  const g = await w.fetch(new Request('https://x/sp-author/gov-draft/retry'), {}, { waitUntil() {} }); assert.notEqual(g.status, 200);
});
