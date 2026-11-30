// 거래: 두 당사자(A 보내는 쪽, B 받는 쪽)가 같은 본문에 각자 서명한다.
// 거래 번호 = H("navi/v2/tx" ‖ 0x00 ‖ 본문). 본문에는 두 당사자 각자의 장부 순번(seq)과 직전 머리값(prev)이 들어간다.
import { must, parseWire, hashObj, sign } from './base.js';
import { DOMAIN, shape, opt, H64, nat, text, b64, key, UV_SHAPE } from './event.js';

export const TX_MAX_LIFE_MS = 24 * 3600 * 1000;                     // 구현 기본값
export const KINDS = Object.freeze(['gdc.transfer', 'gdc.mint', 'gdc.burn', 'agreement']);

const side = shape({ who: H64, home: text(80), device: key, seq: nat, prev: v => v === '' || H64(v) });
const bodyShape = shape({ v: v => v === 2, net: text(32), kind: v => KINDS.includes(v), amount: nat, commit: H64, A: side, B: side, created: nat, expires: nat, tax: H64 });
const txShape = shape({ b: bodyShape, sa: b64(90), sb: b64(90), uva: opt(UV_SHAPE) });

export function checkTxShape(tx) {
  must(txShape(tx), 'SCHEMA', 'tx');
  must(tx.b.kind === 'agreement' ? tx.b.amount === 0 : tx.b.amount > 0, 'SCHEMA', 'amount');
}
export const decodeTx = wire => { const tx = parseWire(wire); checkTxShape(tx); return tx; };
export const txId = body => hashObj(DOMAIN.tx, body);
export const signTx = (body, deviceKey) => sign(DOMAIN.tx, body, deviceKey);

/** 거래가 잔액과 발행·소각 합계에 주는 변화. 서버·검사기·기기가 같은 함수를 쓴다. */
export function effect({ kind, amount }) {
  return {
    A: kind === 'gdc.transfer' || kind === 'gdc.burn' ? -amount : 0,
    B: kind === 'gdc.transfer' || kind === 'gdc.mint' ? amount : 0,
    minted: kind === 'gdc.mint' ? amount : 0,
    burned: kind === 'gdc.burn' ? amount : 0,
  };
}
/** 이용자 장부의 머리값: head_n = H("navi/v2/userchain" ‖ 0x00 ‖ {who, n, prev, txid, leaf}) */
export const userHead = (who, n, prev, txid, leaf) => hashObj(DOMAIN.userchain, { who, n, prev, txid, leaf });
