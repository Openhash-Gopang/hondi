import test from 'node:test'; import assert from 'node:assert/strict';
import { world, assertion, newKey, newPasskey, rnd, HOME, B } from './helpers.js';
import { DOMAIN, makeEvent, subjectOf } from '../lib/event.js';
import { signTx, txId, userHead } from '../lib/tx.js';
import { RECOVERY_WAIT_MS } from '../lib/rules.js';
import { checkReceipt, checkTxReceipt, checkGrowth, isSplitViewEvidence, txLeafHex, ParentVerifier, MemoryLedger, checkCosign } from '../lib/ledger.js';
import { newUserLedger, addOwnDevice, record, verifyUserLedger, checkBeforeSign } from '../lib/userchain.js';
import { audit } from '../lib/audit.js';
import { leafHash, treeHash, inclusionProof, consistencyProof, verifyInclusion, verifyConsistency, Frontier } from '../lib/merkle.js';

const no = (p, code) => assert.rejects(p, e => (assert.equal(e.code, code, e.message), true));
/** 등록부 사건 하나를 만들어 내는 가장 간단한 방법: 새 기기 추가 */
async function addDevice(W, a, o) {
  const dev = await newKey(), pop = await B.sign(DOMAIN.device, { who: a.who, device: dev.pub, by: a.dev.pub }, dev);
  const r = await W.send(a, 'device.add', { device: dev.pub, pop }, o);
  return { ...r, dev };
}
const addWire = async (W, a, o) => { const dev = await newKey(); return W.wire(a, 'device.add', { device: dev.pub, pop: await B.sign(DOMAIN.device, { who: a.who, device: dev.pub, by: a.dev.pub }, dev) }, o); };
const proofs = async (log, from) => ({ tx: await log.consistency(from.size), reg: await log.consistency(from.reg_size, undefined, 'reg') });
const snapshot = W => JSON.stringify([W.log.state.minted, W.log.state.burned, W.log.state.txCount, W.log.state.regCount, [...W.log.state.accounts], [...W.log.state.chains], W.log.state.nonces.size, W.log.leaves.length, W.log.regLeaves.length]);

test('가입·영수증: 기기가 서버 말을 직접 검산', async () => {
  const W = await world(), a = await W.join(); const r = await addDevice(W, a);
  assert.ok(await checkReceipt(r.wire, r, W.logKey.pub));
  assert.ok(!(await checkReceipt(r.wire, r, (await newKey()).pub)));
  assert.ok(!(await checkReceipt(r.wire, { ...r, at: r.at + 1 }, W.logKey.pub)), '접수 시각 바꾸기');
});
test('등록부 서명·형식: 변조, 타인 열쇠, 중복 키, 여분 칸, 다른 망·다른 장부, 없어진 사건 종류', async () => {
  const W = await world(), a = await W.join(), m = await W.join();
  const w = await addWire(W, a), o = JSON.parse(w);
  await no(W.log.submit(w.replace(/"time":(\d)/, (_, d) => '"time":' + (d === '1' ? '2' : '1'))), 'BAD_SIG');
  await no(W.log.submit(w.replace('{"sig"', '{ "sig"')), 'WIRE_NOT_CANONICAL');
  await no(W.log.submit(w.replace('"v":2', '"v":2,"v":2')), 'WIRE_NOT_CANONICAL');
  await no(W.log.submit(B.canon({ ...o, extra: 1 })), 'SCHEMA');
  await no(W.log.submit(B.canon({ ...o, u: { ...o.u, body: { ...o.u.body, admin: true } } })), 'SCHEMA');
  await no(W.log.submit(await addWire(W, { ...a, dev: m.dev })), 'BAD_CHAIN');
  await no(W.log.submit(await W.wire({ ...a, dev: m.dev, seq: 0, prev: '' }, 'identity.close', {})), 'DEVICE_NOT_AUTHORIZED');
  await no(W.log.submit(await addWire(W, a, { u: { net: 'navi-main' } })), 'WRONG_NET');
  await no(W.log.submit(await addWire(W, a, { u: { log: 'KR.JEJU.JEJU-SI.AEWOL' } })), 'WRONG_LOG');
  for (const type of ['act', 'read.sensitive', 'chat.checkpoint', 'gdc.mint', 'gdc.send', 'gdc.receive'])      // 혼자 하는 기록·한쪽 서명 거래는 받지 않는다
    await no(W.log.submit(await W.wire(a, type, { kind: 'x', commit: W.c() })), 'SCHEMA');
  await W.log.submit(w); await no(W.log.submit(w), 'BAD_CHAIN');
});

// ── 거래: 두 당사자의 서명 ──
test('거래: 확인서는 두 당사자가 각자 검산해 자기 장부에 잇고, 서버·두 사람의 해시 사슬이 같은 거래로 묶인다', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const before = { a: a.book, b: b.book };
  const r = await W.pay(a, b, 30);
  assert.ok(await checkTxReceipt(r, W.logKey.pub));
  assert.deepEqual([r.core.tier, r.core.server, r.core.reg_size], ['L1', HOME, W.log.state.regCount]);
  const leaf = await txLeafHex(r.core);
  assert.equal(a.book.head, await userHead(a.who, before.a.seq, before.a.head, r.txid, leaf));
  assert.equal(b.book.head, await userHead(b.who, before.b.seq, before.b.head, r.txid, leaf));
  assert.deepEqual([W.bal(a), W.bal(b), a.book.balance, b.book.balance], [70, 30, 70, 30]);
  assert.equal(W.log.state.accounts.get(a.who).head, a.book.head, '서버가 아는 머리값 = 기기의 머리값');
  assert.equal(W.log.state.accounts.get(b.who).head, b.book.head);
  for (const p of [a, b, W.bank]) await verifyUserLedger(p.book, W.logKey.pub);
});
test('확인서 위조: 금액·당사자·시각·등록부 크기·서명·자리를 바꾸거나 다른 서버 열쇠면 검산 실패', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100); const r = await W.pay(a, b, 30);
  const bad = f => { const x = structuredClone(r); f(x); return checkTxReceipt(x, W.logKey.pub); };
  for (const f of [x => { x.core.tx.b.amount = 31; }, x => { x.core.at += 1; }, x => { x.core.reg_size += 1; }, x => { x.core.tier = 'L2'; }, x => { x.core.server = 'KR.A.B.C'; },
    x => { x.core.extra = 1; }, x => { x.core.tx.sb = x.core.tx.sa; }, x => { delete x.core.tx.sb; }, x => { x.index += 1; }, x => { x.txid = rnd(32); }, x => { x.sth.reg_root = rnd(32); }]) assert.equal(await bad(f), false, String(f));
  assert.equal(await checkTxReceipt(r, (await newKey()).pub), false);
  assert.equal(await checkTxReceipt(null, W.logKey.pub), false);
});
test('받는 사람의 서명도 필수: 없음·보낸 사람이 대신 서명·서명 뒤 변조', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), m = await W.join(); await W.fund(a, 100);
  const before = snapshot(W), good = JSON.parse(await W.txWire(a, b, 'gdc.transfer', 10));
  const { sb, ...noB } = good;
  await no(W.log.submitTx(B.canon(noB)), 'SCHEMA');
  await no(W.log.submitTx(B.canon({ ...good, sb: good.sa })), 'BAD_SIG_B');
  await no(W.log.submitTx(await W.txWire(a, b, 'gdc.transfer', 10, { signB: m.dev })), 'BAD_SIG_B');
  await no(W.log.submitTx(await W.txWire(a, b, 'gdc.transfer', 10, { signA: m.dev })), 'BAD_SIG_A');
  await no(W.log.submitTx(B.canon({ ...good, b: { ...good.b, amount: 99 } })), 'BAD_SIG_A');
  await no(W.log.submitTx(await W.txWire(a, b, 'gdc.transfer', 10, { B: { device: m.dev.pub }, signB: m.dev })), 'DEVICE_NOT_AUTHORIZED');
  await no(W.log.submitTx(await W.txWire(a, b, 'gdc.transfer', 10, { B: { who: rnd(32) } })), 'UNKNOWN_IDENTITY');
  await no(W.log.submitTx(await W.txWire(a, a, 'gdc.transfer', 10)), 'SELF_DEAL');
  assert.equal(snapshot(W), before, '거부된 거래는 상태를 조금도 바꾸지 않는다');
  await W.log.submitTx(B.canon(good));
});
test('거래 형식·한도: 망, 본적지, 종류, 금액, 세무 약속값, 유효 시간', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const go = (o, amount = 10, kind = 'gdc.transfer') => async () => W.log.submitTx(await W.txWire(a, b, kind, amount, o));
  const before = snapshot(W);
  await no(go({ b: { net: 'navi-main' } })(), 'WRONG_NET');
  await no(go({ A: { home: 'KR.JEJU.JEJU-SI.AEWOL' } })(), 'WRONG_HOME');
  await no(go({ B: { home: 'KR.JEJU.JEJU-SI.AEWOL' } })(), 'WRONG_HOME');
  await no(go({}, 101)(), 'INSUFFICIENT');
  await no(go({}, 0)(), 'SCHEMA'); await no(go({}, -1)(), 'SCHEMA'); await no(go({}, 1, 'agreement')(), 'SCHEMA'); await no(go({}, 1, 'gdc.send')(), 'SCHEMA');
  await no(go({ b: { tax: 'x' } })(), 'SCHEMA'); await no(go({ b: { memo: 'x' } })(), 'SCHEMA');
  await no(go({ b: { created: W.now - 10, expires: W.now - 1 } })(), 'TX_EXPIRED');
  await no(go({ b: { created: W.now + 6 * 60000, expires: W.now + 7 * 60000 } })(), 'TX_FROM_FUTURE');
  await no(go({ b: { expires: W.now + 25 * 3600000 } })(), 'TX_LIFETIME');
  await no(go({ b: { expires: W.now - 1 } })(), 'TX_LIFETIME');
  assert.equal(snapshot(W), before);
});
test('돈: 발행·소각은 발행 신원과 이용자의 두 당사자 거래이고, 발행 − 소각 = 보유가 늘 맞는다', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const sum = async () => { const v = (await W.log.sth()).value; return [v.minted, v.burned, v.held]; };
  await no(W.tx(a, b, 'gdc.mint', 5), 'NOT_ISSUER');
  await no(W.tx(a, b, 'gdc.burn', 5), 'NOT_ISSUER');
  await W.pay(a, b, 40); assert.deepEqual(await sum(), [100, 0, 100]);
  await W.tx(b, W.bank, 'gdc.burn', 40); assert.deepEqual(await sum(), [100, 40, 60]);
  assert.deepEqual([W.bal(a), W.bal(b), W.bal(W.bank), b.book.balance, W.bank.book.balance], [60, 0, 0, 0, 0]);
  await no(W.tx(b, W.bank, 'gdc.burn', 1), 'INSUFFICIENT');
});
test('패스키: 사람이 돈을 보낼 때 필수이고, 다른 거래·출처·도메인·확인 없음·타인 패스키는 거부. 금액 없는 합의와 서비스 신원은 붙이지 않는다', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), m = await W.join(); await W.fund(a, 100);
  const go = async o => W.log.submitTx(await W.txWire(a, b, 'gdc.transfer', 1, o));
  await no(go({ uv: null }), 'UV_REQUIRED');
  await no(go({ uv: await assertion(a.passkey, rnd(32)) }), 'UV_CHALLENGE');
  await no(go({ uvo: { origin: 'https://evil.example' } }), 'UV_ORIGIN');
  await no(go({ uvo: { rp: 'evil.example' } }), 'UV_RPID');
  await no(go({ uvo: { flags: 0x01 } }), 'UV_NOT_VERIFIED');
  await no(go({ uvo: { type: 'webauthn.create' } }), 'UV_TYPE');
  await no(go({ passkey: m.passkey }), 'UV_SIGNATURE');
  await no(W.log.submitTx(await W.txWire(a, b, 'agreement', 0, { uv: await assertion(a.passkey, rnd(32)) })), 'UV_UNEXPECTED');
  await no(W.log.submitTx(await W.txWire(W.bank, a, 'gdc.mint', 1, { uv: await assertion(a.passkey, rnd(32)) })), 'UV_UNEXPECTED');
  await W.pay(a, b, 1);
  await W.tx(a, b, 'agreement', 0);
  assert.equal(a.book.seq, 3); await verifyUserLedger(a.book, W.logKey.pub);
});
test('이중 지출·낡은 장부: 같은 순번의 거래는 하나만. 확인서를 기록하지 않으면 다음 거래를 못 한다', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), c = await W.join(); await W.fund(a, 100);
  const x = await W.txWire(a, b, 'gdc.transfer', 100), y = await W.txWire(a, c, 'gdc.transfer', 100);
  const rx = await W.log.submitTx(x);                       // 확인서를 아직 기록하지 않음
  await no(W.log.submitTx(y), 'STALE_HEAD');
  await no(W.pay(a, c, 1), 'STALE_HEAD');
  await no(W.log.submitTx(x), 'STALE_HEAD');                // (메모리 기준 장부는 재전송 처리를 하지 않는다)
  await no(W.pay(c, a, 1), 'STALE_HEAD');                   // 받는 쪽의 칸이 낡아도 거부
  a.book = await record(a.book, rx, W.logKey.pub);
  await no(W.pay(c, b, 1), 'STALE_HEAD'); b.book = await record(b.book, rx, W.logKey.pub);
  assert.equal(W.bal(a), 0);
  await W.pay(b, c, 5);
});
test('이용자 장부: 순서대로만, 한 번만, 내 거래만, 보관본 변조 적발', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), m = await W.join(); await W.fund(a, 100);
  const old = a.book, r1 = await W.pay(a, b, 10), r2 = await W.pay(a, b, 20);
  await no(record(old, r2, W.logKey.pub), 'RECEIPT_GAP');
  assert.equal(await record(a.book, r1, W.logKey.pub), a.book, '이미 기록한 확인서는 그대로');
  await no(record(m.book, r1, W.logKey.pub), 'NOT_MY_TX');
  await no(record(old, { ...r1, index: r1.index + 1 }, W.logKey.pub), 'BAD_RECEIPT');
  await verifyUserLedger(a.book, W.logKey.pub);
  await no(verifyUserLedger({ ...a.book, balance: a.book.balance + 1 }, W.logKey.pub), 'LEDGER_CONFLICT');
  await no(verifyUserLedger({ ...a.book, receipts: a.book.receipts.slice(0, -1) }, W.logKey.pub), 'LEDGER_CONFLICT');
  await no(verifyUserLedger({ ...a.book, receipts: [a.book.receipts[1], a.book.receipts[0], a.book.receipts[2]] }, W.logKey.pub), 'RECEIPT_GAP');
});
test('갈라진 장부: 같은 순번의 다른 거래, 같은 크기의 다른 서명은 기기가 적발', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), c = await W.join(); await W.fund(a, 100); await W.fund(b, 10);
  const old = a.book, bOld = b.book, r1 = await W.pay(a, c, 10);
  const forkAt = async n => {                                  // 앞의 n 개 기록까지 같은 두 번째 장부 (같은 서버 열쇠)
    const f = new MemoryLedger(W.logKey, W.log.rules, () => W.now);
    for (const d of W.log.journal.slice(0, n)) { const x = JSON.parse(d); await (x.tx ? f.submitTx(B.canon(x.tx)) : f.submit(B.canon(x.e))); }
    return f;
  };
  const n = W.log.journal.length, cAfterR1 = c.book;
  const other = await (await forkAt(n - 1)).submitTx(await W.txWire({ ...a, book: old }, { ...b, book: bOld }, 'gdc.transfer', 99));
  await no(record(a.book, other, W.logKey.pub), 'LEDGER_CONFLICT');                  // a 의 같은 순번에 다른 거래
  assert.ok(await isSplitViewEvidence(r1.sth, other.sth, W.logKey.pub));
  // a 가 r1 을 나중에 다시 받아 크기 4의 서명을 가지고 있는데, 갈라진 장부가 다음 거래에 다른 크기 4를 서명
  await W.pay(b, c, 1);
  const late = { ...r1, proof: (await inclusionProof(r1.index, W.log.leaves)).map(B.hex), sth: await W.log.sth() };
  const book = await record(old, late, W.logKey.pub);
  const next = await (await forkAt(n)).submitTx(await W.txWire({ ...a, book }, { ...c, book: cAfterR1 }, 'gdc.transfer', 1));
  assert.equal(next.sth.size, late.sth.size);
  await no(record(book, next, W.logKey.pub), 'SPLIT_VIEW');
});
test('서버 혼자서는 내 거래를 꾸밀 수 없다: 다른 열쇠로 만든 내 서명, 유효 시간 밖의 접수 시각', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  // 서버가 자기 열쇠를 a 의 기기처럼 넣고, 등록부 검사를 건너뛰어 서명한 확인서를 만든다
  const fake = await newKey(), body = W.draft(a, b, 'gdc.transfer', 100, { A: { device: fake.pub } });
  const forge = async (tx, at) => {
    const core = { tx, tier: 'L1', server: HOME, at, reg_size: W.log.state.regCount };
    const L = [...W.log.leaves, await leafHash(B.canon(core))], now = await W.log.sth();
    const { sthBody } = await import('../lib/ledger.js');
    const sth = sthBody({ ...now, size: L.length, root: B.hex(await treeHash(L)), time: Math.max(now.time, at) });
    return { txid: await txId(tx.b), core, index: L.length - 1, proof: (await inclusionProof(L.length - 1, L)).map(B.hex), sth: { ...sth, sig: await B.sign(DOMAIN.sth, sth, W.logKey) } };
  };
  const forged = await forge({ b: body, sa: await signTx(body, fake), sb: await signTx(body, b.dev) }, W.now);
  assert.ok(await checkTxReceipt(forged, W.logKey.pub), '서명과 포함만 보면 맞는 모양');
  await no(record(a.book, forged, W.logKey.pub), 'NOT_MY_DEVICE');
  // 내가 서명했지만 접수되지 않고 만료된 거래를 만료 뒤의 시각으로 확인
  const mine = JSON.parse(await W.txWire(a, b, 'gdc.transfer', 1));
  assert.ok(!(await checkTxReceipt(await forge(mine, mine.b.expires + 1), W.logKey.pub)));
});
test('서명하기 전 확인: 내 순번·머리값·기기·잔액·유효 시간', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const body = W.draft(a, b, 'gdc.transfer', 100);
  assert.equal(checkBeforeSign(a.book, body, a.dev.pub, W.now), 'A'); assert.equal(checkBeforeSign(b.book, body, b.dev.pub, W.now), 'B');
  const bad = (x, code, led = a.book, dev = a.dev.pub, now = W.now) => assert.throws(() => checkBeforeSign(led, x, dev, now), e => e.code === code, code);
  bad({ ...body, amount: 101 }, 'INSUFFICIENT'); bad({ ...body, A: { ...body.A, seq: 0, prev: '' } }, 'STALE_HEAD');
  bad(body, 'NOT_MY_DEVICE', a.book, b.dev.pub); bad(body, 'NOT_MY_TX', newUserLedger(rnd(32), [a.dev.pub])); bad(body, 'TX_LIFETIME', a.book, a.dev.pub, body.expires + 1);
});
test('본인확인 증명: 없음·타인 서명·만료·긴 유효기간·다른 용도·재사용·다른 사건에 붙이기', async () => {
  const W = await world();
  const mk = async (o = {}, tweak) => { const dev = await newKey(), p = { dev, who: '', seq: 0, prev: '' };
    const body = { kind: 'person', home: HOME, recovery: (await B.recoveryKey(B.newRecoveryCode())).pub, passkey: newPasskey().pub };
    const u = W.u(p, 'genesis', body); const att = await W.attest(u, o.purpose || 'genesis', o); u.body = { ...body, attestation: att }; if (tweak) await tweak(u);
    return B.canon(await makeEvent(u, dev)); };
  await no(W.log.submit(await mk({ by: await newKey() })), 'NO_ATTESTATION');
  await no(W.log.submit(await mk({ expires: W.now - 1, issued: W.now - 1000 })), 'ATTESTATION_EXPIRED');
  await no(W.log.submit(await mk({ expires: W.now + 3600000 })), 'ATTESTATION_EXPIRED');
  await no(W.log.submit(await mk({ purpose: 'recovery' })), 'NO_ATTESTATION');
  await no(W.log.submit(await mk({ purpose: 'service' })), 'NO_ATTESTATION');
  await no(W.log.submit(await mk({}, async u => { u.body.recovery = (await newKey()).pub; })), 'NO_ATTESTATION');
  const nonce = rnd(16); await W.log.submit(await mk({ nonce })); await no(W.log.submit(await mk({ nonce })), 'ATTESTATION_USED');
});
test('가입 조건: 사람은 복구 열쇠와 쓸 수 있는 패스키가 있어야 한다', async () => {
  const W = await world();
  const mk = async body => { const dev = await newKey(); const u = W.u({ dev, who: '', seq: 0, prev: '' }, 'genesis', body); u.body = { ...body, attestation: await W.attest(u, 'genesis') }; return B.canon(await makeEvent(u, dev)); };
  const rec = (await newKey()).pub;
  await no(W.log.submit(await mk({ kind: 'person', home: HOME, passkey: newPasskey().pub })), 'RECOVERY_REQUIRED');
  await no(W.log.submit(await mk({ kind: 'person', home: HOME, recovery: rec })), 'PASSKEY_REQUIRED');
  await no(W.log.submit(await mk({ kind: 'person', home: HOME, recovery: rec, passkey: 'AAAA' })), 'BAD_PASSKEY');
});
test('기기: 추가는 기존 기기+패스키+새 기기의 소유 증명, 해지한 기기는 거래 서명도 못 함, 마지막 기기·패스키는 못 지움', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), m = await W.join(); await W.fund(a, 100);
  const d2 = await newKey(); const pop = await B.sign(DOMAIN.device, { who: a.who, device: d2.pub, by: a.dev.pub }, d2);
  await no(W.send(a, 'device.add', { device: d2.pub, pop: await B.sign(DOMAIN.device, { who: a.who, device: d2.pub, by: a.dev.pub }, m.dev) }), 'NO_POSSESSION');
  await no(W.send(a, 'device.add', { device: m.dev.pub, pop }), 'DEVICE_IN_USE');
  await no(W.send(a, 'device.revoke', { device: a.dev.pub }), 'LAST_DEVICE');
  await no(W.send(a, 'device.add', { device: d2.pub, pop }, { uv: null }), 'UV_REQUIRED');
  await W.send(a, 'device.add', { device: d2.pub, pop });
  const a2 = { ...a, dev: d2, seq: 0, prev: '' };
  await no(W.pay({ ...a2, book: newUserLedger(a.who, [d2.pub]) }, b, 1), 'STALE_HEAD');      // 다른 기기의 장부가 뒤처져 있으면 갈라지지 않고 거부
  await no(W.send(a2, 'device.revoke', { device: a.dev.pub }), 'LAST_PASSKEY');     // 패스키는 첫 기기에만 있다
  a2.book = addOwnDevice(a.book, d2.pub); await W.pay(a2, b, 1);                      // 장부를 옮겨 받은 새 기기는 이어 갈 수 있다
  await W.send(a, 'device.revoke', { device: d2.pub });
  await no(W.pay(a2, b, 1), 'DEVICE_NOT_AUTHORIZED');
});
test('복구(D3): 복구 코드 + SMS 재확인 + 72시간. 대기 중에는 돈을 보낼 수 없고, 새 기기는 같은 장부를 이어 간다', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100); await W.fund(b, 10);
  await no(W.recoveryRequest(a, { code: B.newRecoveryCode() }), 'BAD_RECOVERY_CODE');
  await no(W.recoveryRequest(a, { purpose: 'genesis' }), 'NO_ATTESTATION');
  const n = await W.recoveryRequest(a);
  await no(W.recoveryRequest(a), 'RECOVERY_PENDING');
  await no(W.pay(a, b, 1), 'RECOVERY_PENDING');
  await W.pay(b, a, 1); n.book = addOwnDevice(a.book, n.dev.pub);                // 받는 것은 막지 않는다. 새 기기는 백업한 장부를 옮겨 받는다
  await no(W.pay(n, b, 1), 'DEVICE_NOT_AUTHORIZED');
  await no(W.send(n, 'recovery.finalize', { request: n.request }), 'RECOVERY_TOO_EARLY');
  W.now += RECOVERY_WAIT_MS - 1; await no(W.send(n, 'recovery.finalize', { request: n.request }), 'RECOVERY_TOO_EARLY');
  W.now += 1; await W.send(n, 'recovery.finalize', { request: n.request });
  await no(W.pay(a, b, 1), 'DEVICE_NOT_AUTHORIZED'); await W.pay(n, b, 101);
  await verifyUserLedger(n.book, W.logKey.pub);
  await no(W.recoveryRequest(a), 'BAD_RECOVERY_CODE');                       // 옛 코드는 폐기
});
test('복구 거부권: 기존 기기의 패스키 확인으로만 취소', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const n = await W.recoveryRequest(a);
  await no(W.send(a, 'recovery.veto', { request: n.request }, { uv: null }), 'UV_REQUIRED');
  await no(W.send(n, 'recovery.veto', { request: n.request }, { uv: null }), 'DEVICE_NOT_AUTHORIZED');
  await W.send(a, 'recovery.veto', { request: n.request });
  W.now += RECOVERY_WAIT_MS; await no(W.send(n, 'recovery.finalize', { request: n.request }), 'NO_SUCH_REQUEST');
  await W.pay(a, b, 1);
});
test('계정 닫기: 잔액이 있으면 거부, 닫은 뒤에는 보내지도 받지도 못함', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 10); await W.fund(b, 10);
  await no(W.send(a, 'identity.close', {}), 'BALANCE_NOT_ZERO');
  await W.pay(a, b, 10);
  await W.send(a, 'identity.close', {});
  await no(W.send(a, 'identity.close', {}), 'IDENTITY_CLOSED');
  await no(W.pay(b, a, 1), 'IDENTITY_CLOSED'); await no(W.tx(a, b, 'agreement', 0), 'IDENTITY_CLOSED');
});
test('장부 갈라보기 방지: 등록부 사건에 적힌 「본 요약값」이 이 장부와 다르면 거부', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100); const s = await W.log.sth();
  await W.pay(a, b, 1);
  await addDevice(W, a, { u: { seen: { size: s.size, root: s.root } } });
  await no(addDevice(W, a, { u: { seen: { size: s.size, root: rnd(32) } } }), 'SEEN_MISMATCH');
  await no(addDevice(W, a, { u: { seen: { size: 10_000, root: s.root } } }), 'SEEN_MISMATCH');
});
test('상위 계층(ILMV): 두 나무 모두의 일관성. 과거를 고친 하위 장부는 중단·증거 보존', async () => {
  for (const tree of ['tx', 'reg']) {
    const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
    const pk = await newKey(); const par = new ParentVerifier('KR.JEJU.JEJU-SI', pk, W.logKey.pub, () => W.now);
    const s1 = await W.log.sth(); const c = await par.accept(s1, { tx: [], reg: [] }); assert.ok(await checkCosign(c, pk.pub));
    assert.ok(!(await checkCosign({ ...c, reg_root: rnd(32) }, pk.pub)));
    await W.pay(a, b, 1); await addDevice(W, a); const s2 = await W.log.sth();
    await par.accept(s2, await proofs(W.log, s1));
    W.now += 6 * 60000; await no(par.accept(s2, await proofs(W.log, s2)), 'ILMV_STALE'); W.now -= 6 * 60000;
    // 악의적 장부: 과거 항목을 바꾸고 정상 열쇠로 다시 서명
    await W.pay(a, b, 1);
    const L = tree === 'tx' ? W.log.leaves : W.log.regLeaves; L[0] = await leafHash('forged');
    const f = new Frontier(); for (const l of L) await f.push(l);
    W.log.snap = { ...W.log.snap, [tree === 'tx' ? 'root' : 'reg_root']: B.hex(await f.root()) };
    await no(par.accept(await W.log.sth(), await proofs(W.log, s2)), 'ILMV_CONSISTENCY');
    assert.equal(par.halted.code, 'ILMV_CONSISTENCY'); assert.equal(par.halted.accepted.size, s2.size);
    await no(par.accept(s2, { tx: [], reg: [] }), 'CHILD_HALTED');
  }
});
test('상위 계층(ILMV): 돈의 합계가 맞지 않는 요약값은 중단', async () => {
  const W = await world(), a = await W.join(); await W.fund(a, 100);
  const par = new ParentVerifier('P', await newKey(), W.logKey.pub, () => W.now);
  W.log.snap = { ...W.log.snap, value: { ...W.log.snap.value, held: W.log.snap.value.held + 1 } };
  await no(par.accept(await W.log.sth(), { tx: [], reg: [] }), 'ILMV_VALUE');
});
const codes = r => r.failures.map(f => f.code);
test('검사기: 정상은 통과, 빈 묶음·기준 열쇠 없음은 「실패」', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100); const r = await W.pay(a, b, 30);
  const bundle = await W.bundle();
  const full = await audit({ ...bundle, receipts: [...a.book.receipts, { wire: a.genesis, receipt: a.receipt }] }, W.trust());
  assert.ok(full.ok, JSON.stringify(full.failures)); assert.equal(full.checked.leaves, bundle.leaves.length); assert.equal(full.checked.receipts, 3);
  const open = { sths: bundle.sths, leaf_hashes: bundle.leaf_hashes, reg_hashes: bundle.reg_hashes };
  const pub = await audit(open, { logKey: W.logKey.pub }); assert.ok(pub.ok && pub.mode === 'public', JSON.stringify(pub.failures));
  assert.ok(!JSON.stringify(open).includes(r.core.tx.b.commit) && !JSON.stringify(open).includes(a.who), '공개 묶음에는 거래 내용·당사자가 없다');
  for (const bad of [{}, { sths: [] }, { leaf_hashes: bundle.leaf_hashes }, null]) assert.equal((await audit(bad, W.trust())).ok, false);
  assert.ok(codes(await audit(bundle, {})).includes('NO_TRUSTED_KEY'));
});
/** 서버 열쇠를 가진 운영자가 규칙을 거치지 않고 기록을 끼워 넣고 다시 서명한 장부 */
async function inject(W, data, tx) {
  const h = await leafHash(data), L = tx ? W.log.leaves : W.log.regLeaves;
  L.push(h); W.log.journal.push(data); const f = new Frontier(); for (const l of L) await f.push(l);
  W.log.snap = { ...W.log.snap, ...(tx ? { size: L.length, root: B.hex(await f.root()) } : { reg_size: L.length, reg_root: B.hex(await f.root()) }) };
}
test('검사기: 잎 변조·삭제·추가·요약값 위조·다시 쓴 역사·갈라진 장부', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100); const r = await W.pay(a, b, 30);
  const bundle = await W.bundle(), L = bundle.leaves;
  const t1 = { ...bundle, leaves: L.map(l => l.replace('"amount":100', '"amount":999')) };
  assert.ok(codes(await audit(t1, W.trust())).includes('REPLAY'));
  const cut = { ...bundle, leaf_hashes: bundle.leaf_hashes.slice(0, -1), leaves: L.slice(0, -1) };
  assert.ok(codes(await audit(cut, W.trust())).includes('LEAVES_MISSING'));
  for (const k of ['leaf_hashes', 'reg_hashes']) assert.ok(codes(await audit({ ...bundle, [k]: [...bundle[k], rnd(32)] }, W.trust())).includes('UNSIGNED_LEAVES'));
  assert.ok(codes(await audit({ ...bundle, sths: [{ ...bundle.sths[0], root: rnd(32) }] }, W.trust())).includes('STH_SIGNATURE'));
  // 서버가 서명 열쇠를 가지고 마지막 거래를 지우고 역사를 다시 씀 → 당사자가 가진 확인서가 적발
  const W2 = new MemoryLedger(W.logKey, W.log.rules, () => W.now);
  for (const d of L.slice(0, -1)) { const x = JSON.parse(d); await (x.tx ? W2.submitTx(B.canon(x.tx)) : W2.submit(B.canon(x.e))); }
  const prevBook = { ...a.book, seq: a.book.seq - 1, head: r.core.tx.b.A.prev };
  await W2.submitTx(await W.txWire({ ...a, book: prevBook }, { ...b, book: { ...b.book, seq: 0, head: '' } }, 'gdc.transfer', 1));
  const hs = async tx => { const out = []; for (const d of W2.journal) if (!!JSON.parse(d).tx === tx) out.push(B.hex(await leafHash(d))); return out; };
  const rewritten = { sths: [await W2.sth()], leaf_hashes: await hs(true), reg_hashes: await hs(false), leaves: W2.journal };
  assert.ok((await audit(rewritten, W.trust())).ok, '다시 쓴 장부만 보면 정상');
  assert.ok(codes(await audit({ ...rewritten, receipts: [r] }, W.trust())).includes('HISTORY_REWRITTEN'));
  assert.ok(codes(await audit({ ...rewritten, sths: [...rewritten.sths, bundle.sths[0]] }, W.trust())).includes('SPLIT_VIEW'));
});
test('검사기: 서버가 규칙을 어기고 넣은 거래 — 받는 사람 서명 없음, 잔액 부족, 등록부 순서 속이기', async () => {
  const mk = async tamper => {
    const W = await world(), a = await W.join(), b = await W.join(), m = await W.join(); await W.fund(a, 100);
    const amount = tamper === 'poor' ? 5000 : 10;
    const tx = JSON.parse(await W.txWire(a, b, 'gdc.transfer', amount, tamper === 'forged-b' ? { signB: m.dev } : {}));
    const core = { tx, tier: 'L1', server: HOME, at: W.now, reg_size: W.log.state.regCount - (tamper === 'order' ? 1 : 0) };
    await inject(W, B.canon(core), true);
    return (await audit(await W.bundle(), W.trust())).failures.map(x => [x.code, x.reason]);
  };
  assert.deepEqual(await mk('forged-b'), [['REPLAY', 'BAD_SIG_B']]);
  assert.deepEqual(await mk('poor'), [['REPLAY', 'INSUFFICIENT']]);
  assert.deepEqual(await mk('order'), [['REPLAY', 'CORE_MISMATCH']]);
});
test('두 나무의 앞뒤 순서: 한쪽은 거래가, 다른 쪽은 등록부가 더 긴 두 서명은 모순', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const fork = new MemoryLedger(W.logKey, W.log.rules, () => W.now);
  for (const d of W.log.journal) { const x = JSON.parse(d); await (x.tx ? fork.submitTx(B.canon(x.tx)) : fork.submit(B.canon(x.e))); }
  const w = await W.txWire(a, b, 'agreement', 0); await W.log.submitTx(w);
  await fork.submit(await addWire(W, a));
  assert.ok(await isSplitViewEvidence(await W.log.sth(), await fork.sth(), W.logKey.pub));
  const s = await W.log.sth(); assert.ok(!(await isSplitViewEvidence(s, await W.log.sth(), W.logKey.pub)));
});
test('Merkle: 크기 1~33 모든 조합의 포함·일관성 증명, 점진 계산 일치', async () => {
  const L = []; for (let i = 0; i < 33; i++) L.push(await leafHash('l' + i)); const f = new Frontier(), z = await leafHash('z');
  for (let n = 1; n <= 33; n++) {
    const S = L.slice(0, n), root = await treeHash(S); await f.push(L[n - 1]); assert.deepEqual(await f.root(), root);
    for (let i = 0; i < n; i++) { const p = await inclusionProof(i, S); assert.ok(await verifyInclusion(L[i], i, n, p, root)); assert.ok(!(await verifyInclusion(z, i, n, p, root))); }
    for (let m = 1; m <= n; m++) { const r1 = await treeHash(L.slice(0, m)), p = await consistencyProof(m, S); assert.ok(await verifyConsistency(m, r1, n, root, p), `${m}->${n}`); assert.ok(!(await verifyConsistency(m, z, n, root, p))); if (m < n) assert.ok(!(await verifyConsistency(m, r1, n, z, p))); }
  }
});
