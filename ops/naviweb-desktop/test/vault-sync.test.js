/* PDV 변경 기록 동기화 단위 시험(Electron 없이, 실제 서버 처리기 사용): node test/vault-sync.test.js */
'use strict';
const assert = require('assert');
const { pathToFileURL } = require('url');
const path = require('path');
const { createVault } = require('../src/site-vault.js');
const { createSync, DEFAULT_CENTER } = require('../src/vault-sync.js');

const clock = { t: 1000 };
function mkDevice(tag, adapter, kind) {
  let store = null, n = 0, st = {}, ks = null;
  const io = { read: () => (store ? JSON.parse(JSON.stringify(store)) : null), write: (o) => { store = JSON.parse(JSON.stringify(o)); }, canEncrypt: () => true,
    enc: (s) => Buffer.from('E:' + s).toString('base64'), dec: (b) => Buffer.from(b, 'base64').toString().slice(2), now: () => clock.t, id: () => tag + (++n) };
  let sync;
  const v = createVault(io, { onChange: (ev) => sync && sync.markDirty(ev) });
  sync = createSync({ vault: v, adapter, device: tag.padEnd(12, '0'), kind: kind || 'pc', state: { get: () => st, set: (o) => { st = o; } }, keystore: { load: () => ks, save: (x) => { ks = x; }, clear: () => { ks = null; } }, now: () => clock.t });
  return { v, sync, raw: () => JSON.stringify(store), state: () => st };
}

(async () => {
  const H = await import(pathToFileURL(path.join(__dirname, '../../../src/worker/pdv-backup-handler.js')).href);
  const m = new Map(); const k = (g, n) => g + '\u0000' + n;
  const store = { async get(g, n) { return m.get(k(g, n)) || null; }, async put(g, n, v) { m.set(k(g, n), v); }, async list(g, p) { return [...m.keys()].filter((x) => x.startsWith(g + '\u0000')).map((x) => x.split('\u0000')[1]).filter((n) => n.startsWith(p)); }, async remove(g, n) { m.delete(k(g, n)); }, async count(g) { return [...m.keys()].filter((x) => x.startsWith(g + '\u0000') && !x.includes('slog-')).length; } };
  const srv = H.makePdvBackupServer({ store, now: () => clock.t, auth: async () => ({ ok: true, guid: 'usr1' }) });
  const b64 = (u8) => Buffer.from(u8).toString('base64'), unb = (s) => new Uint8Array(Buffer.from(s, 'base64'));
  let online = true; const fail = (r) => { throw Object.assign(new Error(r.json.message), { code: r.json.code, status: r.status }); };
  const call = async (op, body) => { if (!online) throw Object.assign(new Error('offline'), { code: 'OFFLINE' }); const r = await srv[op](body); if (r.status >= 400) fail(r); return r.json; };
  const adapter = {
    put: async (n, b) => { await call('put', { name: n, data: b64(b) }); }, get: async (n) => unb((await call('get', { name: n })).data),
    list: async (p) => (await call('list', { prefix: p })).names, remove: async (n) => { await call('remove', { name: n }); },
    append: async (b, nonce) => call('append', { nonce, data: b64(b) }),
    since: async (seq) => { const j = await call('since', { seq }); return { head: j.head, more: j.more, entries: j.entries.map((e) => ({ seq: e.seq, name: e.name, bytes: unb(e.data) })) }; },
  };

  const P = mkDevice('phoneA', adapter, 'phone'), C = mkDevice('pcB', adapter, 'pc'), D = mkDevice('tabC', adapter, 'tablet');
  assert.strictEqual(C.sync.center(), DEFAULT_CENTER, '기본 중심은 폰');
  await assert.rejects(() => C.sync.flush(), /복구 암호/, '열쇠 없이 올릴 수 없다');
  C.v.put({ host: 'gov.kr', username: 'hong', password: 'p@ss!', label: '정부24' }); C.v.put({ host: 'hometax.go.kr', method: 'cert', username: '', label: '홈택스' }); C.v.markKeypad('bank.kr');
  await assert.rejects(() => C.sync.unlock('short'), /12/); await assert.rejects(() => C.sync.unlock('correct horse battery', 'different'), /일치/);
  assert.strictEqual((await C.sync.unlock('correct horse battery')).created, true);
  clock.t = 2000; await C.sync.sync();
  const all = [...m.values()].map((x) => Buffer.from(x.data, 'base64').toString('latin1')).join('|');
  assert(!all.includes('p@ss!') && !all.includes('gov.kr') && !all.includes('hong'), '서버에는 암호문만');
  assert([...m.keys()].some((x) => /slog-0000000001-/.test(x)), '변경 기록이 서버에 쌓인다');

  // 다른 기기(폰) — 틀린 암호 거부, 맞는 암호로 따라잡기(오프라인이던 동안 쌓인 것)
  await assert.rejects(() => P.sync.unlock('wrong wrong wrong wrong'), /./);
  await P.sync.unlock('correct horse battery'); let r = await P.sync.sync(); assert(r.added >= 3, JSON.stringify(r));
  const g = P.v.list().find((x) => x.host === 'gov.kr'); assert(g && P.v.secretFor(g.id).password === 'p@ss!', '비밀번호까지 복원'); assert(P.v.isKeypad('bank.kr'));

  // 폰이 오프라인에서 수정 → 연결되면 올라가고 PC 가 받는다
  online = false; clock.t = 3000; P.v.put({ id: g.id, host: 'gov.kr', username: 'hong', method: 'password', password: 'phone-new' }); await assert.rejects(() => P.sync.sync(), /offline/); assert.strictEqual(P.sync.status().pending, 1, '올리지 못한 변경은 대기');
  online = true; clock.t = 4000; await P.sync.sync(); await C.sync.sync(); assert.strictEqual(C.v.secretFor(g.id).password, 'phone-new', '폰의 변경이 PC 로');
  // PC 가 꺼져 있는 동안 여러 변경 → 켜질 때 모두 따라잡음
  clock.t = 5000; P.v.put({ host: 'a.kr', username: 'u1', password: 'x1' }); P.v.put({ host: 'b.kr', username: 'u2', password: 'x2' }); await P.sync.sync();
  r = await C.sync.sync(); assert(C.v.list().some((x) => x.host === 'a.kr') && C.v.list().some((x) => x.host === 'b.kr'), '꺼져 있던 동안의 변경을 따라잡음: ' + JSON.stringify(r));
  // 되돌아 반영되지 않는다(내 변경이 다시 내려와도 그대로)
  const revBefore = C.v.rev(g.id); await C.sync.sync(); assert.strictEqual(C.v.rev(g.id), revBefore, '자기 변경은 다시 반영하지 않는다');

  // 동시 수정(충돌): 둘 다 같은 기준에서 고침 → 서버 순서상 나중 것이 이기고, 이전 값은 기록에 남고, conflict 표시
  clock.t = 6000; P.v.put({ id: g.id, host: 'gov.kr', username: 'hong', method: 'password', password: 'from-phone' }); C.v.put({ id: g.id, host: 'gov.kr', username: 'hong', method: 'password', password: 'from-pc' });
  await P.sync.sync(); await C.sync.sync(); await P.sync.sync();
  assert.strictEqual(P.v.secretFor(g.id).password, 'from-pc', '나중에 올라간 PC 것이 이긴다'); assert.strictEqual(C.v.secretFor(g.id).password, 'from-pc');
  assert(P.v.list().find((x) => x.id === g.id).conflict === true, '폰 쪽에는 충돌 표시');
  assert.strictEqual(C.v.list().find((x) => x.id === g.id).conflict, false, '이긴 쪽(올린 쪽)은 충돌 아님');

  // 삭제 전파, 키패드 기록 해제
  clock.t = 7000; const hid = C.v.list().find((x) => x.host === 'hometax.go.kr').id; C.v.remove(hid); C.v.remove('kp:bank.kr'); await C.sync.sync(); await P.sync.sync();
  assert(!P.v.list().some((x) => x.host === 'hometax.go.kr'), '삭제가 전파'); assert(!P.v.isKeypad('bank.kr'));

  // 새 기기가 이미 같은 사이트·아이디를 갖고 시작 → 자동으로 합치지 않는다(적용 순서에 따라 기기마다 결과가 갈라지므로). 둘 다 남기고 중복 표시만 한다
  D.v.put({ host: 'a.kr', username: 'u1', password: 'tablet-own' }); await D.sync.unlock('correct horse battery'); clock.t = 8000; await D.sync.sync();
  assert.strictEqual(D.v.list().filter((x) => x.host === 'a.kr').length, 2, '둘 다 남는다'); assert(D.v.list().filter((x) => x.host === 'a.kr').every((x) => x.dup), '중복 표시');
  await C.sync.sync(); await P.sync.sync(); assert.strictEqual(P.v.list().filter((x) => x.host === 'a.kr').length, 2); assert.strictEqual(C.v.list().filter((x) => x.host === 'a.kr').length, 2);
  const dupId = D.v.list().find((x) => x.host === 'a.kr' && x.id.startsWith('tabC')).id; D.v.remove(dupId); await D.sync.sync(); await P.sync.sync(); assert.strictEqual(P.v.list().filter((x) => x.host === 'a.kr').length, 1, '하나를 지우면 모든 기기에서 정리된다');

  // 서버가 번호를 건너뛰게 만들면(기록 숨김) 경고
  const names = [...m.keys()].filter((x) => /slog-/.test(x)).map((x) => x.split('\u0000')[1]).sort(); const mid = names[Math.floor(names.length / 2)];
  const E = mkDevice('pcE', adapter, 'pc'); const saved = m.get(k('usr1', mid)); m.delete(k('usr1', mid));
  await E.sync.unlock('correct horse battery'); await E.sync.sync().catch(() => { }); assert(/건너뛰|앞부분/.test(E.sync.status().warn), '번호가 건너뛰면 경고: ' + E.sync.status().warn); m.set(k('usr1', mid), saved);

  // 정리: 스냅샷 + 오래된 기록 삭제 후에도 새 기기가 따라잡는다
  for (let i = 0; i < 210; i++) { clock.t += 10; P.v.put({ host: 'bulk' + (i % 7) + '.kr', username: 'u' + i, method: 'other' }); }
  clock.t += 10; const cp = await P.sync.sync(); assert(cp.compacted, '중심(폰)이 동기화 끝에 스냅샷을 만든다'); assert([...m.keys()].filter((x) => /slog-/.test(x)).length < 60, '오래된 기록 정리됨: ' + [...m.keys()].filter((x) => /slog-/.test(x)).length);
  assert([...m.keys()].some((x) => /lsnap-/.test(x)), '스냅샷 객체');
  const F = mkDevice('pcF', adapter, 'pc'); await F.sync.unlock('correct horse battery'); await F.sync.sync();
  assert.strictEqual(F.v.list().filter((x) => /^bulk/.test(x.host)).length, P.v.list().filter((x) => /^bulk/.test(x.host)).length, '스냅샷으로 새 기기가 따라잡음');
  assert(F.v.secretFor(F.v.list().find((x) => x.host === 'gov.kr').id).password === 'from-pc', '스냅샷에도 비밀번호 포함');
  await C.sync.sync(); assert.strictEqual(C.v.list().filter((x) => /^bulk/.test(x.host)).length, P.v.list().filter((x) => /^bulk/.test(x.host)).length, '정리 뒤에도 기존 기기가 이어서 받는다');
  assert.strictEqual(C.sync.status().warn, '', '정상 정리는 경고 없음');

  // 중심 기기 설정
  await C.sync.setCenter('tablet'); assert.strictEqual(C.sync.center(), 'tablet'); clock.t += 100000; await P.sync.pullCenter(); assert.strictEqual(P.sync.center(), 'tablet'); await assert.rejects(() => C.sync.setCenter('moon'), /알 수 없는/);
  // 이 PC 에 열쇠를 남기면 복구 암호 없이 다시 쓰고, 지우면 잠긴다
  await F.sync.ready(); assert(F.sync.status().unlocked); F.sync.lock(); await assert.rejects(() => F.sync.pull(), /복구 암호/);
  console.log('vault-sync: 모든 시험 통과');
})().catch((e) => { console.error(e); process.exit(1); });
