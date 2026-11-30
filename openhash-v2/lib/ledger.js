// L1 장부, 확인서·영수증 검산, 계층 간 상호 검증(ILMV)
// 장부는 나무 둘이다: 거래 나무(확인서 본문)와 신원·열쇠 등록부 나무. 서명한 요약값 하나가 두 뿌리를 함께 담는다.
import { must, Reject, canon, utf8, hex, unhex, sign, verifySig, sha256 } from './base.js';
import { DOMAIN, decode } from './event.js';
import { decodeTx, checkTxShape, txId, TX_MAX_LIFE_MS } from './tx.js';
import { check, checkTx, newState, CLOCK_SKEW_MS } from './rules.js';
import { leafHash, treeHash, inclusionProof, consistencyProof, verifyInclusion, verifyConsistency, Frontier } from './merkle.js';

export const leafData = (at, e) => canon({ at, e });                 // 등록부 잎
export const txLeafHex = async core => hex(await leafHash(canon(core)));   // 거래 잎 = H(0x00 ‖ canon(core))

/** 가치 불변 요약 (BIVM·BMI): 발행 − 소각 = 보유 합계. bmi = (신원, 잔액) 의 Merkle 뿌리 */
/** @param bmiOf 서버가 같은 값을 더 빨리 계산할 때 넘기는 함수 (await 전에 동기로 부른다). 없으면 기준 계산. */
export async function valueSummary(state, bmiOf) {
  const { minted, burned } = state;                                  // 첫 await 전에 필요한 값을 모두 읽는다
  let held = 0;
  for (const a of state.accounts.values()) held += a.balance;
  if (bmiOf) return { minted, burned, held, bmi: bmiOf(state.accounts) };
  const rows = [...state.accounts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const leaves = []; for (const [who, a] of rows) leaves.push(await leafHash(canon({ who, balance: a.balance })));
  return { minted, burned, held, bmi: hex(await treeHash(leaves)) };
}
export const conserved = v => [v.minted, v.burned, v.held].every(n => Number.isSafeInteger(n) && n >= 0) && v.minted - v.burned === v.held;

export const sthBody = s => ({ net: s.net, log: s.log, size: s.size, root: s.root, reg_size: s.reg_size, reg_root: s.reg_root, time: s.time, value: s.value });
const count = n => Number.isSafeInteger(n) && n >= 0;
export async function checkSth(s, logPub) { return !!s && count(s.size) && count(s.reg_size) && await verifySig(DOMAIN.sth, sthBody(s), s.sig, logPub); }

/** 서명이 없는 메모리 안의 L1 장부 (시험·검산용 기준 구현). 지속 저장은 server/durable.js */
export class MemoryLedger {
  /** @param key 장부 서명 열쇠  @param rules makeRules() 결과  @param clock 서버 시계(ms) */
  constructor(key, rules, clock = () => Date.now()) {
    this.key = key; this.rules = rules; this.clock = clock; this.state = newState();
    this.leaves = []; this.regLeaves = []; this.journal = []; this.frontier = new Frontier(); this.regFrontier = new Frontier();
    this.last = 0; this.signedAt = 0; this.queue = Promise.resolve();
    // 조회가 읽는 「완성된 상태」. 접수가 모두 끝난 뒤 한 번에 바꾼다. (빈 장부의 값은 처음 쓸 때 계산)
    this.snap = null; this.roots = [];
  }
  async _ready() {
    if (this.snap) return;
    const root = hex(await new Frontier().root()), value = await valueSummary(newState());
    if (!this.snap) { this.snap = { size: 0, root, reg_size: 0, reg_root: root, value }; this.roots[0] = root; }
  }
  _line(run) { const next = this.queue.then(run); this.queue = next.catch(() => {}); return next; }
  /** 접수는 한 번에 하나씩 (동시 지출 방지). submit = 등록부 사건, submitTx = 두 당사자의 거래 */
  submit(wire) { return this._line(() => this._submit(wire)); }
  submitTx(wire) { return this._line(() => this._submitTx(wire)); }
  _at() { return Math.max(this.clock(), this.last, this.signedAt); }

  async _submit(wire) {
    await this._ready();
    const e = decode(wire), at = this._at();
    if (e.u.seen) must(this.roots[e.u.seen.size] === e.u.seen.root, 'SEEN_MISMATCH');
    const res = await check(this.rules, this.state, e, at);
    const data = leafData(at, e), leaf = await leafHash(data);
    const frontier = this.regFrontier.clone(); await frontier.push(leaf);
    const reg_root = hex(await frontier.root());
    res.commit();
    this.last = at; this.regLeaves.push(leaf); this.journal.push(data); this.regFrontier = frontier;
    const index = this.regLeaves.length - 1;
    this.snap = { ...this.snap, reg_size: index + 1, reg_root };
    return { id: res.id, who: res.who, at, index, proof: (await inclusionProof(index, this.regLeaves.slice(0, index + 1))).map(hex), sth: await this.sth() };
  }
  async _submitTx(wire) {
    await this._ready();
    const tx = decodeTx(wire), res = await checkTx(this.rules, this.state, tx, this._at());
    const frontier = this.frontier.clone(); await frontier.push(res.leaf);
    const root = hex(await frontier.root());
    res.commit();
    const value = await valueSummary(this.state);                      // 접수는 줄 세워져 있어 이 동안 상태는 바뀌지 않는다
    this.last = res.core.at; this.leaves.push(res.leaf); this.journal.push(res.data); this.frontier = frontier;
    const index = this.leaves.length - 1;
    this.roots[index + 1] = root; this.snap = { ...this.snap, size: index + 1, root, value };
    return { txid: res.id, core: res.core, index, proof: (await inclusionProof(index, this.leaves.slice(0, index + 1))).map(hex), sth: await this.sth() };
  }
  async sth() {
    await this._ready();
    const snap = this.snap;
    this.signedAt = this._at();
    const body = sthBody({ net: this.rules.net, log: this.rules.log, ...snap, time: this.signedAt });
    return { ...body, sig: await sign(DOMAIN.sth, body, this.key) };
  }
  /** @param tree 'tx' 또는 'reg' */
  async consistency(from, to, tree = 'tx') { const L = tree === 'reg' ? this.regLeaves : this.leaves; return (await consistencyProof(from, L.slice(0, to ?? L.length))).map(hex); }
}

/** 기기: 등록부 영수증이 내 사건을 담고 있고, 장부 열쇠가 서명했는지 */
export async function checkReceipt(wire, rc, logPub) {
  if (!(await checkSth(rc.sth, logPub))) return false;
  const e = decode(wire);
  if (e.u.log !== rc.sth.log || e.u.net !== rc.sth.net) return false;
  return verifyInclusion(await leafHash(leafData(rc.at, e)), rc.index, rc.sth.reg_size, rc.proof.map(unhex), unhex(rc.sth.reg_root));
}

const CORE_KEYS = canon(['at', 'reg_size', 'server', 'tier', 'tx']);
/** 기기: 확인서 {txid, core, index, proof, sth} 검산 — 서버 서명, 장부 포함, 두 당사자의 서명 */
export async function checkTxReceipt(rc, logPub) {
  try {
    if (!(await checkSth(rc.sth, logPub))) return false;
    const c = rc.core;
    if (canon(Object.keys(c).sort()) !== CORE_KEYS) return false;
    checkTxShape(c.tx);
    const b = c.tx.b;
    if (c.tier !== 'L1' || c.server !== rc.sth.log || b.net !== rc.sth.net || b.A.home !== c.server || b.B.home !== c.server || b.A.who === b.B.who) return false;
    if (!count(c.at) || !count(c.reg_size) || c.reg_size > rc.sth.reg_size || c.at > rc.sth.time) return false;
    if (c.at > b.expires || c.at < b.created - CLOCK_SKEW_MS || b.expires - b.created > TX_MAX_LIFE_MS) return false;
    if (rc.txid !== await txId(b)) return false;
    if (!(await verifySig(DOMAIN.tx, b, c.tx.sa, b.A.device)) || !(await verifySig(DOMAIN.tx, b, c.tx.sb, b.B.device))) return false;
    return await verifyInclusion(await leafHash(canon(c)), rc.index, rc.sth.size, rc.proof.map(unhex), unhex(rc.sth.root));
  } catch { return false; }
}

/** 두 요약값이 「덧붙이기만 한」 관계인지. proof = {tx:[…], reg:[…]} */
export async function checkGrowth(older, newer, proof, logPub) {
  if (!(await checkSth(older, logPub)) || !(await checkSth(newer, logPub))) return false;
  if (older.log !== newer.log || older.net !== newer.net || newer.time < older.time) return false;
  if (newer.value.minted < older.value.minted || newer.value.burned < older.value.burned) return false;
  return await verifyConsistency(older.size, unhex(older.root), newer.size, unhex(newer.root), proof.tx.map(unhex)) &&
    verifyConsistency(older.reg_size, unhex(older.reg_root), newer.reg_size, unhex(newer.reg_root), proof.reg.map(unhex));
}
/** 두 요약값이 한 줄의 역사에서 함께 나올 수 없는가 */
export function contradicts(a, b) {
  return (a.size === b.size && (a.root !== b.root || canon(a.value) !== canon(b.value))) ||
    (a.reg_size === b.reg_size && a.reg_root !== b.reg_root) ||
    (a.size - b.size) * (a.reg_size - b.reg_size) < 0;               // 한쪽은 거래가, 다른 쪽은 등록부가 더 길다
}
/** 운영자의 서명 둘이 모순 = 누구나 확인할 수 있는 증거 */
export async function isSplitViewEvidence(a, b, logPub) { return await checkSth(a, logPub) && await checkSth(b, logPub) && a.net === b.net && a.log === b.log && contradicts(a, b); }

const cosignBody = c => ({ parent: c.parent, child: c.child, size: c.size, root: c.root, reg_size: c.reg_size, reg_root: c.reg_root, time: c.time });
/** 상위 계층: 하위 장부의 새 요약값을 검증하고 연서한다. 실패하면 증거를 남기고 그 하위 장부를 중단 표시한다.
 *  확정한 규약의 「주기적 상위 전송」(새 잎 해시 전송, 상위 나무에 하위 뿌리 기록)은 4단계에서 구현한다. */
export class ParentVerifier {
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
      if (sth.size < prev.size || sth.reg_size < prev.reg_size || sth.time < prev.time) halt('ILMV_SEQUENCE');   // ⑤ 순서
      if (sth.value.minted < prev.value.minted || sth.value.burned < prev.value.burned) halt('ILMV_VALUE');
      if (!(await checkGrowth(prev, sth, proof, this.childPub))) halt('ILMV_CONSISTENCY');              // ②⑥ Merkle 일관성·사슬 연결
    }
    this.accepted = sth;
    const co = cosignBody({ ...sth, parent: this.id, child: sth.log, time: this.clock() });
    return { ...co, sig: await sign(DOMAIN.cosign, co, this.key) };
  }
}
export const checkCosign = (c, parentPub) => verifySig(DOMAIN.cosign, cosignBody(c), c.sig, parentPub);
export { utf8, sha256 };
