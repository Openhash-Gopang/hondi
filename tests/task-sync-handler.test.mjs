// 과제 동기화 서버 — 인증·암호화·계정 분리·guid 형식 (2026-11-29)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTaskSyncServer, accountTag, open, MAX_DEVICES } from '../src/worker/task-sync-handler.js';
import { GUID_RE, makePdvBackupServer } from '../src/worker/pdv-backup-handler.js';

const GUID = '2601:db80:ab12:c3d4:e5f6:1a2b:3c4d:5e6f';
const OTHER = '2601:db80:0000:1111:2222:3333:4444:5555';
const SECRET = 'k'.repeat(44);

function memStore() {
  const m = new Map(); const k = (g, n) => `${g}\n${n}`;
  return {
    m,
    async get(g, n) { return m.get(k(g, n)) || null; },
    async put(g, n, v) { m.set(k(g, n), { ...v }); },
    async remove(g, n) { m.delete(k(g, n)); },
    async list(g, p = '') { return [...m.keys()].filter((x) => x.startsWith(`${g}\n${p}`)).map((x) => x.split('\n')[1]); },
    async listMeta(g, p = '') { return (await this.list(g, p)).map((name) => ({ name, ts: m.get(k(g, name)).ts })); },
    async count(g) { return (await this.list(g)).length; },
  };
}
const auth = async (b) => b.phone_verify_token === 'me' ? { ok: true, guid: GUID } : b.phone_verify_token === 'other' ? { ok: true, guid: OTHER } : { ok: false, status: 401, code: 'TOKEN_INVALID', message: 'x' };
let clock = 1000;
const raw = (store, secret = SECRET) => makeTaskSyncServer({ auth, store, secret, now: () => ++clock });
// 화면은 모든 요청에 v:2 를 싣는다
const server = (store, secret) => Object.fromEntries(Object.entries(raw(store, secret)).map(([k, fn]) => [k, (b) => fn({ v: 2, ...b })]));
const state = (text) => ({ v: 1, plans: { g1: { id: 'g1', text, updated: 5 } }, tombs: {}, events: [], links: {} });
const dev = (n) => 'device' + String(n).padStart(8, '0');

test('계정 guid(콜론 포함)가 PDV 백업과 동기화 형식 검사를 통과한다', async () => {
  assert.ok(GUID_RE.test(GUID));
  const b = makePdvBackupServer({ auth, store: memStore() });
  assert.equal((await b.list({ phone_verify_token: 'me', prefix: 'pdv/' })).status, 200);
});

test('올린 것을 내려받는다 — 저장소에는 평문이 없다', async () => {
  const store = memStore(), s = server(store);
  const p = await s.push({ phone_verify_token: 'me', device: dev(1), state: state('# 과제: 비밀 과제') });
  assert.equal(p.status, 200);
  const raw = [...store.m.values()][0].data;
  assert.ok(!Buffer.from(raw, 'base64').toString('utf8').includes('비밀 과제'));
  const r = await s.pull({ phone_verify_token: 'me' });
  assert.equal(r.json.devices[0].state.plans.g1.text, '# 과제: 비밀 과제');
  assert.equal(r.json.account, p.json.account);
  assert.ok(!r.json.account.includes(':'));
  const again = await s.pull({ phone_verify_token: 'me', known: { [dev(1)]: r.json.devices[0].ts } });
  assert.deepEqual(again.json.devices, [{ id: dev(1), ts: r.json.devices[0].ts, unchanged: true }]);
});

test('기기마다 따로 저장해 서로 덮어쓰지 않는다', async () => {
  const s = server(memStore());
  await s.push({ phone_verify_token: 'me', device: dev(1), state: state('A') });
  await s.push({ phone_verify_token: 'me', device: dev(2), state: state('B') });
  const r = await s.pull({ phone_verify_token: 'me' });
  assert.deepEqual(r.json.devices.map((d) => d.state.plans.g1.text).sort(), ['A', 'B']);
});

test('토큰 없이·잘못된 토큰은 거부, 본문의 guid 는 무시, 다른 계정은 볼 수 없다', async () => {
  const store = memStore(), s = server(store);
  await s.push({ phone_verify_token: 'me', device: dev(1), state: state('A') });
  assert.equal((await s.pull({ guid: GUID, pubkey: 'p', signature: 's', ts: '1' })).json.code, 'LOGIN_REQUIRED');
  assert.equal((await s.pull({ phone_verify_token: 'bad' })).status, 401);
  const o = await s.pull({ phone_verify_token: 'other', guid: GUID });
  assert.deepEqual(o.json.devices, []);
  const mine = (await s.pull({ phone_verify_token: 'me' })).json.account;
  assert.notEqual(o.json.account, mine);
  assert.equal((await s.push({ phone_verify_token: 'other', device: dev(9), state: state('x'), account: mine })).json.code, 'ACCOUNT_MISMATCH');
  // 암호문을 다른 계정·다른 이름으로 옮겨 놓아도 풀리지 않는다
  const data = [...store.m.values()][0].data;
  await assert.rejects(open(SECRET, OTHER, `pdv/tsync2-${dev(1)}.bin`, data));
  await assert.rejects(open(SECRET, GUID, `pdv/tsync2-${dev(2)}.bin`, data));
});

test('키가 없거나 짧으면 저장하지 않는다, 키가 바뀌면 못 읽음으로 알린다', async () => {
  const store = memStore();
  for (const k of ['', 'short']) assert.equal((await server(store, k).push({ phone_verify_token: 'me', device: dev(1), state: state('A') })).json.code, 'SYNC_KEY_NOT_SET');
  assert.equal(store.m.size, 0);
  await server(store).push({ phone_verify_token: 'me', device: dev(1), state: state('A') });
  const r = await server(store, 'z'.repeat(44)).pull({ phone_verify_token: 'me' });
  assert.equal(r.json.devices[0].unreadable, true);
});

test('형식 검사와 한도', async () => {
  const s = server(memStore());
  assert.equal((await s.push({ phone_verify_token: 'me', device: '../x', state: state('A') })).json.code, 'BAD_DEVICE');
  assert.equal((await s.push({ phone_verify_token: 'me', device: dev(1), state: [] })).json.code, 'BAD_STATE');
  assert.equal((await s.push({ phone_verify_token: 'me', device: dev(1), state: state('가'.repeat(3_000_001)) })).json.code, 'TOO_LARGE');
});

test('기기 수 한도를 넘으면 가장 오래된 것을 지운다 · 삭제는 동기화 객체만', async () => {
  const store = memStore(), s = server(store);
  await store.put(GUID, 'pdv/header.json', { data: 'eA==', size: 4, ts: 1 });
  for (let i = 0; i < MAX_DEVICES + 2; i++) await s.push({ phone_verify_token: 'me', device: dev(i), state: state(String(i)) });
  const ids = (await s.pull({ phone_verify_token: 'me' })).json.devices.map((d) => d.id);
  assert.equal(ids.length, MAX_DEVICES);
  assert.ok(!ids.includes(dev(0)) && !ids.includes(dev(1)) && ids.includes(dev(MAX_DEVICES + 1)));
  assert.equal((await s.erase({ phone_verify_token: 'me' })).json.removed, MAX_DEVICES);
  assert.deepEqual(await store.list(GUID), ['pdv/header.json']);
  assert.ok((await accountTag(SECRET, GUID)).length === 24);
});

const H = 'a'.repeat(32), R = (c) => c.repeat(32), S = 'f'.repeat(32);
const man = (extra) => ({ v: 1, id: 'u0-d1', item: { kind: 'doc', title: '비밀 서류' }, files: [], ...extra });

test('옛 화면의 요청은 받지 않고, 계정 분리 전 사본은 지운다', async () => {
  const store = memStore();
  await store.put(GUID, `pdv/tsync-${dev(7)}.bin`, { data: 'eA==', size: 4, ts: 1 });
  await store.put(GUID, 'pdv/header.json', { data: 'eA==', size: 4, ts: 1 });
  assert.equal((await raw(store).push({ phone_verify_token: 'me', device: dev(1), state: state('A') })).json.code, 'CLIENT_OUTDATED');
  assert.deepEqual((await server(store).pull({ phone_verify_token: 'me' })).json.devices, []);
  assert.deepEqual(await store.list(GUID), ['pdv/header.json']);
});

test('초안: 파일 조각이 없으면 받지 않고, 올리면 암호문만 남으며, 다른 계정은 읽지 못한다', async () => {
  const store = memStore(), s = server(store), m = man({ files: [{ sha: S, chunks: 2 }] });
  const first = await s.dput({ phone_verify_token: 'me', h: H, rev: R('1'), manifest: m });
  assert.equal(first.json.code, 'MISSING_BLOB');
  assert.deepEqual(first.json.missing, [{ sha: S, i: 0 }, { sha: S, i: 1 }]);
  for (const i of [0, 1]) assert.equal((await s.bput({ phone_verify_token: 'me', h: H, sha: S, i, data: 'c2VjcmV0' })).status, 200);
  assert.equal((await s.dput({ phone_verify_token: 'me', h: H, rev: R('1'), manifest: m })).status, 200);
  assert.ok([...store.m.values()].every((v) => !Buffer.from(v.data, 'base64').toString('utf8').includes('비밀') && v.data !== 'c2VjcmV0'));
  assert.equal((await s.dget({ phone_verify_token: 'me', h: H, rev: R('1') })).json.manifest.item.title, '비밀 서류');
  assert.equal((await s.bget({ phone_verify_token: 'me', h: H, sha: S, i: 1 })).json.data, 'c2VjcmV0');
  assert.equal((await s.dget({ phone_verify_token: 'other', h: H, rev: R('1') })).status, 404);
  assert.deepEqual((await s.dlist({ phone_verify_token: 'other' })).json.drafts, []);
});

test('초안: 부모 없이 올린 두 판은 둘 다 남고, 부모를 적으면 부모만 지운다. 안 쓰는 조각은 시간이 지난 뒤 지운다', async () => {
  const store = memStore(), s = server(store);
  await s.bput({ phone_verify_token: 'me', h: H, sha: S, i: 0, data: 'eA==' });
  await s.dput({ phone_verify_token: 'me', h: H, rev: R('1'), manifest: man({ files: [{ sha: S, chunks: 1 }] }) });
  await s.dput({ phone_verify_token: 'me', h: H, rev: R('2'), manifest: man() });
  const revs = async () => (await s.dlist({ phone_verify_token: 'me' })).json.drafts.map((d) => d.rev).sort();
  assert.deepEqual(await revs(), [R('1'), R('2')]);
  clock += 11 * 60_000;
  await s.dput({ phone_verify_token: 'me', h: H, rev: R('3'), manifest: man({ deleted: true }), parents: [R('1'), R('2')] });
  assert.deepEqual(await revs(), [R('3')]);
  assert.deepEqual(await store.list(GUID, 'pdv/tblob2-'), []);
});

test('초안 형식 검사, 서버 사본 삭제는 서류·파일까지', async () => {
  const store = memStore(), s = server(store);
  assert.equal((await s.dput({ phone_verify_token: 'me', h: '../x', rev: R('1'), manifest: man() })).json.code, 'BAD_NAME');
  assert.equal((await s.dput({ phone_verify_token: 'me', h: H, rev: R('1'), manifest: man({ files: [{ sha: S, chunks: 99 }] }) })).json.code, 'BAD_STATE');
  assert.equal((await s.bput({ phone_verify_token: 'me', h: H, sha: S, i: 9, data: 'eA==' })).json.code, 'BAD_NAME');
  assert.equal((await s.bput({ phone_verify_token: 'me', h: H, sha: S, i: 0, data: 'A'.repeat(2_100_001) })).json.code, 'BAD_DATA');
  await store.put(GUID, 'pdv/header.json', { data: 'eA==', size: 4, ts: 1 });
  await s.bput({ phone_verify_token: 'me', h: H, sha: S, i: 0, data: 'eA==' });
  await s.dput({ phone_verify_token: 'me', h: H, rev: R('1'), manifest: man() });
  await s.push({ phone_verify_token: 'me', device: dev(1), state: state('A') });
  assert.equal((await s.erase({ phone_verify_token: 'me' })).json.removed, 3);
  assert.deepEqual(await store.list(GUID), ['pdv/header.json']);
});
