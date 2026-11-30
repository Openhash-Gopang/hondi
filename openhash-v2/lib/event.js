// 신원·열쇠 등록부의 사건 형식 (서명 전 u, 서명 sig, 필요하면 사용자 확인 uv).
// 두 당사자의 거래는 lib/tx.js. 혼자 하는 기록은 OpenHash 에 올리지 않는다.
import { must, canon, parseWire, hashObj, sign, goodPublicKey } from './base.js';
export const DOMAIN = Object.freeze({ event: 'navi/v2/event', subject: 'navi/v2/subject', attest: 'navi/v2/attest', recover: 'navi/v2/recover', device: 'navi/v2/device-pop', sth: 'navi/v2/sth', cosign: 'navi/v2/cosign', tx: 'navi/v2/tx', userchain: 'navi/v2/userchain', fetch: 'navi/v2/fetch' });
export const eventId = u => hashObj(DOMAIN.event, u);
/** 본인확인·복구 서명이 묶이는 대상: 증명 칸을 뺀 사건 본문 */
export function subjectOf(u) { const body = { ...u.body }; delete body.attestation; delete body.rsig; return hashObj(DOMAIN.subject, { ...u, body }); }

const isHex = n => v => typeof v === 'string' && v.length === n && /^[0-9a-f]+$/.test(v);
export const H64 = isHex(64);
const H32 = isHex(32);
export const nat = v => Number.isSafeInteger(v) && v >= 0;
export const text = max => v => typeof v === 'string' && v.length >= 1 && v.length <= max && /^[A-Za-z0-9._:/-]+$/.test(v);
export const b64 = max => v => typeof v === 'string' && v.length >= 1 && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v);
export const key = v => goodPublicKey(v);
export const shape = spec => v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  Object.keys(v).every(k => Object.hasOwn(spec, k)) && Object.entries(spec).every(([k, f]) => Object.hasOwn(v, k) ? f(v[k]) : !!f.optional);
export const opt = f => { const g = v => f(v); g.optional = true; return g; };
const attestation = shape({ nonce: H32, issued: nat, expires: nat, sig: b64(90) });
export const UV_SHAPE = shape({ ad: b64(600), cdj: b64(1500), sig: b64(120) });

export const BODY = Object.freeze({
  'genesis':          shape({ kind: v => v === 'person' || v === 'service', home: text(80), recovery: opt(key), passkey: opt(b64(200)), attestation }),
  'device.add':       shape({ device: key, pop: b64(90), passkey: opt(b64(200)) }),
  'device.revoke':    shape({ device: key }),
  'recovery.request': shape({ next_recovery: key, passkey: opt(b64(200)), rsig: b64(90), attestation }),
  'recovery.veto':    shape({ request: H64 }),
  'recovery.finalize':shape({ request: H64 }),
  'identity.close':   shape({}),
});
const U = ['v', 'net', 'log', 'type', 'who', 'device', 'seq', 'prev', 'time', 'seen', 'body'];
const seen = v => v === null || shape({ size: nat, root: H64 })(v);
export function checkShape(e) {
  must(e && typeof e === 'object' && Object.keys(e).every(k => k === 'u' || k === 'sig' || k === 'uv'), 'SCHEMA', 'envelope');
  const u = e.u;
  must(u && typeof u === 'object' && canon(Object.keys(u).sort()) === canon([...U].sort()), 'SCHEMA', 'fields');
  must(u.v === 2, 'SCHEMA', 'v'); must(typeof u.type === 'string' && Object.hasOwn(BODY, u.type), 'SCHEMA', 'type');
  must(text(32)(u.net) && text(80)(u.log), 'SCHEMA', 'net');
  must(u.type === 'genesis' ? u.who === '' : H64(u.who), 'SCHEMA', 'who');
  must(key(u.device), 'SCHEMA', 'device'); must(nat(u.seq), 'SCHEMA', 'seq');
  must(u.prev === '' || H64(u.prev), 'SCHEMA', 'prev'); must(nat(u.time), 'SCHEMA', 'time');
  must(seen(u.seen), 'SCHEMA', 'seen'); must(BODY[u.type](u.body), 'SCHEMA', 'body');
  must(b64(90)(e.sig), 'SCHEMA', 'sig');
  if (e.uv !== undefined) must(UV_SHAPE(e.uv), 'SCHEMA', 'uv');
}
export const makeEvent = async (u, deviceKey) => ({ u, sig: await sign(DOMAIN.event, u, deviceKey) });
export const decode = wire => { const e = parseWire(wire); checkShape(e); return e; };
/** 확인서 다시 받기 요청: {q:{net, log, who, device, from_seq, time}, sig} */
const fetchShape = shape({ q: shape({ net: text(32), log: text(80), who: H64, device: key, from_seq: nat, time: nat }), sig: b64(90) });
export const decodeFetch = wire => { const f = parseWire(wire, 2048); must(fetchShape(f), 'SCHEMA', 'fetch'); return f; };
