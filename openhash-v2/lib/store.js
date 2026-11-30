// 서버용 Merkle 저장 구조: 완성된 부분나무의 해시를 보관해 증명을 O(log n) 에 만든다.
// 결과는 lib/merkle.js 의 기준 구현과 같아야 한다 (시험으로 대조).
import { sha256 } from './base.js';
import { nodeHash } from './merkle.js';

const split = n => { let k = 1; while (k * 2 < n) k *= 2; return k; };
export class MerkleStore {
  constructor() { this.levels = [[]]; }
  get size() { return this.levels[0].length; }
  leaf(i) { return this.levels[0][i]; }
  async append(leafHashBytes) {
    this.levels[0].push(leafHashBytes);
    for (let k = 0, i = this.levels[0].length - 1; i % 2 === 1; k++, i = (i - 1) / 2) {
      (this.levels[k + 1] ||= []).push(await nodeHash(this.levels[k][i - 1], this.levels[k][i]));
    }
  }
  async _range(start, n) {
    const level = Math.log2(n);
    if (Number.isInteger(level) && start % n === 0) return this.levels[level][start / n];
    const k = split(n);
    return nodeHash(await this._range(start, k), await this._range(start + k, n - k));
  }
  _bounds(n) { if (!Number.isSafeInteger(n) || n < 0 || n > this.size) throw new RangeError('size'); }
  async root(size = this.size) { this._bounds(size); return size === 0 ? sha256() : this._range(0, size); }
  async inclusionProof(index, size) {
    this._bounds(size); if (!Number.isSafeInteger(index) || index < 0 || index >= size) throw new RangeError('index');
    const walk = async (m, start, n) => {
      if (n <= 1) return [];
      const k = split(n);
      return m < k ? [...await walk(m, start, k), await this._range(start + k, n - k)]
        : [...await walk(m - k, start + k, n - k), await this._range(start, k)];
    };
    return walk(index, 0, size);
  }
  async consistencyProof(from, to) {
    this._bounds(to); if (!Number.isSafeInteger(from) || from < 0 || from > to) throw new RangeError('from');
    if (from === 0 || from === to) return [];
    const walk = async (m, start, n, whole) => {
      if (m === n) return whole ? [] : [await this._range(start, n)];
      const k = split(n);
      return m <= k ? [...await walk(m, start, k, whole), await this._range(start + k, n - k)]
        : [...await walk(m - k, start + k, n - k, false), await this._range(start, k)];
    };
    return walk(from, 0, to, true);
  }
}
