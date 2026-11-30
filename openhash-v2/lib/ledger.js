// L1 증인 장부, 영수증, 계층 간 상호 검증(ILMV)
import { must, Reject, canon, utf8, hex, unhex, sign, verifySig, sha256 } from './base.js';
import { DOMAIN, decode } from './event.js';
import { check, newState, CLOCK_SKEW_MS } from './rules.js';
import { leafHash, treeHash, inclusionProof, consistencyProof, verifyInclusion, verifyConsistency, Frontier } from './merkle.js';

export const leafData = (at, e) => canon({ at, e });
/** 가치 불변 요약 (BIVM·BMI): 발행 − 소각 = 보유 합계 + 미수취. bmi = (신원, 잔액) 의 Merkle 뿌리 */
/** @param bmiOf 서버가 같은 값을 더 빨리 계산할 때 넘기는 함수 (await 전에 동기로 부른다). 없으면 기준 계산. */
export async function valueSummary(state, bmiOf) {
  const { minted, burned } = state;                                  // 첫 await 전에 필요한 값을 모두 읽는다
  let held = 0, inflight = 0;
  for (const a of state.accounts.values()) held += a.balance;
  for (const s of state.sends.values()) if (!s.received) inflight += s.amount;
  if (bmiOf) return { minted, burned, held, inflight, bmi: bmiOf(state.accounts) };
  const rows = [...state.accounts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const leaves = []; for (const [who, a] of rows) leaves.push(await leafHash(canon({ who, balance: a.balance })));
  return { minted, burned, held, inflight, bmi: hex(await treeHash(leaves)) };
}
export const conserved = v => [v.minted, v.burned, v.held, v.inflight].every(n => Number.isSafeInteger(n) && n >= 0) && v.minted - v.burned === v.held + v.inflight;

const sthBody = s => ({ net: s.net, log: s.log, size: s.size, root: s.root, time: s.time, value: s.value });
export async function checkSth(s, logPub) { return !!s && Number.isSafeInteger(s.size) && s.size >= 0 && await verifySig(DOMAIN.sth, sthBody(s), s.sig, logPub); }

export class WitnessLog {
  /** @param key 장부 서명 열쇠  @param rules makeRules() 결과  @param clock 증인 시계(ms) */
  constructor(key, rules, clock = () => Date.now()) { this.key = key; this.rules = rules; this.clock = clock; this.state = newState(); this.leaves = []; this.entries = []; this.frontier = new Frontier(); this.last = 0; this.signedAt = 0; this.queue = Promise.resolve();
    // 조회가 읽는 「완성된 상태」. 접수가 모두 끝난 뒤 한 번에 바꾼다. (빈 장부의 값은 처음 쓸 때 계산)
    this.snap = null; this.roots = []; }
  async _ready() {
    if (this.snap) return;
    const root = hex(await new Frontier().root()), value = await valueSummary(newState());
    if (!this.snap) { this.snap = { size: 0, root, value }; this.roots[0] = root; }
  }
  /** 접수는 한 번에 하나씩 (동시 지출 방지) */
  submit(wire) { const run = this.queue.then(() => this._submit(wire)); this.queue = run.catch(() => {}); return run; }
  async _submit(wire) {
    await this._ready();
    const e = decode(wire), at = Math.max(this.clock(), this.last, this.signedAt);
    if (e.u.seen) must(this.roots[e.u.seen.size] === e.u.seen.root, 'SEEN_MISMATCH');
    const res = await check(this.rules, this.state, e, at);
    const data = leafData(at, e), leaf = await leafHash(data);
    const frontier = this.frontier.clone(); await frontier.push(leaf);
    const root = hex(await frontier.root());
    res.commit();
    const value = await valueSummary(this.state);                      // 접수는 줄 세워져 있어 이 동안 상태는 바뀌지 않는다
    this.last = at; this.leaves.push(leaf); this.entries.push(data); this.frontier = frontier;
    const index = this.leaves.length - 1;
    this.roots[index + 1] = root; this.snap = { size: index + 1, root, value };
    return { id: res.id, who: res.who, at, index, proof: (await inclusionProof(index, this.leaves.slice(0, index + 1))).map(hex), sth: await this.sth() };
  }
  async sth() {
    await this._ready();
    this.signedAt = Math.max(this.clock(), this.last, this.signedAt);
    const body = { net: this.rules.net, log: this.rules.log, size: this.snap.size, root: this.snap.root, time: this.signedAt, value: this.snap.value };
    return { ...body, sig: await sign(DOMAIN.sth, body, this.key) };
  }
  async consistency(fromSize, toSize = this.leaves.length) { return (await consistencyProof(fromSize, this.leaves.slice(0, toSize))).map(hex); }
}

/** 기기: 영수증이 내 사건을 담고 있고, 장부 열쇠가 서명했는지 */
export async function checkReceipt(wire, rc, logPub) {
  if (!(await checkSth(rc.sth, logPub))) return false;
  const e = decode(wire);
  if (e.u.log !== rc.sth.log || e.u.net !== rc.sth.net) return false;
  return verifyInclusion(await leafHash(leafData(rc.at, e)), rc.index, rc.sth.size, rc.proof.map(unhex), unhex(rc.sth.root));
}
/** 두 요약값이 「덧붙이기만 한」 관계인지 */
export async function checkGrowth(older, newer, proof, logPub) {
  if (!(await checkSth(older, logPub)) || !(await checkSth(newer, logPub))) return false;
  if (older.log !== newer.log || older.net !== newer.net || newer.time < older.time) return false;
  if (newer.value.minted < older.value.minted || newer.value.burned < older.value.burned) return false;
  return verifyConsistency(older.size, unhex(older.root), newer.size, unhex(newer.root), proof.map(unhex));
}
/** 운영자의 서명 둘이 모순 = 누구나 확인할 수 있는 증거 (같은 크기, 다른 뿌리) */
export async function isSplitViewEvidence(a, b, logPub) { return await checkSth(a, logPub) && await checkSth(b, logPub) && a.net === b.net && a.log === b.log && a.size === b.size && a.root !== b.root; }

/** 상위 계층: 하위 장부의 새 요약값을 검증하고 연서한다. 실패하면 증거를 남기고 그 하위 장부를 중단 표시한다. */
export class ParentWitness {
  constructor(id, key, childPub, clock = () => Date.now()) { this.id = id; this.key = key; this.childPub = childPub; this.clock = clock; this.accepted = null; this.halted = null; this.queue = Promise.resolve(); }
  accept(sth, proof) { const run = this.queue.then(() => this._accept(sth, proof)); this.queue = run.catch(() => {}); return run; }
  async _accept(sth, proof) {
    must(!this.halted, 'CHILD_HALTED');
    must(await checkSth(sth, this.childPub), 'ILMV_SIGNATURE');                                        // ① 서명 (원 문서의 BLS 대신 Ed25519)
    must(Math.abs(this.clock() - sth.time) <= CLOCK_SKEW_MS, 'ILMV_STALE');                             // ③ 시각 ±5분
    const halt = code => { this.halted = { code, accepted: this.accepted, offered: sth, proof }; throw new Reject(code); };
    if (!conserved(sth.value)) halt('ILMV_VALUE');                                                      // ④ 잔액 불변
    const prev = this.accepted;
    if (prev) {
      if (sth.net !== prev.net || sth.log !== prev.log) throw new Reject('ILMV_WRONG_CHILD');
      if (sth.size < prev.size || sth.time < prev.time) halt('ILMV_SEQUENCE');                           // ⑤ 순서
      if (sth.value.minted < prev.value.minted || sth.value.burned < prev.value.burned) halt('ILMV_VALUE');
      if (!(await checkGrowth(prev, sth, proof, this.childPub))) halt('ILMV_CONSISTENCY');              // ②⑥ Merkle 일관성·사슬 연결
    }
    this.accepted = sth;
    const co = { parent: this.id, child: sth.log, size: sth.size, root: sth.root, time: this.clock() };
    return { ...co, sig: await sign(DOMAIN.cosign, co, this.key) };
  }
}
export const checkCosign = (c, parentPub) => verifySig(DOMAIN.cosign, { parent: c.parent, child: c.child, size: c.size, root: c.root, time: c.time }, c.sig, parentPub);
export { utf8, sha256 };
