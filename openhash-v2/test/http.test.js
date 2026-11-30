import test from 'node:test'; import assert from 'node:assert/strict';
import { durableWorld } from './server-helpers.js';
import { createApi } from '../server/http.js';
import { checkTxReceipt } from '../lib/ledger.js';
import { fetchRequest } from '../lib/userchain.js';

async function serve(t, W, o) {
  const server = createApi(W.log, o); await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}
const get = async (url, o) => { const r = await fetch(url, o); const text = await r.text(); return { status: r.status, headers: r.headers, text, body: text ? JSON.parse(text) : null }; };

test('접수 API: 정상 접수·조회, 거절 사유, 크기 제한, 확인서는 접수 응답과 당사자 서명 요청으로만', async t => {
  const W = await durableWorld(t, { people: 2 }); const url = await serve(t, W, { origins: ['https://naviweb.kr'], rate: { perSecond: 1000, burst: 1000 } });
  const [p, q] = W.people, wire = await W.txWire(p, q, 'gdc.transfer', 1), commit = JSON.parse(wire).b.commit;
  const ok = await get(`${url}/v2/tx`, { method: 'POST', body: wire });
  assert.equal(ok.status, 200, ok.text); assert.ok(await checkTxReceipt(ok.body, W.logKey.pub));
  const size = W.log.sth().size;
  const bad = async (path, body, status, error) => { const r = await get(url + path, { method: 'POST', body }); assert.deepEqual([r.status, r.body.error], [status, error], r.text); };
  await bad('/v2/tx', '{', 422, 'WIRE_JSON');
  await bad('/v2/tx', Buffer.from([0xff, 0xfe, 0x00]), 400, 'BAD_UTF8');
  await bad('/v2/tx', 'x'.repeat(20000), 413, 'TOO_LARGE');
  await bad('/v2/events', wire, 422, 'SCHEMA');
  for (const path of ['/v2/tx', '/v2/events', '/v2/fetch']) for (const body of ['', 'null', '[]', '{"b":null,"sa":"","sb":""}', '{"u":null,"sig":""}', '{"q":null,"sig":""}', ' ' + wire]) {
    const r = await get(url + path, { method: 'POST', body }); assert.ok(r.status === 422, `${path} ${body.slice(0, 30)} → ${r.status} ${r.text}`); assert.notEqual(r.body.error, 'INTERNAL', path + body.slice(0, 40));
  }
  assert.equal(W.log.sth().size, size);
  // 확인서: 당사자 서명 요청이면 받고, 아니면 어떤 경로로도 거래 내용이 나오지 않는다
  const mine = await get(`${url}/v2/fetch`, { method: 'POST', body: await fetchRequest({ net: 'navi-test', log: W.log.meta.log, who: p.who, from_seq: p.book.seq, time: W.now }, p.dev) });
  assert.equal(mine.status, 200, mine.text); assert.equal(mine.body.receipts[0].txid, ok.body.txid);
  await bad('/v2/fetch', await fetchRequest({ net: 'navi-test', log: W.log.meta.log, who: p.who, from_seq: 0, time: W.now }, q.dev), 422, 'DEVICE_NOT_AUTHORIZED');
  for (const path of ['/v2/sth', `/v2/consistency?from=1&to=${size}`, '/v2/consistency?tree=reg&from=1', '/v2/leaf-hashes?from=0&count=5000', '/v2/leaf-hashes?tree=reg']) {
    const r = await get(url + path); assert.equal(r.status, 200, path + r.text); assert.ok(!r.text.includes(commit) && !r.text.includes(p.who) && !r.text.includes(p.dev.pub), path);
  }
  for (const [path, status] of [['/v2/consistency?from=-1', 400], ['/v2/consistency', 400], ['/v2/consistency?from=0&to=999999', 400], ['/v2/consistency?tree=x&from=0', 400], [`/v2/receipt?id=${ok.body.txid}`, 404], [`/v2/tx?id=${ok.body.txid}`, 405], ['/v2/leaf-hashes?from=abc', 400], ['/v2/leaf-hashes?tree=__proto__', 400], ['/log.key', 404], ['/v2/../log.key', 404], ['/v2/leaves', 404], ['/constructor', 404]]) assert.equal((await get(url + path)).status, status, path);
  assert.equal((await get(`${url}/v2/events`)).status, 405);
  assert.equal((await get(`${url}/v2/sth`, { headers: { origin: 'https://naviweb.kr' } })).headers.get('access-control-allow-origin'), 'https://naviweb.kr');
  assert.equal((await get(`${url}/v2/sth`, { headers: { origin: 'https://evil.example' } })).headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(`${url}/v2/tx`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })).status, 403);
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
