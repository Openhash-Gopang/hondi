// Merkle 장부 (RFC 6962 / RFC 9162 해시와 증명)
import { sha256, concat, utf8 } from './base.js';
const ZERO = new Uint8Array([0]), ONE = new Uint8Array([1]);
export const leafHash = data => sha256(ZERO, typeof data === 'string' ? utf8(data) : data);
export const nodeHash = (a, b) => sha256(ONE, a, b);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const split = n => { let k = 1; while (k * 2 < n) k *= 2; return k; };

export async function treeHash(L) {
  if (!L.length) return sha256();
  if (L.length === 1) return L[0];
  const k = split(L.length);
  return nodeHash(await treeHash(L.slice(0, k)), await treeHash(L.slice(k)));
}
export async function inclusionProof(m, L) {
  if (L.length <= 1) return [];
  const k = split(L.length);
  return m < k ? [...await inclusionProof(m, L.slice(0, k)), await treeHash(L.slice(k))]
    : [...await inclusionProof(m - k, L.slice(k)), await treeHash(L.slice(0, k))];
}
async function subProof(m, L, whole) {
  if (m === L.length) return whole ? [] : [await treeHash(L)];
  const k = split(L.length);
  return m <= k ? [...await subProof(m, L.slice(0, k), whole), await treeHash(L.slice(k))]
    : [...await subProof(m - k, L.slice(k), false), await treeHash(L.slice(0, k))];
}
export const consistencyProof = async (m, L) => (m <= 0 || m >= L.length) ? [] : subProof(m, L, true);

const half = n => Math.floor(n / 2);
export async function verifyInclusion(leaf, index, size, proof, root) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= size) return false;
  let fn = index, sn = size - 1, r = leaf;
  for (const p of proof) {
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) { r = await nodeHash(p, r); while (fn % 2 === 0 && fn !== 0) { fn = half(fn); sn = half(sn); } }
    else r = await nodeHash(r, p);
    fn = half(fn); sn = half(sn);
  }
  return sn === 0 && same(r, root);
}
export async function verifyConsistency(n1, r1, n2, r2, proof) {
  if (!(Number.isSafeInteger(n1) && Number.isSafeInteger(n2)) || n1 < 0 || n1 > n2) return false;
  if (n1 === n2) return proof.length === 0 && same(r1, r2);
  if (n1 === 0) return proof.length === 0 && same(r1, await sha256());
  const p = [...proof];
  if (Number.isInteger(Math.log2(n1))) p.unshift(r1);
  if (!p.length) return false;
  let fn = n1 - 1, sn = n2 - 1;
  while (fn % 2 === 1) { fn = half(fn); sn = half(sn); }
  let a = p[0], b = p[0];
  for (const c of p.slice(1)) {
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) { a = await nodeHash(c, a); b = await nodeHash(c, b); while (fn % 2 === 0 && fn !== 0) { fn = half(fn); sn = half(sn); } }
    else b = await nodeHash(b, c);
    fn = half(fn); sn = half(sn);
  }
  return sn === 0 && same(a, r1) && same(b, r2);
}
/** 덧붙이면서 뿌리를 O(log n) 로 계산 */
export class Frontier {
  constructor() { this.stack = []; this.size = 0; }
  async push(leaf) {
    let node = { h: leaf, n: 1 };
    while (this.stack.length && this.stack[this.stack.length - 1].n === node.n) { const l = this.stack.pop(); node = { h: await nodeHash(l.h, node.h), n: node.n * 2 }; }
    this.stack.push(node); this.size++;
  }
  async root() {
    if (!this.stack.length) return sha256();
    let h = this.stack[this.stack.length - 1].h;
    for (let i = this.stack.length - 2; i >= 0; i--) h = await nodeHash(this.stack[i].h, h);
    return h;
  }
  clone() { const f = new Frontier(); f.stack = [...this.stack]; f.size = this.size; return f; }
}
export { concat };
