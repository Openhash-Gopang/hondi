// 상태 = 장부의 기록(등록부 사건과 거래)을 순서대로 계산한 결과. 서버와 검사기가 같은 함수를 쓴다.
// check() 는 아무것도 바꾸지 않고, 통과했을 때 돌려주는 commit 함수만 상태를 바꾼다.
import { must, canon, hex, verifySig, goodPublicKey } from './base.js';
import { DOMAIN, checkShape, eventId, subjectOf } from './event.js';
import { verifyUv, checkPasskeyPub } from './passkey.js';
import { checkTxShape, txId, effect, userHead, TX_MAX_LIFE_MS } from './tx.js';
import { leafHash } from './merkle.js';

export const RECOVERY_WAIT_MS = 72 * 3600 * 1000;
export const ATTEST_MAX_MS = 10 * 60 * 1000;
export const CLOCK_SKEW_MS = 5 * 60 * 1000;
const NEEDS_UV = new Set(['device.add', 'device.revoke', 'recovery.veto', 'identity.close']);

/** rules: { net, log, attester, issuer, rpId, origins:[…] } — 신뢰 기준값. 사건에서 가져오지 않는다. */
export function makeRules(r) {
  for (const k of ['net', 'log', 'attester', 'rpId']) must(typeof r[k] === 'string' && r[k], 'RULES', k);
  must(Array.isArray(r.origins) && r.origins.length, 'RULES', 'origins');
  return Object.freeze({ issuer: '', ...r, origins: Object.freeze([...r.origins]) });
}
export const newState = () => ({ ids: new Map(), devices: new Map(), chains: new Map(), accounts: new Map(), nonces: new Set(), minted: 0, burned: 0, regCount: 0, txCount: 0 });
const NO_ACCOUNT = Object.freeze({ seq: 0, head: '', balance: 0 });

async function checkAttestation(u, purpose, rules, state, at) {
  const a = u.body.attestation;
  must(!state.nonces.has(a.nonce), 'ATTESTATION_USED');
  must(a.expires >= a.issued && a.expires - a.issued <= ATTEST_MAX_MS && at >= a.issued - CLOCK_SKEW_MS && at <= a.expires, 'ATTESTATION_EXPIRED');
  const claim = { purpose, subject: await subjectOf(u), device: u.device, nonce: a.nonce, issued: a.issued, expires: a.expires, net: rules.net, log: rules.log };
  must(await verifySig(DOMAIN.attest, claim, a.sig, rules.attester), 'NO_ATTESTATION');
}

/** 등록부 사건 검사. @param at 서버가 접수한 시각(ms). 장부 잎에 함께 기록된다. */
export async function check(rules, state, e, at) {
  checkShape(e);
  const u = e.u, b = u.body;
  must(u.net === rules.net, 'WRONG_NET'); must(u.log === rules.log, 'WRONG_LOG');
  must(await verifySig(DOMAIN.event, u, e.sig, u.device), 'BAD_SIG');
  const id = await eventId(u);
  const who = u.type === 'genesis' ? id : u.who;
  const ident = state.ids.get(who);
  const ops = [];                                                  // 통과한 뒤에만 실행
  const chainKey = who + '|' + u.device, head = state.chains.get(chainKey);
  must(u.seq === (head ? head.seq + 1 : 0) && u.prev === (head ? head.id : ''), 'BAD_CHAIN');

  if (b.passkey !== undefined) await checkPasskeyPub(b.passkey);

  if (u.type === 'genesis') {
    must(!ident, 'REPLAY'); must(b.home === rules.log, 'WRONG_HOME');
    must(!state.devices.has(u.device), 'DEVICE_IN_USE');
    must(b.kind === 'service' || b.recovery !== undefined, 'RECOVERY_REQUIRED');
    must(b.kind === 'service' || b.passkey !== undefined, 'PASSKEY_REQUIRED');
    must(b.recovery !== u.device, 'RECOVERY_SAME_AS_DEVICE');
    await checkAttestation(u, b.kind === 'service' ? 'service' : 'genesis', rules, state, at);
    ops.push(() => {
      state.nonces.add(b.attestation.nonce); state.devices.set(u.device, who);
      state.ids.set(who, { kind: b.kind, devices: new Map([[u.device, true]]), passkeys: new Map(b.passkey ? [[u.device, b.passkey]] : []), recovery: b.recovery || null, pending: null, closed: false });
    });
  } else {
    must(ident, 'UNKNOWN_IDENTITY'); must(!ident.closed, 'IDENTITY_CLOSED');
    const authorized = ident.devices.get(u.device) === true;
    if (u.type === 'recovery.request' || u.type === 'recovery.finalize') {
      must(!authorized, 'DEVICE_ALREADY_AUTHORIZED');
    } else must(authorized, 'DEVICE_NOT_AUTHORIZED');
  }

  // 고위험 행위의 사용자 확인은 사람 신원에 적용한다 (서비스 신원의 열쇠는 따로 보호한다)
  if (NEEDS_UV.has(u.type) && ident.kind === 'person') {
    const keys = [...ident.passkeys].filter(([d]) => ident.devices.get(d) === true).map(([, k]) => k);
    must(keys.length, 'UV_NO_PASSKEY');
    await verifyUv(e.uv, id, keys, rules);
  } else must(e.uv === undefined, 'UV_UNEXPECTED');

  const frozen = ident && ident.pending !== null;
  switch (u.type) {
    case 'device.add': {
      must(!frozen, 'RECOVERY_PENDING');
      must(!state.devices.has(b.device), 'DEVICE_IN_USE'); must(b.device !== ident.recovery, 'RECOVERY_SAME_AS_DEVICE');
      must(await verifySig(DOMAIN.device, { who, device: b.device, by: u.device }, b.pop, b.device), 'NO_POSSESSION');
      ops.push(() => { state.devices.set(b.device, who); ident.devices.set(b.device, true); if (b.passkey) ident.passkeys.set(b.device, b.passkey); });
      break;
    }
    case 'device.revoke': {
      must(!frozen, 'RECOVERY_PENDING'); must(ident.devices.get(b.device) === true, 'UNKNOWN_DEVICE');
      must([...ident.devices.values()].filter(Boolean).length > 1, 'LAST_DEVICE');
      must(ident.kind !== 'person' || [...ident.passkeys.keys()].some(d => d !== b.device && ident.devices.get(d) === true), 'LAST_PASSKEY');
      ops.push(() => { ident.devices.set(b.device, false); ident.passkeys.delete(b.device); });
      break;
    }
    case 'recovery.request': {
      must(ident.recovery, 'NO_RECOVERY'); must(!ident.pending, 'RECOVERY_PENDING');
      must(ident.kind !== 'person' || b.passkey !== undefined, 'PASSKEY_REQUIRED');
      must(!state.devices.has(u.device), 'DEVICE_IN_USE');
      must(b.next_recovery !== ident.recovery && b.next_recovery !== u.device, 'RECOVERY_NOT_ROTATED');
      must(await verifySig(DOMAIN.recover, { subject: await subjectOf(u) }, b.rsig, ident.recovery), 'BAD_RECOVERY_CODE');   // 복구 코드
      await checkAttestation(u, 'recovery', rules, state, at);                                                              // SMS 재확인
      ops.push(() => { state.nonces.add(b.attestation.nonce); ident.pending = { id, device: u.device, since: at, next: b.next_recovery, passkey: b.passkey || null }; });
      break;
    }
    case 'recovery.veto':
      must(ident.pending && ident.pending.id === b.request, 'NO_SUCH_REQUEST');
      ops.push(() => { ident.pending = null; });
      break;
    case 'recovery.finalize': {
      const p = ident.pending;
      must(p && p.id === b.request && p.device === u.device, 'NO_SUCH_REQUEST');
      must(at - p.since >= RECOVERY_WAIT_MS, 'RECOVERY_TOO_EARLY');                                                         // 72시간
      must(!state.devices.has(u.device), 'DEVICE_IN_USE');
      ops.push(() => {
        for (const d of ident.devices.keys()) ident.devices.set(d, false);
        ident.devices.set(u.device, true); state.devices.set(u.device, who);
        ident.passkeys = new Map(p.passkey ? [[u.device, p.passkey]] : []); ident.recovery = p.next; ident.pending = null;
      });
      break;
    }
    case 'identity.close': {
      must(!frozen, 'RECOVERY_PENDING');
      must((state.accounts.get(who)?.balance || 0) === 0, 'BALANCE_NOT_ZERO');
      ops.push(() => { ident.closed = true; });
      break;
    }
    default: break;                                                 // genesis
  }
  ops.push(() => { state.chains.set(chainKey, { seq: u.seq, id }); state.regCount++; });
  return { id, who, commit: () => { for (const f of ops) f(); } };
}

/**
 * 거래 검사 (두 당사자의 본적지 L1 이 이 장부 하나인 경우). 아무것도 바꾸지 않는다.
 * 통과하면 확인서 본문(core)과 장부 잎을 만들어 돌려준다. core.reg_size 는 열쇠를 확인할 때의
 * 등록부 크기이며, 두 나무(거래·등록부) 사이의 앞뒤 순서를 확정한다.
 */
export async function checkTx(rules, state, tx, at) {
  checkTxShape(tx);
  const b = tx.b;
  must(b.net === rules.net, 'WRONG_NET');
  must(b.A.home === rules.log && b.B.home === rules.log, 'WRONG_HOME');
  must(b.A.who !== b.B.who, 'SELF_DEAL');
  must(b.expires >= b.created && b.expires - b.created <= TX_MAX_LIFE_MS, 'TX_LIFETIME');
  must(b.created <= at + CLOCK_SKEW_MS, 'TX_FROM_FUTURE'); must(at <= b.expires, 'TX_EXPIRED');
  const id = await txId(b), fx = effect(b), party = {};
  for (const [role, sig] of [['A', tx.sa], ['B', tx.sb]]) {
    const side = b[role], ident = state.ids.get(side.who);
    must(ident, 'UNKNOWN_IDENTITY', role); must(!ident.closed, 'IDENTITY_CLOSED', role);
    must(ident.devices.get(side.device) === true, 'DEVICE_NOT_AUTHORIZED', role);
    must(await verifySig(DOMAIN.tx, b, sig, side.device), 'BAD_SIG_' + role);
    const acct = state.accounts.get(side.who) || NO_ACCOUNT;
    must(side.seq === acct.seq && side.prev === acct.head, 'STALE_HEAD', role);        // 당사자 한 사람의 장부는 한 줄
    party[role] = { side, ident, acct };
  }
  if (b.kind === 'gdc.mint') must(b.A.who === rules.issuer, 'NOT_ISSUER');
  if (b.kind === 'gdc.burn') must(b.B.who === rules.issuer, 'NOT_ISSUER');
  // 보내는 쪽(A)이 사람이고 금액이 있으면 사용자 확인(패스키)이 필수. 받는 쪽은 기기 서명만.
  if (b.amount > 0 && party.A.ident.kind === 'person') {
    const keys = [...party.A.ident.passkeys].filter(([d]) => party.A.ident.devices.get(d) === true).map(([, k]) => k);
    must(keys.length, 'UV_NO_PASSKEY');
    await verifyUv(tx.uva, id, keys, rules);
  } else must(tx.uva === undefined, 'UV_UNEXPECTED');
  if (b.amount > 0) must(party.A.ident.pending === null, 'RECOVERY_PENDING');
  for (const role of ['A', 'B']) {
    const next = party[role].acct.balance + fx[role];
    must(next >= 0, 'INSUFFICIENT'); must(Number.isSafeInteger(next), 'OVERFLOW');
  }
  must(Number.isSafeInteger(state.minted + fx.minted), 'OVERFLOW');
  const core = { tx, tier: 'L1', server: rules.log, at, reg_size: state.regCount };
  const data = canon(core), leaf = await leafHash(data);
  const heads = {};
  for (const role of ['A', 'B']) { const { side } = party[role]; heads[role] = await userHead(side.who, side.seq, side.prev, id, hex(leaf)); }
  const commit = () => {
    state.minted += fx.minted; state.burned += fx.burned; state.txCount++;
    for (const role of ['A', 'B']) {                                   // 계정 객체는 바뀔 때 새로 만든다 (server/balance.js)
      const { side, acct } = party[role];
      state.accounts.set(side.who, { seq: acct.seq + 1, head: heads[role], balance: acct.balance + fx[role] });
    }
  };
  return { id, core, data, leaf, commit };
}

/** 자기 확인서를 다시 받으려는 요청: 지금 권한이 있는 기기의 서명이 있어야 한다 (번호만으로는 못 받는다). */
export async function checkFetch(rules, state, q, sig, now) {
  must(q.net === rules.net, 'WRONG_NET'); must(q.log === rules.log, 'WRONG_LOG');
  must(Math.abs(now - q.time) <= CLOCK_SKEW_MS, 'FETCH_STALE');
  must(state.ids.get(q.who)?.devices.get(q.device) === true, 'DEVICE_NOT_AUTHORIZED');
  must(await verifySig(DOMAIN.fetch, q, sig, q.device), 'BAD_SIG');
}
export { goodPublicKey };
