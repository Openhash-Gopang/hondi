import test from 'node:test'; import assert from 'node:assert/strict';
import { durableWorld } from './server-helpers.js';
import { createApi } from '../server/http.js';
import { checkReceipt } from '../lib/ledger.js';

async function serve(t, W, o) {
  const server = createApi(W.log, o); await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}
const get = async (url, o) => { const r = await fetch(url, o); const text = await r.text(); return { status: r.status, headers: r.headers, text, body: text ? JSON.parse(text) : null }; };

test('접수 API: 정상 접수·조회, 거절 사유, 크기 제한, 사건 원문 비공개', async t => {
  const W = await durableWorld(t, { people: 1 }); const url = await serve(t, W, { origins: ['https://naviweb.kr'], rate: { perSecond: 1000, burst: 1000 } });
  const p = W.people[0], commit = W.c(), wire = await W.wire(p, 'act', { kind: 'test.secretkind', commit });
  const ok = await get(`${url}/v2/events`, { method: 'POST', body: wire });
  assert.equal(ok.status, 200); assert.ok(await checkReceipt(wire, ok.body, W.logKey.pub));
  const size = W.log.sth().size;
  const bad = async (body, status, error) => { const r = await get(`${url}/v2/events`, { method: 'POST', body }); assert.deepEqual([r.status, error ? r.body.error : null], [status, error ?? null], r.text); };
  await bad('{', 422, 'WIRE_JSON');
  await bad(Buffer.from([0xff, 0xfe, 0x00]), 400, 'BAD_UTF8');
  await bad('x'.repeat(20000), 413, 'TOO_LARGE');
  for (const body of ['', 'null', '[]', '{"u":null,"sig":""}', ' ' + wire, wire.replace(/"sig":"./, m => m.slice(0, -1) + (m.endsWith('A') ? 'B' : 'A'))]) {
    const r = await get(`${url}/v2/events`, { method: 'POST', body }); assert.ok(r.status === 422, `${body.slice(0, 30)} → ${r.status} ${r.text}`); assert.notEqual(r.body.error, 'INTERNAL', body.slice(0, 40));
  }
  assert.equal(W.log.sth().size, size);
  const paths = ['/v2/sth', `/v2/consistency?from=1&to=${size}`, `/v2/receipt?id=${ok.body.id}`, '/v2/leaf-hashes?from=0&count=5000'];
  for (const path of paths) { const r = await get(url + path); assert.equal(r.status, 200, path + r.text); assert.ok(!r.text.includes(commit) && !r.text.includes('secretkind'), path); }
  for (const [path, status] of [['/v2/consistency?from=-1', 400], ['/v2/consistency', 400], ['/v2/consistency?from=0&to=999999', 400], ['/v2/receipt?id=zz', 400], [`/v2/receipt?id=${'0'.repeat(64)}`, 404], ['/v2/leaf-hashes?from=abc', 400], ['/log.key', 404], ['/v2/../log.key', 404], ['/v2/leaves', 404]]) assert.equal((await get(url + path)).status, status, path);
  assert.equal((await get(`${url}/v2/events`)).status, 405);
  assert.equal((await get(`${url}/v2/sth`, { headers: { origin: 'https://naviweb.kr' } })).headers.get('access-control-allow-origin'), 'https://naviweb.kr');
  assert.equal((await get(`${url}/v2/sth`, { headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(`${url}/v2/events`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })).status, 403);
});

test('접수 API: 접속지별 속도 제한, 내부 오류 비노출, 대기열 상한', async t => {
  const W = await durableWorld(t, { people: 1 }); const url = await serve(t, W, { rate: { perSecond: 0.001, burst: 3 } });
  const st = []; for (let i = 0; i < 5; i++) st.push((await get(`${url}/v2/events`, { method: 'POST', body: 'x' })).status);
  assert.deepEqual(st.slice(3), [429, 429]);
  const url2 = await serve(t, { log: { sth() { throw new Error('/secret/path'); } } }, {});
  const r = await get(`${url2}/v2/sth`); assert.equal(r.status, 500); assert.ok(!r.text.includes('secret'));
  await W.reopen({ maxPending: 5, maxBatch: 2 });
  const wires = []; for (let i = 0; i < 30; i++) wires.push('x' + i);
  const res = await Promise.allSettled(wires.map(w => W.log.submit(w)));
  assert.ok(res.some(x => x.reason?.code === 'BUSY')); assert.ok(res.every(x => x.status === 'rejected'));
});
