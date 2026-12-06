import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePdvBackupServer, LOG_PREFIX, MAX_LOG_ENTRIES } from '../src/worker/pdv-backup-handler.js';

function memStore() {
  const m = new Map(); const k = (g, n) => g + '\u0000' + n;
  return {
    async get(g, n) { return m.get(k(g, n)) || null; },
    async put(g, n, v) { m.set(k(g, n), v); },
    async list(g, p) { return [...m.keys()].filter((x) => x.startsWith(g + '\u0000')).map((x) => x.split('\u0000')[1]).filter((n) => n.startsWith(p)); },
    async remove(g, n) { m.delete(k(g, n)); },
    async count(g) { return [...m.keys()].filter((x) => x.startsWith(g + '\u0000')).length; },
  };
}
let t = 100;
const srv = makePdvBackupServer({ store: memStore(), now: () => ++t, auth: async (b) => (b.tok === 'ok' ? { ok: true, guid: b.guid || 'usr1' } : { ok: false, status: 403, code: 'AUTH_REQUIRED', message: 'no' }) });
const A = (extra) => ({ tok: 'ok', guid: 'usr1', ...extra });
const nonce = (i) => String(i).padStart(8, '0').replace(/\d/g, (d) => 'abcdef0123'[d]);

test('append: 인증 필요, 순서 번호는 서버가 매기고, 같은 nonce 재시도는 중복 없이 같은 번호', async () => {
  assert.equal((await srv.append({ tok: 'bad', guid: 'usr1', nonce: nonce(1), data: 'AAAA' })).status, 403);
  const a = await srv.append(A({ nonce: nonce(1), data: 'AAAA' })); assert.equal(a.json.seq, 1);
  const b = await srv.append(A({ nonce: nonce(2), data: 'BBBB' })); assert.equal(b.json.seq, 2);
  const r = await srv.append(A({ nonce: nonce(1), data: 'AAAA' })); assert.equal(r.json.seq, 1); assert.equal(r.json.dup, true);
  assert.equal((await srv.append(A({ nonce: 'xx', data: 'AAAA' }))).status, 400);
  assert.equal((await srv.append(A({ nonce: nonce(3), data: '***' }))).status, 400);
});
test('since: 번호 N 이상만 순서대로, head 와 함께', async () => {
  await srv.append(A({ nonce: nonce(3), data: 'CCCC' }));
  const s = await srv.since(A({ seq: 2 })); assert.deepEqual(s.json.entries.map((e) => e.seq), [2, 3]); assert.equal(s.json.head, 3); assert.equal(s.json.more, false);
  assert.equal((await srv.since(A({ seq: 4 }))).json.entries.length, 0);
  assert.equal((await srv.since(A({ seq: 0 }))).json.entries.length, 3);
  assert.equal((await srv.since({ tok: 'bad', guid: 'usr1', seq: 0 })).status, 403);
});
test('다른 계정의 기록은 보이지 않는다', async () => {
  assert.equal((await srv.since(A({ guid: 'usr2', seq: 0 }))).json.entries.length, 0);
  assert.equal((await srv.append(A({ guid: 'usr2', nonce: nonce(1), data: 'ZZZZ' }))).json.seq, 1);
});
test('가장 높은 번호의 기록은 지울 수 없고, 낮은 것은 지울 수 있다(번호가 되돌아가지 않게)', async () => {
  const names = (await srv.since(A({ seq: 0 }))).json.entries.map((e) => e.name);
  assert.equal((await srv.remove(A({ name: names[2] }))).status, 409);
  assert.equal((await srv.remove(A({ name: names[0] }))).status, 200);
  const e = await srv.append(A({ nonce: nonce(4), data: 'DDDD' })); assert.equal(e.json.seq, 4);
});
test('가득 차면 거절한다', async () => {
  const s2 = makePdvBackupServer({ store: memStore(), auth: async () => ({ ok: true, guid: 'user9' }) });
  for (let i = 0; i < MAX_LOG_ENTRIES; i++) await s2.append({ nonce: i.toString(16).padStart(8, '0'), data: 'AAAA' });
  assert.equal((await s2.append({ nonce: 'ffffffff', data: 'AAAA' })).status, 409);
});
