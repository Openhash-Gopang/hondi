/* PDV 중심 기기·금고 동기화 단위 시험(Electron 없이): node test/vault-sync.test.js */
'use strict';
const assert = require('assert');
const { createVault } = require('../src/site-vault.js');
const { createSync, mergeBundles, DEFAULT_CENTER } = require('../src/vault-sync.js');

function mkVault(tag, clock) {
  let store = null, n = 0;
  const io = { read: () => (store ? JSON.parse(JSON.stringify(store)) : null), write: (o) => { store = JSON.parse(JSON.stringify(o)); }, canEncrypt: () => true,
    enc: (s) => Buffer.from('E:' + s).toString('base64'), dec: (b) => Buffer.from(b, 'base64').toString().slice(2), now: () => clock.t, id: () => tag + (++n) };
  return { v: createVault(io), raw: () => JSON.stringify(store) };
}
// 서버 흉내 — 암호문만 보관
const server = new Map();
const adapter = { put: async (k, b) => { server.set(k, Uint8Array.from(b)); }, get: async (k) => { if (!server.has(k)) throw Object.assign(new Error('없음'), { status: 404, code: 'NOT_FOUND' }); return server.get(k); }, list: async (p) => [...server.keys()].filter((k) => k.startsWith(p)).sort(), remove: async (k) => { server.delete(k); } };
const mem = () => { let o = {}; return { get: () => o, set: (x) => { o = x; } }; };
const keystore = () => { let k = null; return { load: () => k, save: (x) => { k = x; }, clear: () => { k = null; } }; };

(async () => {
  // 합치기 규칙
  const A = { device: 'a', kind: 'phone', records: [{ id: 'x', host: 'gov.kr', updatedAt: 5 }, { id: 'y', host: 'k.kr', updatedAt: 1 }], tombs: [], keypad: ['bank.kr'] };
  const Bn = { device: 'b', kind: 'pc', records: [{ id: 'x', host: 'gov.kr', note: 'pc', updatedAt: 5 }, { id: 'y', host: 'k.kr', updatedAt: 9 }], tombs: [{ id: 'z', at: 3 }], keypad: [] };
  let m = mergeBundles([A, Bn], 'phone'); assert.strictEqual(m.records.find((r) => r.id === 'x').note, undefined, '시각이 같으면 중심(폰)이 이긴다'); assert.strictEqual(m.records.find((r) => r.id === 'y').updatedAt, 9, '나중 것이 이긴다');
  m = mergeBundles([A, Bn], 'pc'); assert.strictEqual(m.records.find((r) => r.id === 'x').note, 'pc', 'PC 가 중심이면 PC 가 이긴다');
  m = mergeBundles([{ ...A, records: [{ id: 'q', updatedAt: 2 }] }, { device: 'b', kind: 'pc', records: [], tombs: [{ id: 'q', at: 4 }] }], 'phone'); assert.strictEqual(m.records.length, 0, '삭제 표시가 더 나중이면 삭제');
  m = mergeBundles([{ device: 'a', kind: 'phone', records: [{ id: 'q', updatedAt: 9 }] }, { device: 'b', kind: 'pc', records: [], tombs: [{ id: 'q', at: 4 }] }], 'phone'); assert.strictEqual(m.records.length, 1, '삭제 뒤에 다시 만든 것은 살아남는다');
  assert.strictEqual(DEFAULT_CENTER, 'phone');

  // 두 PC(같은 계정) 동기화
  const clock = { t: 1000 };
  const p1 = mkVault('p1', clock), p2 = mkVault('p2', clock);
  const s1 = createSync({ vault: p1.v, adapter, device: 'pc1pc1pc1pc1', state: mem(), keystore: keystore(), now: () => clock.t });
  const s2 = createSync({ vault: p2.v, adapter, device: 'pc2pc2pc2pc2', state: mem(), keystore: keystore(), now: () => clock.t });
  assert.strictEqual(s1.center(), 'phone', '기본 중심은 폰');
  await assert.rejects(() => s1.push(), /복구 암호/, '열쇠 없이 올릴 수 없다');
  p1.v.put({ host: 'gov.kr', username: 'hong', password: 'p@ss!', label: '정부24' });
  p1.v.put({ host: 'hometax.go.kr', method: 'cert', username: '', label: '홈택스' }); p1.v.markKeypad('bank.kr');
  await assert.rejects(() => s1.unlock('short'), /12/, '짧은 복구 암호 거부');
  await assert.rejects(() => s1.unlock('correct horse battery', 'different'), /일치/);
  assert.strictEqual((await s1.unlock('correct horse battery')).created, true);
  await s1.sync();
  const all = Buffer.concat([...server.values()].map((b) => Buffer.from(b))).toString('latin1');
  assert(!all.includes('p@ss!') && !all.includes('gov.kr') && !all.includes('hong'), '서버에는 암호문만');
  // 다른 PC: 틀린 암호 → 실패, 맞는 암호 → 복원
  await assert.rejects(() => s2.unlock('wrong wrong wrong wrong'), /./);
  assert.strictEqual((await s2.unlock('correct horse battery')).created, false);
  const r = await s2.sync(); assert(r.added >= 2, '두 항목이 내려온다: ' + JSON.stringify(r));
  const g = p2.v.list().find((x) => x.host === 'gov.kr'); assert(g && g.hasSecret); assert.strictEqual(p2.v.secretFor(g.id).password, 'p@ss!', '비밀번호까지 복원');
  assert(p2.v.isKeypad('bank.kr'), '키패드 기록도 복원');
  // 갱신 전파와 삭제 전파
  clock.t = 5000; p2.v.put({ id: g.id, host: 'gov.kr', username: 'hong', method: 'password', password: 'newpw-1' });
  await s2.sync(); await s1.sync();
  assert.strictEqual(p1.v.secretFor(g.id).password, 'newpw-1', '바뀐 비밀번호가 전파');
  clock.t = 9000; const hid = p1.v.list().find((x) => x.host === 'hometax.go.kr').id; p1.v.remove(hid);
  await s1.sync(); await s2.sync();
  assert(!p2.v.list().some((x) => x.host === 'hometax.go.kr'), '삭제가 전파');
  // 중심 기기 설정
  await s1.setCenter('tablet'); assert.strictEqual(s1.center(), 'tablet'); clock.t = 20000; await s2.pullCenter(); assert.strictEqual(s2.center(), 'tablet', '다른 PC 도 클라우드의 중심 설정을 따른다');
  await assert.rejects(() => s1.setCenter('moon'), /알 수 없는/);
  // 이 PC 에 열쇠를 남기면 복구 암호 없이 다시 쓴다
  const ks = keystore(); const s3 = createSync({ vault: mkVault('p3', clock).v, adapter, device: 'pc3pc3pc3pc3', state: mem(), keystore: ks, now: () => clock.t });
  await s3.unlock('correct horse battery'); const s3b = createSync({ vault: mkVault('p4', clock).v, adapter, device: 'pc3pc3pc3pc3', state: mem(), keystore: ks, now: () => clock.t });
  await s3b.ready(); assert((await s3b.pull()).added >= 1, '저장된 열쇠로 복구 암호 없이 받기'); s3b.lock(); assert.strictEqual(ks.load(), null);
  console.log('vault-sync: 모든 시험 통과');
})().catch((e) => { console.error(e); process.exit(1); });
