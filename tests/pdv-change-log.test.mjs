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

// ── PocketBase 저장소 + 요청 횟수(워커의 요청당 외부 호출 한도: 무료 50회) ──
import { makePocketBasePdvBackupStore } from '../src/worker/pdv-backup-handler.js';
function fakePB() {
  const rows = []; let id = 0, calls = 0;
  const clause = (c) => {   // guid='x' / name~'y' / name!~'y' / name>='z' / name='z'
    let m;
    if ((m = /^(\w+)='((?:[^'\\]|\\.)*)'$/.exec(c))) return (r) => r[m[1]] === m[2].replace(/\\(.)/g, '$1');
    if ((m = /^(\w+)!~'((?:[^'\\]|\\.)*)'$/.exec(c))) return (r) => !String(r[m[1]]).includes(m[2].replace(/\\(.)/g, '$1'));
    if ((m = /^(\w+)~'((?:[^'\\]|\\.)*)'$/.exec(c))) return (r) => String(r[m[1]]).includes(m[2].replace(/\\(.)/g, '$1'));
    if ((m = /^(\w+)>='((?:[^'\\]|\\.)*)'$/.exec(c))) return (r) => String(r[m[1]]) >= m[2];
    throw new Error('지원하지 않는 필터: ' + c);
  };
  const fetchImpl = async (u, init = {}) => {
    calls++; const url = new URL(u); const method = init.method || 'GET'; const path = url.pathname.replace(/^.*\/records/, '');
    const J = (o, st = 200) => ({ ok: st < 400, status: st, json: async () => o });
    if (method === 'POST') { const r = { id: 'r' + (++id), ...JSON.parse(init.body) }; rows.push(r); return J(r); }
    if (method === 'PATCH') { Object.assign(rows.find((x) => x.id === path.slice(1)), JSON.parse(init.body)); return J({}); }
    if (method === 'DELETE') { const i = rows.findIndex((x) => x.id === path.slice(1)); if (i >= 0) rows.splice(i, 1); return J({}, 204); }
    const f = url.searchParams.get('filter') || ''; const conds = f.split(' && ').map(clause);
    let out = rows.filter((r) => conds.every((c) => c(r)));
    const sort = url.searchParams.get('sort'); if (sort) out = out.sort((a, b) => (a[sort.replace('-', '')] < b[sort.replace('-', '')] ? -1 : 1) * (sort.startsWith('-') ? -1 : 1));
    const per = Number(url.searchParams.get('perPage') || 30); const total = out.length; const fields = (url.searchParams.get('fields') || '').split(',').filter(Boolean);
    return J({ items: out.slice(0, per).map((r) => (fields.length ? Object.fromEntries(fields.map((k) => [k, r[k]])) : r)), totalItems: total, totalPages: Math.ceil(total / per) || 1 });
  };
  return { fetchImpl, rows, calls: () => calls, reset: () => { calls = 0; } };
}
test('PocketBase 저장소: 변경 기록 append/since 가 요청 몇 회로 끝난다(무료 플랜 한도 안)', async () => {
  const pb = fakePB(); const store = makePocketBasePdvBackupStore({ base: 'http://pb', getToken: async () => 't', fetchImpl: pb.fetchImpl });
  const s = makePdvBackupServer({ store, now: () => 5, auth: async () => ({ ok: true, guid: 'usr1' }) });
  let max = 0;
  for (let i = 1; i <= 60; i++) { pb.reset(); const r = await s.append({ nonce: i.toString(16).padStart(8, '0'), data: 'QUJD' }); assert.equal(r.json.seq, i); max = Math.max(max, pb.calls()); }
  assert.ok(max <= 8, 'append 요청 횟수 ' + max);
  pb.reset(); const r1 = await s.since({ seq: 0 }); assert.equal(r1.json.entries.length, 40); assert.equal(r1.json.more, true); assert.equal(r1.json.head, 60); assert.ok(pb.calls() <= 4, 'since 요청 횟수 ' + pb.calls());
  pb.reset(); const r2 = await s.since({ seq: 40 }); assert.equal(r2.json.entries[0].seq, 40); assert.equal(r2.json.entries.length, 21); assert.equal(r2.json.more, false);
  pb.reset(); const d = await s.append({ nonce: '00000005', data: 'QUJD' }); assert.equal(d.json.dup, true); assert.equal(d.json.seq, 5);
  const names = r1.json.entries.map((e) => e.name); assert.equal((await s.remove({ name: names[0] })).status, 200); assert.equal((await s.remove({ name: r2.json.entries.at(-1).name })).status, 409);
});
