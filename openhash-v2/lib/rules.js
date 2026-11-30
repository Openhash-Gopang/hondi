// 상태 = 장부의 사건을 순서대로 계산한 결과. 증인과 검사기가 같은 함수를 쓴다.
// check() 는 아무것도 바꾸지 않고, 통과했을 때 돌려주는 commit 함수만 상태를 바꾼다.
import { must, canon, verifySig, goodPublicKey } from './base.js';
import { DOMAIN, checkShape, eventId, subjectOf } from './event.js';
import { verifyUv, checkPasskeyPub } from './passkey.js';

export const RECOVERY_WAIT_MS = 72 * 3600 * 1000;
export const ATTEST_MAX_MS = 10 * 60 * 1000;
export const CLOCK_SKEW_MS = 5 * 60 * 1000;
const NEEDS_UV = new Set(['device.add', 'device.revoke', 'recovery.veto', 'identity.close', 'gdc.send']);

/** rules: { net, log, attester, issuer, rpId, origins:[…] } — 신뢰 기준값. 사건에서 가져오지 않는다. */
export function makeRules(r) {
  for (const k of ['net', 'log', 'attester', 'rpId']) must(typeof r[k] === 'string' && r[k], 'RULES', k);
  must(Array.isArray(r.origins) && r.origins.length, 'RULES', 'origins');
  return Object.freeze({ issuer: '', ...r, origins: Object.freeze([...r.origins]) });
}
export const newState = () => ({ ids: new Map(), devices: new Map(), chains: new Map(), accounts: new Map(), sends: new Map(), nonces: new Set(), chats: new Map(), minted: 0, burned: 0 });

async function checkAttestation(u, purpose, rules, state, at) {
  const a = u.body.attestation;
  must(!state.nonces.has(a.nonce), 'ATTESTATION_USED');
  must(a.expires >= a.issued && a.expires - a.issued <= ATTEST_MAX_MS && at >= a.issued - CLOCK_SKEW_MS && at <= a.expires, 'ATTESTATION_EXPIRED');
  const claim = { purpose, subject: await subjectOf(u), device: u.device, nonce: a.nonce, issued: a.issued, expires: a.expires, net: rules.net, log: rules.log };
  must(await verifySig(DOMAIN.attest, claim, a.sig, rules.attester), 'NO_ATTESTATION');
}

/** @param at 증인이 접수한 시각(ms). 장부 잎에 함께 기록된다. */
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
      must(![...state.sends.values()].some(s => s.to === who && !s.received), 'UNRECEIVED_FUNDS');
      ops.push(() => { ident.closed = true; });
      break;
    }
    case 'chat.checkpoint': {
      const k = who + '|' + b.stream;
      must(b.count > (state.chats.get(k) || 0), 'CHAT_NOT_FORWARD');
      ops.push(() => state.chats.set(k, b.count));
      break;
    }
    case 'gdc.mint': case 'gdc.burn': case 'gdc.send': case 'gdc.receive': {
      const acct = state.accounts.get(who) || { seq: 0, balance: 0 };
      must(b.acct_seq === acct.seq, 'ACCOUNT_SEQ_USED');                                                                    // 계정 순번 하나에 사건 하나
      let delta = 0;
      if (u.type === 'gdc.mint' || u.type === 'gdc.burn') must(who === rules.issuer, 'NOT_ISSUER');
      if (u.type === 'gdc.mint') { delta = b.amount; must(Number.isSafeInteger(state.minted + b.amount), 'OVERFLOW'); ops.push(() => { state.minted += b.amount; }); }
      if (u.type === 'gdc.burn') { delta = -b.amount; ops.push(() => { state.burned += b.amount; }); }
      if (u.type === 'gdc.send') {
        must(!frozen, 'RECOVERY_PENDING'); must(b.to !== who, 'SELF_SEND');
        const to = state.ids.get(b.to); must(to && !to.closed, 'UNKNOWN_RECIPIENT');
        delta = -b.amount; ops.push(() => state.sends.set(id, { from: who, to: b.to, amount: b.amount, received: false }));
      }
      if (u.type === 'gdc.receive') {
        const s = state.sends.get(b.send_id);
        must(s && s.to === who, 'NO_SUCH_SEND'); must(!s.received, 'ALREADY_RECEIVED');
        delta = s.amount; ops.push(() => { s.received = true; });
      }
      must(acct.balance + delta >= 0, 'INSUFFICIENT'); must(Number.isSafeInteger(acct.balance + delta), 'OVERFLOW');
      ops.push(() => state.accounts.set(who, { seq: acct.seq + 1, balance: acct.balance + delta }));
      break;
    }
    default: break;                                                 // genesis, act, read.sensitive
  }
  ops.push(() => state.chains.set(chainKey, { seq: u.seq, id }));
  return { id, who, commit: () => { for (const f of ops) f(); } };
}
export { canon, goodPublicKey };
