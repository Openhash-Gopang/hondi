import test from 'node:test'; import assert from 'node:assert/strict';
import { world, assertion, newKey, newPasskey, rnd, HOME, B } from './helpers.js';
import { DOMAIN, makeEvent, eventId, subjectOf, decode } from '../lib/event.js';
import { RECOVERY_WAIT_MS } from '../lib/rules.js';
import { checkReceipt, checkGrowth, ParentWitness, WitnessLog, checkCosign } from '../lib/ledger.js';
import { chatItem, chatHead, verifyStream } from '../lib/chat.js';
import { audit } from '../lib/audit.js';
import { leafHash, treeHash, inclusionProof, consistencyProof, verifyInclusion, verifyConsistency, Frontier } from '../lib/merkle.js';

const no = (p, code) => assert.rejects(p, e => (assert.equal(e.code, code), true));
const act = (W, p, o) => W.send(p, 'act', { kind: 'post.write', commit: W.c() }, o);
const wireAct = (W, p, o) => W.wire(p, 'act', { kind: 'post.write', commit: W.c() }, o);

test('가입·영수증: 기기가 서버 말을 직접 검산', async () => {
  const W = await world(), a = await W.join(); const r = await act(W, a);
  assert.ok(await checkReceipt(r.wire, r, W.logKey.pub));
  assert.ok(!(await checkReceipt(r.wire, r, (await newKey()).pub)));
  assert.ok(!(await checkReceipt(r.wire, { ...r, at: r.at + 1 }, W.logKey.pub)), '접수 시각 바꾸기');
});
test('서명·형식: 변조, 타인 열쇠, 중복 키, 여분 칸, 다른 망·다른 장부', async () => {
  const W = await world(), a = await W.join(), m = await W.join();
  const w = await wireAct(W, a), o = JSON.parse(w);
  await no(W.log.submit(w.replace('post.write', 'post.erase')), 'BAD_SIG');
  await no(W.log.submit(w.replace('{"sig"', '{ "sig"').replace('{"u"', '{ "u"')), 'WIRE_NOT_CANONICAL');
  await no(W.log.submit(w.replace('"kind":"post.write"', '"kind":"x","kind":"post.write"')), 'WIRE_NOT_CANONICAL');
  await no(W.log.submit(B.canon({ ...o, extra: 1 })), 'SCHEMA');
  await no(W.log.submit(B.canon({ ...o, u: { ...o.u, body: { ...o.u.body, admin: true } } })), 'SCHEMA');
  await no(W.log.submit(await wireAct(W, { ...a, dev: m.dev }, {})), 'BAD_CHAIN');
  await no(W.log.submit(await wireAct(W, { ...a, dev: m.dev, seq: 0, prev: '' })), 'DEVICE_NOT_AUTHORIZED');
  await no(W.log.submit(await wireAct(W, a, { u: { net: 'navi-main' } })), 'WRONG_NET');
  await no(W.log.submit(await wireAct(W, a, { u: { log: 'KR.JEJU.JEJU-SI.AEWOL' } })), 'WRONG_LOG');
  await W.log.submit(w); await no(W.log.submit(w), 'BAD_CHAIN');
});
test('거부된 사건은 상태를 조금도 바꾸지 않는다', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const snap = () => JSON.stringify([W.log.state.minted, W.log.state.burned, [...W.log.state.accounts], [...W.log.state.sends], [...W.log.state.chains], W.log.state.nonces.size, W.log.leaves.length]);
  const before = snap();
  await no(W.pay(a, b, 101), 'INSUFFICIENT');
  await no(W.send(a, 'gdc.mint', { acct_seq: W.acct(a), amount: 5, commit: W.c() }), 'NOT_ISSUER');
  await no(W.send(a, 'gdc.burn', { acct_seq: W.acct(a), amount: 5, commit: W.c() }), 'NOT_ISSUER');
  await no(W.send(a, 'gdc.send', { acct_seq: 0, to: b.who, amount: 1, commit: W.c() }), 'ACCOUNT_SEQ_USED');
  await no(W.send(a, 'gdc.send', { acct_seq: W.acct(a), to: rnd(32), amount: 1, commit: W.c() }), 'UNKNOWN_RECIPIENT');
  await no(W.send(a, 'gdc.send', { acct_seq: W.acct(a), to: a.who, amount: 1, commit: W.c() }), 'SELF_SEND');
  await no(W.send(a, 'gdc.send', { acct_seq: W.acct(a), to: b.who, amount: -1, commit: W.c() }), 'SCHEMA');
  await no(W.send(a, 'gdc.send', { acct_seq: W.acct(a), to: b.who, amount: 0, commit: W.c() }), 'SCHEMA');
  assert.equal(snap(), before);
});
test('돈: 받기는 한 번, 남의 몫은 못 받고, 환급은 소각, 합계 불변', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), m = await W.join(); await W.fund(a, 100);
  const s = await W.pay(a, b, 40);
  await no(W.send(m, 'gdc.receive', { acct_seq: 0, send_id: s.id }), 'NO_SUCH_SEND');
  let v = (await W.log.sth()).value; assert.deepEqual([v.minted, v.burned, v.held, v.inflight], [100, 0, 60, 40]);
  await W.send(b, 'gdc.receive', { acct_seq: 0, send_id: s.id });
  await no(W.send(b, 'gdc.receive', { acct_seq: 1, send_id: s.id }), 'ALREADY_RECEIVED');
  const back = await W.pay(b, W.bank, 40); await W.send(W.bank, 'gdc.receive', { acct_seq: W.acct(W.bank), send_id: back.id });
  await W.send(W.bank, 'gdc.burn', { acct_seq: W.acct(W.bank), amount: 40, commit: W.c() });
  v = (await W.log.sth()).value; assert.deepEqual([v.minted, v.burned, v.held, v.inflight], [100, 40, 60, 0]);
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
test('패스키: 송금에 필수이고, 다른 사건·출처·도메인·확인 없음·타인 패스키는 거부', async () => {
  const W = await world(), a = await W.join(), b = await W.join(), m = await W.join(); await W.fund(a, 100);
  const body = () => ({ acct_seq: W.acct(a), to: b.who, amount: 1, commit: W.c() });
  await no(W.send(a, 'gdc.send', body(), { uv: null }), 'UV_REQUIRED');
  await no(W.send(a, 'gdc.send', body(), { uv: await assertion(a.passkey, rnd(32)) }), 'UV_CHALLENGE');
  await no(W.send(a, 'gdc.send', body(), { uvo: { origin: 'https://evil.example' } }), 'UV_ORIGIN');
  await no(W.send(a, 'gdc.send', body(), { uvo: { rp: 'evil.example' } }), 'UV_RPID');
  await no(W.send(a, 'gdc.send', body(), { uvo: { flags: 0x01 } }), 'UV_NOT_VERIFIED');
  await no(W.send(a, 'gdc.send', body(), { uvo: { type: 'webauthn.create' } }), 'UV_TYPE');
  await no(W.send({ ...a, passkey: m.passkey }, 'gdc.send', body()), 'UV_SIGNATURE');
  await no(act(W, a, { uv: await assertion(a.passkey, rnd(32)) }), 'UV_UNEXPECTED');
  await W.send(a, 'gdc.send', body());
});
test('기기: 추가는 기존 기기+패스키+새 기기의 소유 증명, 해지 후 거부, 마지막 기기·패스키는 못 지움', async () => {
  const W = await world(), a = await W.join(), m = await W.join();
  const d2 = await newKey(); const pop = await B.sign(DOMAIN.device, { who: a.who, device: d2.pub, by: a.dev.pub }, d2);
  await no(W.send(a, 'device.add', { device: d2.pub, pop: await B.sign(DOMAIN.device, { who: a.who, device: d2.pub, by: a.dev.pub }, m.dev) }), 'NO_POSSESSION');
  await no(W.send(a, 'device.add', { device: m.dev.pub, pop }), 'DEVICE_IN_USE');
  await no(W.send(a, 'device.revoke', { device: a.dev.pub }), 'LAST_DEVICE');
  await W.send(a, 'device.add', { device: d2.pub, pop });
  const a2 = { ...a, dev: d2, seq: 0, prev: '' }; await act(W, a2);
  await no(W.send(a2, 'device.revoke', { device: a.dev.pub }), 'LAST_PASSKEY');   // 패스키는 첫 기기에만 있다
  await W.send(a, 'device.revoke', { device: d2.pub });
  await no(act(W, a2), 'DEVICE_NOT_AUTHORIZED');
});
test('복구(D3): 복구 코드 + SMS 재확인 + 72시간. 하나라도 없으면 실패하고 대기 중 송금 정지', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100);
  await no(W.recoveryRequest(a, { code: B.newRecoveryCode() }), 'BAD_RECOVERY_CODE');
  await no(W.recoveryRequest(a, { purpose: 'genesis' }), 'NO_ATTESTATION');
  const n = await W.recoveryRequest(a);
  await no(W.recoveryRequest(a), 'RECOVERY_PENDING');
  await no(W.pay(a, b, 1), 'RECOVERY_PENDING');
  await no(act(W, n), 'DEVICE_NOT_AUTHORIZED');
  await no(W.send(n, 'recovery.finalize', { request: n.request }), 'RECOVERY_TOO_EARLY');
  W.now += RECOVERY_WAIT_MS - 1; await no(W.send(n, 'recovery.finalize', { request: n.request }), 'RECOVERY_TOO_EARLY');
  W.now += 1; await W.send(n, 'recovery.finalize', { request: n.request });
  await no(act(W, a), 'DEVICE_NOT_AUTHORIZED'); await W.pay(n, b, 100);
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
test('계정 닫기: 잔액이나 받지 않은 돈이 있으면 거부, 닫은 뒤에는 아무것도 못 함', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 10);
  await no(W.send(a, 'identity.close', {}), 'BALANCE_NOT_ZERO');
  const s = await W.pay(a, b, 10); await no(W.send(b, 'identity.close', {}), 'UNRECEIVED_FUNDS');
  await W.send(a, 'identity.close', {}); await no(act(W, a), 'IDENTITY_CLOSED');
});
test('장부 갈라보기 방지: 사건에 적힌 「본 요약값」이 이 장부와 다르면 거부', async () => {
  const W = await world(), a = await W.join(); const s = await W.log.sth();
  await act(W, a, { u: { seen: { size: s.size, root: s.root } } });
  await no(act(W, a, { u: { seen: { size: s.size, root: rnd(32) } } }), 'SEEN_MISMATCH');
  await no(act(W, a, { u: { seen: { size: 10_000, root: s.root } } }), 'SEEN_MISMATCH');
});
test('무료 대화(D2): 사슬 끝값만 접수해도 수정·삭제·순서 바꾸기·남의 글 끼우기를 적발', async () => {
  const W = await world(), a = await W.join(), m = await W.join(), stream = rnd(16), items = []; let prev = '';
  for (let i = 1; i <= 5; i++) { const it = await chatItem(prev, { stream, n: i, who: a.who, commit: W.c() }, a.dev); items.push(it); prev = await chatHead(it); }
  const cp = { stream, count: 5, head: prev };
  await W.send(a, 'chat.checkpoint', cp);
  await no(W.send(a, 'chat.checkpoint', { ...cp, count: 4 }), 'CHAT_NOT_FORWARD');
  const ok = async (who, dev) => W.log.state.ids.get(who)?.devices.get(dev) === true;
  await verifyStream(items, cp, a.who, ok);
  await no(verifyStream(items.slice(0, 4), cp, a.who, ok), 'CHAT_MISSING');
  await no(verifyStream([items[0], items[2], items[1], items[3], items[4]], cp, a.who, ok), 'CHAT_CHAIN');
  const alt = [...items]; alt[4] = await chatItem(alt[4].m.prev, { stream, n: 5, who: a.who, commit: W.c() }, a.dev);
  await no(verifyStream(alt, cp, a.who, ok), 'CHAT_CHECKPOINT');
  const forged = [...items]; forged[2] = { m: { ...items[2].m, commit: W.c() }, sig: items[2].sig };
  await no(verifyStream(forged, cp, a.who, ok), 'CHAT_SIG');
  await no(verifyStream([await chatItem('', { stream, n: 1, who: a.who, commit: W.c() }, m.dev)], { stream, count: 1, head: rnd(32) }, a.who, ok), 'CHAT_DEVICE');
  await no(verifyStream(items, cp, m.who, ok), 'CHAT_OWNER');
});
test('상위 계층(ILMV): 정상 연서, 과거를 고친 하위 장부는 중단·증거 보존', async () => {
  const W = await world(), a = await W.join(); const pk = await newKey(); const par = new ParentWitness('KR.JEJU.JEJU-SI', pk, W.logKey.pub, () => W.now);
  const s1 = await W.log.sth(); const c = await par.accept(s1, []); assert.ok(await checkCosign(c, pk.pub));
  await act(W, a); await act(W, a); const s2 = await W.log.sth();
  await par.accept(s2, await W.log.consistency(s1.size));
  W.now += 6 * 60000; await no(par.accept(s2, []), 'ILMV_STALE'); W.now -= 6 * 60000;
  // 악의적 장부: 과거 항목을 바꾸고 정상 열쇠로 다시 서명
  await act(W, a);
  W.log.leaves[1] = await leafHash('forged'); const f = new Frontier(); for (const l of W.log.leaves) await f.push(l);
  W.log.snap = { ...W.log.snap, root: B.hex(await f.root()) };
  await no(par.accept(await W.log.sth(), await W.log.consistency(s2.size)), 'ILMV_CONSISTENCY');
  assert.equal(par.halted.code, 'ILMV_CONSISTENCY'); assert.equal(par.halted.accepted.size, s2.size);
  await no(par.accept(s2, []), 'CHILD_HALTED');
});
test('상위 계층(ILMV): 돈의 합계가 맞지 않는 요약값은 중단', async () => {
  const W = await world(), a = await W.join(); await W.fund(a, 100);
  const par = new ParentWitness('P', await newKey(), W.logKey.pub, () => W.now);
  W.log.snap = { ...W.log.snap, value: { ...W.log.snap.value, held: W.log.snap.value.held + 1 } };
  await no(par.accept(await W.log.sth(), []), 'ILMV_VALUE');
});
const codes = r => r.failures.map(f => f.code);
test('검사기: 정상은 통과, 빈 묶음·기준 열쇠 없음은 「실패」', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100); await W.pay(a, b, 30);
  const bundle = await W.bundle();
  const full = await audit(bundle, W.trust()); assert.ok(full.ok, JSON.stringify(full.failures)); assert.equal(full.checked.leaves, bundle.leaves.length);
  const pub = await audit({ sths: bundle.sths, leaf_hashes: bundle.leaf_hashes }, { logKey: W.logKey.pub }); assert.ok(pub.ok && pub.mode === 'public');
  for (const bad of [{}, { sths: [] }, { leaf_hashes: bundle.leaf_hashes }, null]) assert.equal((await audit(bad, W.trust())).ok, false);
  assert.ok(codes(await audit(bundle, {})).includes('NO_TRUSTED_KEY'));
});
test('검사기: 잎 변조·삭제·추가·요약값 위조·옛 영수증과 다른 역사·정직하지 않은 증인의 규칙 위반', async () => {
  const W = await world(), a = await W.join(), b = await W.join(); await W.fund(a, 100); const r = await W.pay(a, b, 30);
  const bundle = await W.bundle(), L = bundle.leaves;
  const t1 = { ...bundle, leaves: L.map((l, i) => i === 3 ? l.replace('"amount":100', '"amount":999') : l) };
  assert.ok(codes(await audit(t1, W.trust())).includes('REPLAY'));
  const cut = { sths: bundle.sths, leaf_hashes: bundle.leaf_hashes.slice(0, -1), leaves: L.slice(0, -1) };
  assert.ok(codes(await audit(cut, W.trust())).includes('LEAVES_MISSING'));
  assert.ok(codes(await audit({ ...bundle, leaf_hashes: [...bundle.leaf_hashes, rnd(32)] }, W.trust())).includes('UNSIGNED_LEAVES'));
  assert.ok(codes(await audit({ ...bundle, sths: [{ ...bundle.sths[0], root: rnd(32) }] }, W.trust())).includes('STH_SIGNATURE'));
  // 증인이 서명 열쇠를 가지고 역사를 다시 씀 → 기기가 가진 영수증이 적발
  const W2 = new WitnessLog(W.logKey, W.log.rules, () => W.now);
  for (const d of L.slice(0, -1)) await W2.submit(B.canon(JSON.parse(d).e));
  await W2.submit(await wireAct(W, { ...a, seq: a.seq - 1, prev: JSON.parse(L.at(-1)).e.u.prev }));
  const rewritten = { sths: [await W2.sth()], leaf_hashes: await Promise.all(W2.entries.map(async d => B.hex(await leafHash(d)))), leaves: W2.entries };
  assert.ok((await audit(rewritten, W.trust())).ok, '다시 쓴 장부만 보면 정상');
  assert.ok(codes(await audit({ ...rewritten, receipts: [{ wire: r.wire, receipt: r }] }, W.trust())).includes('HISTORY_REWRITTEN'));
  assert.ok(codes(await audit({ ...rewritten, sths: [...rewritten.sths, bundle.sths[0]] }, W.trust())).includes('SPLIT_VIEW'));
  // 증인이 규칙을 무시하고 잔액 없는 송금을 장부에 넣음 → 전체 감사가 적발
  const evil = await W.wire(b, 'gdc.send', { acct_seq: 0, to: a.who, amount: 5000, commit: W.c() });
  const data = B.canon({ at: W.now, e: JSON.parse(evil) }), h = await leafHash(data);
  W.log.leaves.push(h); W.log.entries.push(data); const f = new Frontier(); for (const l of W.log.leaves) await f.push(l);
  W.log.snap = { ...W.log.snap, size: W.log.leaves.length, root: B.hex(await f.root()) };
  const rep = await audit(await W.bundle(), W.trust());
  assert.deepEqual(rep.failures.map(x => [x.code, x.reason]), [['REPLAY', 'INSUFFICIENT']]);
});
test('Merkle: 크기 1~33 모든 조합의 포함·일관성 증명, 점진 계산 일치', async () => {
  const L = []; for (let i = 0; i < 33; i++) L.push(await leafHash('l' + i)); const f = new Frontier(), z = await leafHash('z');
  for (let n = 1; n <= 33; n++) {
    const S = L.slice(0, n), root = await treeHash(S); await f.push(L[n - 1]); assert.deepEqual(await f.root(), root);
    for (let i = 0; i < n; i++) { const p = await inclusionProof(i, S); assert.ok(await verifyInclusion(L[i], i, n, p, root)); assert.ok(!(await verifyInclusion(z, i, n, p, root))); }
    for (let m = 1; m <= n; m++) { const r1 = await treeHash(L.slice(0, m)), p = await consistencyProof(m, S); assert.ok(await verifyConsistency(m, r1, n, root, p), `${m}->${n}`); assert.ok(!(await verifyConsistency(m, z, n, root, p))); if (m < n) assert.ok(!(await verifyConsistency(m, r1, n, z, p))); }
  }
});
