// 잔액 Merkle 뿌리(BMI)를 서버에서 빠르게 계산한다. 값은 lib/ledger.js 의 기준 계산과 같아야 한다 (시험으로 대조).
// 바뀐 계정의 경로만 다시 해시한다. 계정 객체는 값이 바뀔 때 새로 만들어지므로(rules.js) 객체가 같으면 그대로다.
import { createHash } from 'node:crypto';
import { canon, hex } from '../lib/base.js';

const H = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const LEAF = Buffer.from([0]), NODE = Buffer.from([1]);

export class BalanceTree {
  constructor() { this.keys = []; this.seen = new Map(); this.levels = [[]]; this.cached = null; }
  _leaf(who, a) { return H(LEAF, canon({ who, balance: a.balance })); }
  _position(who) { let lo = 0, hi = this.keys.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.keys[m] < who) lo = m + 1; else hi = m; } return lo; }
  root(accounts) {
    const changed = [], added = [];
    for (const [who, a] of accounts) { const old = this.seen.get(who); if (old === a) continue; (old ? changed : added).push([who, a]); this.seen.set(who, a); }
    if (!changed.length && !added.length && this.cached) return this.cached;
    let from = Infinity;                                   // 이 위치부터 뒤는 자리가 밀렸으므로 모두 다시 계산한다
    added.sort(([a], [b]) => (a < b ? -1 : 1));
    for (const [who, a] of added) { const i = this._position(who); this.keys.splice(i, 0, who); this.levels[0].splice(i, 0, this._leaf(who, a)); from = Math.min(from, i); }
    // (Infinity >> k 는 0 이 되므로, 추가가 없으면 「끝」을 길이로 둔다)
    from = Math.min(from, this.levels[0].length);
    const dirty = new Set();
    for (const [who, a] of changed) { const i = this._position(who); this.levels[0][i] = this._leaf(who, a); dirty.add(i); }
    // levels[k][j] = 완성된(2^k 개짜리) 부분나무의 해시
    let paths = dirty;
    for (let k = 1; (this.levels[0].length >> k) > 0; k++) {
      const below = this.levels[k - 1], level = (this.levels[k] ||= []), width = this.levels[0].length >> k, next = new Set();
      const set = j => { level[j] = H(NODE, below[2 * j], below[2 * j + 1]); };
      for (const i of paths) { const j = i >> 1; next.add(j); if (j < width && !(j >= (from >> k))) set(j); }
      for (let j = Math.min(from >> k, width); j < width; j++) set(j);
      paths = next;
    }
    // 완성된 부분나무들을 오른쪽부터 합치면 RFC 6962 뿌리가 된다
    const n = this.levels[0].length;
    let acc = null, end = n;
    for (let k = 0; (n >> k) > 0; k++) if ((n >> k) & 1) { const j = (end >> k) - 1, peak = this.levels[k][j]; acc = acc ? H(NODE, peak, acc) : peak; end -= 1 << k; }
    return (this.cached = hex(acc || H()));
  }
}
