// 시험용 세계: 고정 씨앗 열쇠, 가짜 본인확인, 가짜 패스키(실제 브라우저 패스키 시험은 browser.test 에서)
import crypto from 'node:crypto';
import * as B from '../lib/base.js';
import { leafHash } from '../lib/merkle.js';
import { DOMAIN, makeEvent, eventId, subjectOf } from '../lib/event.js';
import { makeRules, CLOCK_SKEW_MS } from '../lib/rules.js';
import { MemoryLedger } from '../lib/ledger.js';
import { signTx, txId } from '../lib/tx.js';
import { newUserLedger, record } from '../lib/userchain.js';

export const HOME = 'KR.JEJU.JEJU-SI.HANLIM';
export const rnd = n => B.hex(crypto.getRandomValues(new Uint8Array(n)));
export const newKey = () => B.keyFromSeed(crypto.getRandomValues(new Uint8Array(32)));
export function newPasskey() {
  const k = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { priv: k.privateKey, pub: k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') };
}
export async function assertion(pk, idHex, o = {}) {
  const cdj = Buffer.from(JSON.stringify({ type: o.type || 'webauthn.get', challenge: Buffer.from(o.challenge || idHex, 'hex').toString('base64url'), origin: o.origin || 'https://naviweb.kr', crossOrigin: false }));
  const ad = Buffer.concat([crypto.createHash('sha256').update(o.rp || 'naviweb.kr').digest(), Buffer.from([o.flags ?? 0x05, 0, 0, 0, 1])]);
  const sig = crypto.sign('sha256', Buffer.concat([ad, crypto.createHash('sha256').update(cdj).digest()]), pk.priv);
  return { ad: ad.toString('base64url'), cdj: cdj.toString('base64url'), sig: sig.toString('base64url') };
}
export async function world(opts = {}) {
  const W = { now: opts.now ?? 1_800_000_000_000, logKey: await newKey(), attester: await newKey() };
  const base = { net: 'navi-test', log: HOME, attester: W.attester.pub, rpId: 'naviweb.kr', origins: ['https://naviweb.kr'] };
  const ruleObj = { ...base };
  const rules = () => makeRules(ruleObj);
  W.log = opts.makeLog ? await opts.makeLog(W, base) : new MemoryLedger(W.logKey, rules(), () => W.now);
  W.attest = async (u, purpose, o = {}) => {
    const claim = { purpose, subject: await subjectOf(u), device: u.device, nonce: o.nonce || rnd(16), issued: o.issued ?? W.now, expires: o.expires ?? W.now + 300000, net: 'navi-test', log: HOME };
    return { nonce: claim.nonce, issued: claim.issued, expires: claim.expires, sig: await B.sign(DOMAIN.attest, claim, o.by || W.attester) };
  };
  W.u = (p, type, body, o = {}) => ({ v: 2, net: 'navi-test', log: HOME, type, who: p.who, device: p.dev.pub, seq: p.seq, prev: p.prev, time: W.now, seen: null, body, ...o });
  /** 사건을 만들고(필요하면 패스키 확인 첨부) 전송 문자열로 돌려준다 */
  W.wire = async (p, type, body, o = {}) => {
    const u = W.u(p, type, body, o.u), e = await makeEvent(u, o.signer || p.dev);
    const needs = ['device.add', 'device.revoke', 'recovery.veto', 'identity.close'].includes(type) && p.kind !== 'service';
    if (o.uv !== undefined) { if (o.uv) e.uv = o.uv; } else if (needs) e.uv = await assertion(p.passkey, await eventId(u), o.uvo);
    return B.canon(e);
  };
  W.send = async (p, type, body, o) => { const w = await W.wire(p, type, body, o); const r = await W.log.submit(w); p.seq++; p.prev = r.id; return { ...r, wire: w }; };
  W.join = async (kind = 'person') => {
    const p = { kind, dev: await newKey(), passkey: newPasskey(), code: B.newRecoveryCode(), who: '', seq: 0, prev: '', book: null };
    const body = { kind, home: HOME };
    if (kind === 'person') { body.recovery = (await B.recoveryKey(p.code)).pub; body.passkey = p.passkey.pub; }
    const u = W.u(p, 'genesis', body); u.body = { ...body, attestation: await W.attest(u, kind === 'person' ? 'genesis' : 'service') };
    p.genesis = B.canon(await makeEvent(u, p.dev));
    const r = await W.log.submit(p.genesis); p.who = r.id; p.seq = 1; p.prev = r.id; p.receipt = r; p.book = newUserLedger(r.id, [p.dev.pub]); return p;
  };
  W.bank = await W.join('service');
  ruleObj.issuer = W.bank.who; W.ruleObj = ruleObj;
  if (opts.onBank) await opts.onBank(W); else W.log.rules = rules();
  W.trust = () => ({ logKey: W.logKey.pub, rules: ruleObj });
  W.bal = p => W.log.state.accounts.get(p.who)?.balance || 0;
  W.c = () => rnd(32);
  /** 거래 본문: 두 당사자의 칸은 각자의 장부(book)에서 가져온다 */
  W.draft = (A, B_, kind, amount, o = {}) => {
    const side = (p, x) => ({ who: p.who, home: HOME, device: p.dev.pub, seq: p.book.seq, prev: p.book.head, ...x });
    return { v: 2, net: 'navi-test', kind, amount, commit: W.c(), A: side(A, o.A), B: side(B_, o.B), created: W.now, expires: W.now + 3600000, tax: W.c(), ...o.b };
  };
  W.signed = async (A, B_, body, o = {}) => {
    const tx = { b: body, sa: await signTx(body, o.signA || A.dev), sb: await signTx(body, o.signB || B_.dev) };
    if (o.uv !== undefined) { if (o.uv) tx.uva = o.uv; }
    else if (body.amount > 0 && A.kind !== 'service') tx.uva = await assertion((o.passkey || A.passkey), await txId(body), o.uvo);
    return B.canon(tx);
  };
  W.txWire = async (A, B_, kind, amount, o = {}) => W.signed(A, B_, W.draft(A, B_, kind, amount, o), o);
  /** 접수하고 두 당사자가 확인서를 각자의 장부에 기록한다 */
  W.tx = async (A, B_, kind, amount, o = {}) => {
    const wire = await W.txWire(A, B_, kind, amount, o), r = await W.log.submitTx(wire);
    A.book = await record(A.book, r, W.logKey.pub); B_.book = await record(B_.book, r, W.logKey.pub);
    return { ...r, wire };
  };
  W.pay = (from, to, amount, o) => W.tx(from, to, 'gdc.transfer', amount, o);
  W.fund = (p, amount) => W.tx(W.bank, p, 'gdc.mint', amount);
  W.recoveryRequest = async (victim, o = {}) => {
    const n = { kind: 'person', dev: await newKey(), passkey: newPasskey(), who: victim.who, seq: 0, prev: '', code: B.newRecoveryCode(), book: victim.book };
    const body = { next_recovery: (await B.recoveryKey(n.code)).pub, passkey: n.passkey.pub };
    const u = W.u(n, 'recovery.request', body);
    const rk = await B.recoveryKey(o.code || victim.code);
    u.body = { ...body, rsig: await B.sign(DOMAIN.recover, { subject: await subjectOf(u) }, rk) };
    u.body.attestation = await W.attest(u, o.purpose || 'recovery');
    const w = B.canon(await makeEvent(u, n.dev));
    const r = await W.log.submit(w); n.seq++; n.prev = r.id; n.request = r.id; return n;
  };
  const hashes = async (tx) => { const out = []; for (const d of W.log.journal) if (Object.hasOwn(JSON.parse(d), 'tx') === tx) out.push(B.hex(await leafHash(d))); return out; };
  W.bundle = async () => ({ sths: [await W.log.sth()], leaf_hashes: await hashes(true), reg_hashes: await hashes(false), leaves: [...W.log.journal] });
  return W;
}
export { B };
