// PLSM — 표1(LCAT, 중요도)은 OpenHash 원 규칙 그대로. 확정한 규약에서 PLSM 은 거래의 확인서에
// 서명할 계층(두 당사자의 최하위 공통 계층 이상)을 고른다. 서버에는 아직 연결하지 않았다 (4단계).
// 아래의 추첨값 계산 r = SHA-256(SHA-256(H_doc ‖ ts)) mod 1000 은 원 공식이며, 시각을 바꿔 가며
// 원하는 계층이 나올 때까지 다시 계산할 수 있으므로 4단계에서 VRF(RFC 9381) 추첨으로 바꾼다.
import { must, sha256, unhex, hex } from './base.js';
/** 표1 누적 상한 (mod 1000). [저중요도, 고중요도] */
export const TABLE = Object.freeze({
  L1: [[500, 800, 920, 980, 1000], [150, 350, 650, 900, 1000]],
  L2: [[0, 550, 820, 950, 1000], [0, 200, 550, 850, 1000]],
  L3: [[0, 0, 600, 900, 1000], [0, 0, 250, 700, 1000]],
  L4: [[0, 0, 0, 700, 1000], [0, 0, 0, 400, 1000]],
  L5: [[0, 0, 0, 0, 1000], [0, 0, 0, 0, 1000]],
});
/** 지역 경로 "국가.광역.시군구.읍면동" 두 개의 최하위 공통 계층 */
export function lcat(a, b) {
  const x = a.split('.'), y = b.split('.'); must(x.length === 4 && y.length === 4, 'BAD_HOME');
  let n = 0; while (n < 4 && x[n] === y[n]) n++;
  return ['L5', 'L4', 'L3', 'L2', 'L1'][n];
}
// 중요도: score = 0.5·min(v/100000,1)·100 + 0.3·f_type + 0.2·f_contract. 부동소수점 대신 ×10000 정수.
const F_TYPE = { stable: 3000, physical: 2400, point: 900 };
const F_CONTRACT = { escrow: 2000, conditional: 1600, instant: 1000 };
export function scoreE4(amount, type = 'stable', contract = 'instant') {
  must(Number.isSafeInteger(amount) && amount >= 0 && Object.hasOwn(F_TYPE, type) && Object.hasOwn(F_CONTRACT, contract), 'BAD_SCORE_INPUT');
  return Math.min(amount, 100000) * 5 + F_TYPE[type] + F_CONTRACT[contract];
}
export const LOW_MAX_E4 = 250000;                                   // score < 25 → 저중요도
export function ts8(ms) { must(Number.isSafeInteger(ms) && ms >= 0, 'BAD_TS'); const o = new Uint8Array(8); new DataView(o.buffer).setBigUint64(0, BigInt(ms)); return o; }
export async function bucket(docHashHex, ts) { const d = unhex(docHashHex); must(d.length === 32, 'BAD_DOC_HASH'); const h1 = await sha256(d, ts8(ts)); return Number(BigInt('0x' + hex(await sha256(h1))) % 1000n); }
export function tierFor(r, lc, score) { must(Object.hasOwn(TABLE, lc), 'BAD_LCAT'); const row = TABLE[lc][score < LOW_MAX_E4 ? 0 : 1]; return 'L' + (row.findIndex(u => r < u) + 1); }
export const selectTier = async (docHashHex, ts, lc, score) => tierFor(await bucket(docHashHex, ts), lc, score);
