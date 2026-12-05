// 폰↔PC 대화 동기화·원격 실행 서버 — 인증·암호화·켜진 PC 확인·가져가기·승인은 폰만·대화 기록 합치기 (2026-12-05)
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeChatSyncServer, ONLINE_MS, QUEUE_TTL_MS, MAX_CMDS, PHOTO_TTL_MS, MAX_PHOTO_B64 } from '../src/worker/chat-sync-handler.js';

const GUID = '2601:db80:ab12:c3d4:e5f6:1a2b:3c4d:5e6f';
const OTHER = '2601:db80:0000:1111:2222:3333:4444:5555';
const SECRET = 'k'.repeat(44);
const PHONE = 'phone0000001', PC = 'pcdevice00001', PC2 = 'pcdevice00002';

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
function setup(secret = SECRET) {
  const store = memStore(); let clock = 1_000_000;
  const raw = makeChatSyncServer({ auth, store, secret, now: () => clock });
  const s = Object.fromEntries(Object.entries(raw).map(([k, fn]) => [k, (b) => fn({ v: 2, phone_verify_token: 'me', ...b })]));
  return { store, s, tick: (ms) => { clock += ms; }, raw };
}
const online = async (s) => { await s.presence({ device: PHONE, kind: 'phone', label: '폰' }); await s.presence({ device: PC, kind: 'pc', label: '내 PC' }); };

test('토큰 없음·예전 화면은 거부하고, 암호화 키가 없으면 503', async () => {
  const { raw } = setup();
  assert.equal((await raw.devices({ v: 2 })).json.code, 'LOGIN_REQUIRED');
  assert.equal((await raw.devices({ phone_verify_token: 'me' })).status, 426);
  assert.equal((await raw.devices({ v: 2, phone_verify_token: 'bad' })).status, 401);
  assert.equal((await setup('short').s.devices({})).status, 503);
});

test('켜진 PC 가 없으면 폰 지시를 받지 않는다(밀어 두지 않는다)', async () => {
  const { s, store } = setup();
  await s.presence({ device: PHONE, kind: 'phone' });
  const r = await s.cmd_put({ device: PHONE, text: '특허 출원 진행해' });
  assert.equal(r.status, 409); assert.equal(r.json.code, 'PC_OFFLINE');
  assert.equal([...store.m.keys()].filter((x) => x.includes('ccmd2')).length, 0);
});

test('PC 가 오래 알리지 않으면 꺼진 것으로 본다', async () => {
  const { s, tick } = setup();
  await online(s);
  assert.equal((await s.cmd_put({ device: PHONE, text: 'a' })).status, 200);
  tick(ONLINE_MS + 1000);
  await s.presence({ device: PHONE, kind: 'phone' });
  assert.equal((await s.cmd_put({ device: PHONE, text: 'b' })).json.code, 'PC_OFFLINE');
});

test('폰으로 등록된 기기만 지시를 올리고, PC 는 올리지 못한다', async () => {
  const { s } = setup(); await online(s);
  assert.equal((await s.cmd_put({ device: PC, text: 'x' })).json.code, 'NOT_PHONE');
  assert.equal((await s.cmd_put({ device: 'unknown00001', text: 'x' })).json.code, 'NOT_PHONE');
  assert.equal((await s.cmd_put({ device: PHONE, text: '   ' })).json.code, 'EMPTY');
  assert.equal((await s.cmd_put({ device: PHONE, text: 'x'.repeat(4001) })).status, 413);
});

test('저장소에는 평문이 없고 다른 계정은 볼 수 없다', async () => {
  const { s, store, raw } = setup(); await online(s);
  const r = await s.cmd_put({ device: PHONE, text: '비밀 지시: 특허 출원' });
  assert.equal(r.status, 200);
  for (const v of store.m.values()) assert.ok(!Buffer.from(v.data, 'base64').toString('utf8').includes('비밀 지시'));
  const l = await raw.cmd_list({ v: 2, phone_verify_token: 'other' });
  assert.deepEqual(l.json.cmds, []); assert.equal(l.json.pcOnline, false);
});

test('PC 가 가져가 실행하고 끝낸다 — 두 번째 PC 는 못 가져간다', async () => {
  const { s } = setup(); await online(s); await s.presence({ device: PC2, kind: 'pc' });
  const { cmd } = (await s.cmd_put({ device: PHONE, text: '등본 발급해' })).json;
  assert.equal((await s.cmd_claim({ device: PHONE, id: cmd.id })).json.code, 'NOT_PC');
  const c1 = await s.cmd_claim({ device: PC, id: cmd.id });
  assert.equal(c1.status, 200); assert.equal(c1.json.cmd.status, 'running'); assert.equal(c1.json.cmd.claimedBy, PC);
  assert.equal((await s.cmd_claim({ device: PC2, id: cmd.id })).json.code, 'NOT_QUEUED');
  assert.equal((await s.cmd_update({ device: PC2, id: cmd.id, status: 'done' })).json.code, 'NOT_OWNER');
  await s.cmd_update({ device: PC, id: cmd.id, note: '정부24 접속' });
  const done = await s.cmd_update({ device: PC, id: cmd.id, status: 'done', result: '등본 1통 발급(PDV 저장)' });
  assert.equal(done.json.cmd.status, 'done'); assert.equal(done.json.cmd.notes[0].text, '정부24 접속');
  assert.equal((await s.cmd_update({ device: PC, id: cmd.id, note: 'x' })).json.code, 'FINISHED');
  const list = (await s.cmd_list({})).json;
  assert.equal(list.cmds[0].result, '등본 1통 발급(PDV 저장)');
});

test('지정한 PC 에 보낸 지시는 그 PC 만 가져간다', async () => {
  const { s } = setup(); await online(s); await s.presence({ device: PC2, kind: 'pc' });
  const { cmd } = (await s.cmd_put({ device: PHONE, text: 'a', target: PC2 })).json;
  assert.equal((await s.cmd_claim({ device: PC, id: cmd.id })).json.code, 'OTHER_TARGET');
  assert.equal((await s.cmd_claim({ device: PC2, id: cmd.id })).status, 200);
});

test('결제·제출 같은 단계는 PC 가 멈추고, 승인은 폰에서만 — 거절하면 중단', async () => {
  const { s } = setup(); await online(s);
  const { cmd } = (await s.cmd_put({ device: PHONE, text: '특허 출원' })).json;
  await s.cmd_claim({ device: PC, id: cmd.id });
  assert.equal((await s.cmd_update({ device: PC, id: cmd.id, status: 'waiting_approval', approval: { kind: 'hack', title: 'x' } })).json.code, 'BAD_APPROVAL');
  const w = await s.cmd_update({ device: PC, id: cmd.id, status: 'waiting_approval', approval: { kind: 'submit', title: '특허청에 출원서 제출', detail: '수수료 46,000원' } });
  assert.equal(w.json.cmd.status, 'waiting_approval');
  const aid = w.json.cmd.approval.id;
  // PC 는 스스로 이어 갈 수 없다
  assert.equal((await s.cmd_update({ device: PC, id: cmd.id, status: 'running' })).json.code, 'AWAIT_APPROVAL');
  assert.equal((await s.cmd_decide({ device: PC, id: cmd.id, approval: aid, decision: 'approve' })).json.code, 'NOT_PHONE');
  assert.equal((await s.cmd_decide({ device: PHONE, id: cmd.id, approval: 'wrong', decision: 'approve' })).json.code, 'NOT_WAITING');
  const ok1 = await s.cmd_decide({ device: PHONE, id: cmd.id, approval: aid, decision: 'approve' });
  assert.equal(ok1.json.cmd.status, 'running'); assert.equal(ok1.json.cmd.approval.decision, 'approve');
  assert.equal((await s.cmd_decide({ device: PHONE, id: cmd.id, approval: aid, decision: 'approve' })).json.code, 'NOT_WAITING');   // 같은 승인을 다시 쓸 수 없다
  const w2 = await s.cmd_update({ device: PC, id: cmd.id, status: 'waiting_approval', approval: { kind: 'payment', title: '결제' } });
  const no = await s.cmd_decide({ device: PHONE, id: cmd.id, approval: w2.json.cmd.approval.id, decision: 'reject' });
  assert.equal(no.json.cmd.status, 'cancelled');
});

test('폰에서 취소하면 PC 는 더 바꾸지 못한다', async () => {
  const { s } = setup(); await online(s);
  const { cmd } = (await s.cmd_put({ device: PHONE, text: 'a' })).json;
  await s.cmd_claim({ device: PC, id: cmd.id });
  assert.equal((await s.cmd_cancel({ device: PC, id: cmd.id })).json.code, 'NOT_PHONE');
  assert.equal((await s.cmd_cancel({ device: PHONE, id: cmd.id })).json.cmd.status, 'cancelled');
  assert.equal((await s.cmd_update({ device: PC, id: cmd.id, status: 'done' })).json.code, 'FINISHED');
});

test('가져가지 않은 지시는 10분 뒤 만료된다', async () => {
  const { s, tick } = setup(); await online(s);
  const { cmd } = (await s.cmd_put({ device: PHONE, text: 'a' })).json;
  tick(QUEUE_TTL_MS + 1000); await online(s);
  const l = (await s.cmd_list({})).json;
  assert.equal(l.cmds[0].status, 'expired');
  assert.equal((await s.cmd_claim({ device: PC, id: cmd.id })).json.code, 'NOT_QUEUED');
});

test('지시 수 한도: 끝난 것부터 지우고, 진행 중만 가득 차면 거절', async () => {
  const { s, tick } = setup(); await online(s);
  for (let i = 0; i < MAX_CMDS; i++) { tick(10); assert.equal((await s.cmd_put({ device: PHONE, text: 'n' + i })).status, 200); }
  assert.equal((await s.cmd_put({ device: PHONE, text: 'more' })).json.code, 'TOO_MANY');
  const first = (await s.cmd_list({})).json.cmds.at(-1);
  await s.cmd_cancel({ device: PHONE, id: first.id });
  assert.equal((await s.cmd_put({ device: PHONE, text: 'more' })).status, 200);
  assert.equal((await s.cmd_list({})).json.cmds.length, MAX_CMDS);
});

test('대화 기록: 기기마다 따로 쓰고 합쳐 읽으며, 같은 id 는 중복 없이 한 번만 남는다', async () => {
  const { s } = setup();
  const e = (id, ts, role, text) => ({ id, ts, role, text, thread: 't1' });
  await s.log_push({ device: PHONE, entries: [e('m000001', 10, 'user', '안녕'), e('m000002', 20, 'assistant', '네')] });
  await s.log_push({ device: PHONE, entries: [e('m000001', 10, 'user', '바뀐 글'), e('m000003', 30, 'user', '이어서')] });
  await s.log_push({ device: PC, entries: [e('p000001', 25, 'cmd', '지시 실행')] });
  const r = (await s.log_pull({})).json;
  const phone = r.devices.find((d) => d.id === PHONE), pc = r.devices.find((d) => d.id === PC);
  assert.deepEqual(phone.entries.map((x) => x.id), ['m000001', 'm000002', 'm000003']);
  assert.equal(phone.entries[0].text, '안녕');   // 먼저 올린 내용이 유지된다
  assert.equal(pc.entries[0].role, 'cmd');
  const again = (await s.log_pull({ known: { [PHONE]: phone.ts, [PC]: pc.ts } })).json;
  assert.ok(again.devices.every((d) => d.unchanged));
});

test('대화 기록: 형식이 틀리면 거부, 다른 계정 자료는 섞지 않는다', async () => {
  const { s, raw } = setup();
  assert.equal((await s.log_push({ device: PHONE, entries: [{ id: '!!', ts: 1, role: 'user', text: 'x' }] })).json.code, 'BAD_ENTRIES');
  assert.equal((await s.log_push({ device: PHONE, entries: [{ id: 'abcdef', ts: 1, role: 'root', text: 'x' }] })).json.code, 'BAD_ENTRIES');
  assert.equal((await s.log_push({ device: PHONE, account: 'deadbeef', entries: [] })).json.code, 'ACCOUNT_MISMATCH');
  await s.log_push({ device: PHONE, entries: [{ id: 'abcdef', ts: 1, role: 'user', text: '내 글' }] });
  const o = await raw.log_pull({ v: 2, phone_verify_token: 'other' });
  assert.deepEqual(o.json.devices, []);
});

test('지우기는 이 계정의 것만 모두 지운다', async () => {
  const { s, raw, store } = setup(); await online(s);
  await s.cmd_put({ device: PHONE, text: 'a' });
  await s.log_push({ device: PHONE, entries: [{ id: 'abcdef', ts: 1, role: 'user', text: 'x' }] });
  await raw.presence({ v: 2, phone_verify_token: 'other', device: 'otherdev0001', kind: 'phone' });
  const r = await s.erase({});
  assert.equal(r.json.removed, 4);   // 기기 현황 2 + 지시 1 + 대화 기록 1
  assert.equal([...store.m.keys()].length, 1);   // 다른 계정의 기기 현황은 남는다
});

test('지시 목록: since 를 주면 그 뒤에 바뀐 것만 돌려주고, 전체 id 와 maxTs 를 알려 준다', async () => {
  const { s, tick } = setup(); await online(s);
  tick(10); const a = (await s.cmd_put({ device: PHONE, text: 'a' })).json.cmd;
  tick(10); const b = (await s.cmd_put({ device: PHONE, text: 'b' })).json.cmd;
  const all = (await s.cmd_list({})).json;
  assert.equal(all.cmds.length, 2); assert.deepEqual([...all.ids].sort(), [a.id, b.id].sort());
  const none = (await s.cmd_list({ since: all.maxTs })).json;
  assert.deepEqual(none.cmds, []); assert.equal(none.ids.length, 2);
  tick(10); await s.cmd_claim({ device: PC, id: a.id });
  const some = (await s.cmd_list({ since: all.maxTs })).json;
  assert.deepEqual(some.cmds.map((c) => c.id), [a.id]); assert.equal(some.cmds[0].status, 'running');
  assert.ok(some.maxTs > all.maxTs);
});

test('기기에 설치된 앱 종류(desktop·android)를 기록하고, 알 수 없는 값은 빈 값으로 둔다(설치 배너용)', async () => {
  const { s } = setup();
  await s.presence({ device: PHONE, kind: 'phone', label: '내 폰', app: 'android' });
  await s.presence({ device: PC, kind: 'pc', label: '내 PC', app: 'desktop' });
  const r = await s.presence({ device: PC2, kind: 'pc', label: '다른 PC', app: '<script>' });
  const d = r.json.devices, by = (id) => d.find((x) => x.id === id);
  assert.equal(by(PHONE).app, 'android'); assert.equal(by(PC).app, 'desktop'); assert.equal(by(PC2).app, '');
  assert.deepEqual((await s.devices({})).json.devices.map((x) => x.app).sort(), ['', 'android', 'desktop']);
});

test('사진 채널: PC 요청 → 폰 올림 → PC 가 한 번 가져가면 서버에서 지워진다', async () => {
  const { s, store } = setup(); await online(s);
  const q = await s.photo_req({ device: PC, note: '영수증' }); assert.equal(q.status, 200);
  const id = q.json.photo.id;
  assert.equal((await s.photo_take({ device: PC, id })).json.code, 'NOT_READY');
  assert.equal((await s.photo_put({ device: PC, id, mime: 'image/jpeg', data: 'AAAA' })).json.code, 'NOT_PHONE');
  assert.equal((await s.photo_put({ device: PHONE, id, mime: 'image/gif', data: 'AAAA' })).json.code, 'BAD_MIME');
  assert.equal((await s.photo_put({ device: PHONE, id, mime: 'image/jpeg', data: 'A'.repeat(MAX_PHOTO_B64 + 1) })).status, 413);
  const put = await s.photo_put({ device: PHONE, id, mime: 'image/jpeg', data: '/9j/4AAQ' }); assert.equal(put.json.photo.status, 'ready'); assert.equal(put.json.photo.data, undefined);
  assert.equal((await s.photo_put({ device: PHONE, id, mime: 'image/jpeg', data: '/9j/4AAQ' })).json.code, 'NOT_ASKED');
  assert.equal((await s.photo_list({ device: PC })).json.photos[0].status, 'ready');
  assert.equal((await s.photo_take({ device: PC2, id })).json.code, 'NOT_PC');
  const got = await s.photo_take({ device: PC, id }); assert.equal(got.json.data, '/9j/4AAQ'); assert.equal(got.json.mime, 'image/jpeg');
  assert.equal((await s.photo_take({ device: PC, id })).status, 404);
  assert.equal([...store.m.keys()].filter((x) => x.includes('cpho2')).length, 0);
});
test('사진 채널: 켜진 폰이 없으면 요청을 받지 않고, 10분이 지나면 지운다, 저장은 암호문', async () => {
  const { s, tick, store } = setup();
  await s.presence({ device: PC, kind: 'pc' });
  assert.equal((await s.photo_req({ device: PC })).json.code, 'PHONE_OFFLINE');
  await online(s);
  const id = (await s.photo_req({ device: PC })).json.photo.id;
  await s.photo_put({ device: PHONE, id, mime: 'image/png', data: 'iVBORw0KGgo=' });
  const row = [...store.m.entries()].find(([k]) => k.includes('cpho2'))[1]; assert.ok(!String(row.data).includes('iVBOR'));
  tick(PHOTO_TTL_MS + 1000);
  await s.presence({ device: PHONE, kind: 'phone' }); await s.presence({ device: PC, kind: 'pc' });
  assert.deepEqual((await s.photo_list({ device: PC })).json.photos, []);
  assert.equal((await s.photo_put({ device: PHONE, id, mime: 'image/png', data: 'iVBORw0KGgo=' })).json.code, 'NO_REQUEST');
});
test('사진 채널: 폰이 거절하면 자료 없이 끝나고, 같은 PC 의 새 요청은 지난 요청을 대체한다', async () => {
  const { s } = setup(); await online(s);
  const a = (await s.photo_req({ device: PC })).json.photo.id;
  assert.equal((await s.photo_cancel({ device: PHONE, id: a })).json.photo.status, 'cancelled');
  const b = (await s.photo_req({ device: PC })).json.photo.id, c = (await s.photo_req({ device: PC })).json.photo.id;
  const ids = (await s.photo_list({ device: PHONE })).json.photos.map((x) => x.id);
  assert.ok(!ids.includes(b) && ids.includes(c));
});
