// 시험용 세계: 고정 씨앗 열쇠, 가짜 본인확인, 가짜 패스키(실제 브라우저 패스키 시험은 browser.test 에서)
import crypto from 'node:crypto';
import * as B from '../lib/base.js';
import { DOMAIN, makeEvent, eventId, subjectOf } from '../lib/event.js';
import { makeRules, CLOCK_SKEW_MS } from '../lib/rules.js';
import { WitnessLog } from '../lib/ledger.js';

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
  W.log = opts.makeLog ? await opts.makeLog(W, base) : new WitnessLog(W.logKey, rules(), () => W.now);
  W.attest = async (u, purpose, o = {}) => {
    const claim = { purpose, subject: await subjectOf(u), device: u.device, nonce: o.nonce || rnd(16), issued: o.issued ?? W.now, expires: o.expires ?? W.now + 300000, net: 'navi-test', log: HOME };
    return { nonce: claim.nonce, issued: claim.issued, expires: claim.expires, sig: await B.sign(DOMAIN.attest, claim, o.by || W.attester) };
  };
  W.u = (p, type, body, o = {}) => ({ v: 2, net: 'navi-test', log: HOME, type, who: p.who, device: p.dev.pub, seq: p.seq, prev: p.prev, time: W.now, seen: null, body, ...o });
  /** 사건을 만들고(필요하면 패스키 확인 첨부) 전송 문자열로 돌려준다 */
  W.wire = async (p, type, body, o = {}) => {
    const u = W.u(p, type, body, o.u), e = await makeEvent(u, o.signer || p.dev);
    const needs = ['device.add', 'device.revoke', 'recovery.veto', 'identity.close', 'gdc.send'].includes(type) && p.kind !== 'service';
    if (o.uv !== undefined) { if (o.uv) e.uv = o.uv; } else if (needs) e.uv = await assertion(p.passkey, await eventId(u), o.uvo);
    return B.canon(e);
  };
  W.send = async (p, type, body, o) => { const w = await W.wire(p, type, body, o); const r = await W.log.submit(w); p.seq++; p.prev = r.id; return { ...r, wire: w }; };
  W.join = async (kind = 'person') => {
    const p = { kind, dev: await newKey(), passkey: newPasskey(), code: B.newRecoveryCode(), who: '', seq: 0, prev: '' };
    const body = { kind, home: HOME };
    if (kind === 'person') { body.recovery = (await B.recoveryKey(p.code)).pub; body.passkey = p.passkey.pub; }
    const u = W.u(p, 'genesis', body); u.body = { ...body, attestation: await W.attest(u, kind === 'person' ? 'genesis' : 'service') };
    p.genesis = B.canon(await makeEvent(u, p.dev));
    const r = await W.log.submit(p.genesis); p.who = r.id; p.seq = 1; p.prev = r.id; p.receipt = r; return p;
  };
  W.bank = await W.join('service');
  ruleObj.issuer = W.bank.who; W.ruleObj = ruleObj;
  if (opts.onBank) await opts.onBank(W); else W.log.rules = rules();
  W.trust = () => ({ logKey: W.logKey.pub, rules: ruleObj });
  W.acct = p => W.log.state.accounts.get(p.who)?.seq || 0;
  W.bal = p => W.log.state.accounts.get(p.who)?.balance || 0;
  W.c = () => rnd(32);
  W.pay = async (from, to, amount) => { const r = await W.send(from, 'gdc.send', { acct_seq: W.acct(from), to: to.who, amount, commit: W.c() }); return r; };
  W.fund = async (p, amount) => { await W.send(W.bank, 'gdc.mint', { acct_seq: W.acct(W.bank), amount, commit: W.c() }); const s = await W.pay(W.bank, p, amount); await W.send(p, 'gdc.receive', { acct_seq: W.acct(p), send_id: s.id }); };
  W.recoveryRequest = async (victim, o = {}) => {
    const n = { kind: 'person', dev: await newKey(), passkey: newPasskey(), who: victim.who, seq: 0, prev: '', code: B.newRecoveryCode() };
    const body = { next_recovery: (await B.recoveryKey(n.code)).pub, passkey: n.passkey.pub };
    const u = W.u(n, 'recovery.request', body);
    const rk = await B.recoveryKey(o.code || victim.code);
    u.body = { ...body, rsig: await B.sign(DOMAIN.recover, { subject: await subjectOf(u) }, rk) };
    u.body.attestation = await W.attest(u, o.purpose || 'recovery');
    const w = B.canon(await makeEvent(u, n.dev));
    const r = await W.log.submit(w); n.seq++; n.prev = r.id; n.request = r.id; return n;
  };
  W.bundle = async () => ({ sths: [await W.log.sth()], leaf_hashes: await Promise.all(W.log.entries.map(async d => B.hex(await (await import('../lib/merkle.js')).leafHash(d)))), leaves: [...W.log.entries] });
  return W;
}
export { B };
