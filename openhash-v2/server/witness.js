// 지속 저장 L1 증인 장부.
// 불변 규칙: 디스크에 남기기 전에는 영수증도 요약값도 밖으로 내보내지 않는다.
//   ① 사건 줄을 journal.log 에 쓰고 fsync → ② 요약값에 서명해 sths.log 에 쓰고 fsync → ③ 공개·응답
// 쓰기가 한 번이라도 실패하면 멈춘다(fail-stop). 다시 켜면 디스크의 내용으로 처음부터 계산한다.
import { join } from 'node:path';
import { readFile, mkdir, readdir, rename } from 'node:fs/promises';
import { Reject, must, canon, parseWire, hex, unhex, sha256, utf8, sign, keyFromSeed } from '../lib/base.js';
import { DOMAIN, decode, eventId } from '../lib/event.js';
import { check, newState, makeRules } from '../lib/rules.js';
import { leafHash } from '../lib/merkle.js';
import { MerkleStore } from '../lib/store.js';
import { leafData, valueSummary, checkSth, conserved } from '../lib/ledger.js';
import { AppendFile, readLines, repairTail, writeDurable, syncDir } from './files.js';
import { acquireLock } from './lock.js';
import { BalanceTree } from './balance.js';

export const FORMAT = 'navi-v2-ledger-1';
const paths = dir => ({ meta: join(dir, 'meta.json'), journal: join(dir, 'journal.log'), sths: join(dir, 'sths.log'), key: join(dir, 'log.key') });
const wireHash = async wire => hex(await sha256(utf8(wire)));

async function signSth(key, body) { return { ...body, sig: await sign(DOMAIN.sth, body, key) }; }

/** 새 장부 만들기. 이미 무엇이든 들어 있는 폴더에는 만들지 않는다. */
export async function initLedger(dir, { net, log, attester, rpId, origins }, { seed, clock = () => Date.now() } = {}) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  must((await readdir(dir)).length === 0, 'DIR_NOT_EMPTY');
  makeRules({ net, log, attester, rpId, origins });
  const raw = seed || globalThis.crypto.getRandomValues(new Uint8Array(32));
  const key = await keyFromSeed(raw), p = paths(dir);
  const meta = { format: FORMAT, net, log, attester, rpId, origins, issuer: '', logPub: key.pub };
  const value = await valueSummary(newState());
  const first = await signSth(key, { net, log, size: 0, root: hex(await new MerkleStore().root()), time: clock(), value });
  await writeDurable(p.key, hex(raw) + '\n');
  await writeDurable(p.journal, '');
  await writeDurable(p.sths, canon(first) + '\n');
  await writeDurable(p.meta, JSON.stringify(meta, null, 2) + '\n');          // 마지막에 만든다
  await syncDir(dir);
  return { logPub: key.pub };
}

/** 발행 신원 지정: 발행이 한 번도 없을 때만. */
export async function setIssuer(dir, issuer) {
  const w = await DurableWitness.open(dir);
  try {
    must(w.state.ids.get(issuer)?.kind === 'service', 'ISSUER_NOT_SERVICE');
    must(w.meta.issuer === '' && w.state.minted === 0, 'ISSUER_ALREADY_SET');
    const p = paths(dir), tmp = p.meta + '.new';
    await writeDurable(tmp, JSON.stringify({ ...w.meta, issuer }, null, 2) + '\n');
    await rename(tmp, p.meta); await syncDir(dir);
  } finally { await w.close(); }
}

export class DurableWitness {
  /**
   * @param anchors 장부 밖(상위 계층·외부 저장소·이용자 영수증)에서 모은 요약값. 디스크 전체가
   *   옛 시점으로 되돌아간 경우는 장부 안의 파일만으로는 알 수 없으므로, 이것과 맞지 않으면 켜지 않는다.
   */
  static async open(dir, { clock = () => Date.now(), anchors = [], keyPath, onFatal = () => {}, openFile = AppendFile.open, maxPending = 1000, maxBatch = 64 } = {}) {
    const unlock = await acquireLock(dir);
    let w;
    try {
      w = new DurableWitness(); Object.assign(w, { dir, clock, onFatal, maxPending, maxBatch, unlock, pending: [], running: null, fatal: null, closed: false });
      await w._load(anchors, keyPath);
      w.journal = await openFile(paths(dir).journal); w.sthFile = await openFile(paths(dir).sths);
      // 강제 종료 직전에 쓰고 fsync 하지 못한 줄도 방금 읽혔을 수 있다. 그 위에 서명하기 전에 디스크에 확정한다.
      await w.journal.append('');
      await w._publish();                                                    // 시작 요약값 (먼저 저장하고 공개)
      return w;
    } catch (e) { await w?.journal?.close().catch(() => {}); await w?.sthFile?.close().catch(() => {}); await unlock(); throw e; }
  }

  async _load(anchors, keyPath) {
    const p = paths(this.dir);
    const meta = JSON.parse(await readFile(p.meta, 'utf8'));
    must(meta.format === FORMAT, 'UNKNOWN_FORMAT');
    this.meta = meta;
    this.rules = makeRules({ net: meta.net, log: meta.log, attester: meta.attester, rpId: meta.rpId, origins: meta.origins, issuer: meta.issuer });
    this.key = await keyFromSeed(unhex((await readFile(keyPath || p.key, 'utf8')).trim()));
    must(this.key.pub === meta.logPub, 'WRONG_LOG_KEY');

    const sthRead = await readLines(p.sths), jRead = await readLines(p.journal);
    const signed = [];
    for (const [i, line] of sthRead.lines.entries()) {
      let s; try { s = parseWire(line); } catch { throw new Reject('STH_FILE_CORRUPT', `줄 ${i + 1}`); }
      must(await checkSth(s, meta.logPub) && s.net === meta.net && s.log === meta.log && conserved(s.value), 'STH_FILE_CORRUPT', `줄 ${i + 1}`);
      const prev = signed[signed.length - 1];
      must(!prev || (s.size >= prev.size && s.time >= prev.time), 'STH_FILE_ORDER', `줄 ${i + 1}`);
      signed.push(s);
    }
    must(signed.length > 0, 'NO_SIGNED_HEAD');                              // 서명 기록이 없으면 되감기를 알 수 없다
    for (const a of anchors) must(await checkSth(a, meta.logPub) && a.net === meta.net && a.log === meta.log, 'BAD_ANCHOR');
    const must_match = [...signed, ...anchors];
    const longest = must_match.reduce((m, s) => Math.max(m, s.size), 0);

    // 모든 사건을 규칙대로 다시 계산한다
    this.state = newState(); this.balances = new BalanceTree(); this.store = new MerkleStore(); this.index = new Map(); this.lastAt = 0;
    const want = new Map(); for (const s of must_match) want.set(s.size, [...(want.get(s.size) || []), s]);
    const verifyHeads = async () => {
      const here = want.get(this.store.size); if (!here) return;
      const root = hex(await this.store.root()), value = canon(await this._value());
      for (const s of here) must(s.root === root && canon(s.value) === value, 'HISTORY_MISMATCH', `크기 ${s.size}: 이미 서명한 장부와 다릅니다`);
    };
    await verifyHeads();
    for (const [i, line] of jRead.lines.entries()) {
      try {
        const sp = line.indexOf(' '), data = line.slice(sp + 1), h = await leafHash(data);
        must(sp === 64 && hex(h) === line.slice(0, 64), 'LINE_HASH');
        const leaf = parseWire(data, 20000);
        must(Object.keys(leaf).length === 2 && Number.isSafeInteger(leaf.at) && leaf.at >= this.lastAt, 'LINE_TIME');
        const res = await check(this.rules, this.state, leaf.e, leaf.at);
        must(!this.index.has(res.id), 'LINE_DUPLICATE');
        res.commit(); this.lastAt = leaf.at; this.index.set(res.id, { index: i, at: leaf.at, wireHash: await wireHash(canon(leaf.e)) });
        await this.store.append(h);
      } catch (e) { throw new Reject('JOURNAL_CORRUPT', `줄 ${i + 1}: ${e.code || e.message}`); }
      await verifyHeads();
    }
    must(this.store.size >= longest, 'LEDGER_ROLLED_BACK', `서명한 크기 ${longest}, 디스크 ${this.store.size}`);
    this.signedTime = must_match.reduce((m, s) => Math.max(m, s.time), 0);
    // 검사를 모두 통과한 뒤에만 파일을 고친다
    this.repaired = { journal: await repairTail(p.journal, jRead), sths: await repairTail(p.sths, sthRead) };
    this.published = null;
  }

  _value() { return valueSummary(this.state, accounts => this.balances.root(accounts)); }

  _now() { return Math.max(this.clock(), this.lastAt, this.signedTime); }

  /** 현재 크기의 요약값에 서명 → 저장 → 공개 */
  async _publish() {
    const size = this.store.size, root = hex(await this.store.root(size)), value = await this._value();
    this.signedTime = this._now();
    const sth = await signSth(this.key, { net: this.meta.net, log: this.meta.log, size, root, time: this.signedTime, value });
    await this.sthFile.append(canon(sth) + '\n');
    this.published = sth;
  }

  sth() { must(!this.fatal, 'UNAVAILABLE'); return this.published; }

  async consistency(from, to = this.published.size) {
    must(Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= 0 && from <= to && to <= this.published.size, 'BAD_RANGE');
    return (await this.store.consistencyProof(from, to)).map(hex);
  }
  leafHashes(from, count) {
    const size = this.published.size;
    must(Number.isSafeInteger(from) && Number.isSafeInteger(count) && from >= 0 && count >= 0, 'BAD_RANGE');
    const out = []; for (let i = from; i < Math.min(size, from + count); i++) out.push(hex(this.store.leaf(i)));
    return out;
  }
  async receipt(id) {
    must(!this.fatal, 'UNAVAILABLE');
    const found = this.index.get(id), sth = this.published;
    must(found && found.index < sth.size, 'NOT_FOUND');                      // 아직 공개 전인 기록은 없는 것으로 답한다
    return { id, at: found.at, index: found.index, proof: (await this.store.inclusionProof(found.index, sth.size)).map(hex), sth };
  }

  /** 접수. 같은 전송 문자열을 다시 보내면(응답을 못 받은 경우) 원래 접수의 영수증을 돌려준다. */
  submit(wire) { return this._enqueue({ wire }); }
  /** 새 사건이 없어도 요약값을 새 시각으로 서명한다 (상위 계층의 신선도 검사용) */
  heartbeat() { return this._enqueue({ heartbeat: true }); }

  _enqueue(job) {
    if (this.fatal) return Promise.reject(new Reject('UNAVAILABLE'));
    if (this.closed) return Promise.reject(new Reject('CLOSED'));
    if (this.pending.length >= this.maxPending) return Promise.reject(new Reject('BUSY'));
    return new Promise((resolve, reject) => { this.pending.push({ ...job, resolve, reject }); this._pump(); });
  }
  _pump() {
    if (this.running) return;
    this.running = (async () => {
      while (this.pending.length && !this.fatal) await this._batch(this.pending.splice(0, this.maxBatch));
    })().finally(() => { this.running = null; if (this.pending.length && !this.fatal) this._pump(); });
  }

  /** 묶음 하나: 차례대로 규칙 적용 → 한 번에 저장 → 요약값 → 응답. 거절 응답도 저장 뒤에 보낸다. */
  async _batch(jobs) {
    const outcomes = [];
    try {
      let lines = '';
      for (const job of jobs) {
        if (job.heartbeat) { outcomes.push({ job }); continue; }
        let step;
        try {                                                                 // 여기서의 실패는 상태를 바꾸지 않는다
          const e = decode(job.wire), id = await eventId(e.u), known = this.index.get(id);
          if (known) {
            must(known.wireHash === await wireHash(job.wire), 'DUPLICATE_ID');
            outcomes.push({ job, id, duplicate: true }); continue;
          }
          if (e.u.seen) must(e.u.seen.size <= this.published.size && e.u.seen.root === hex(await this.store.root(e.u.seen.size)), 'SEEN_MISMATCH');
          const at = this._now(), res = await check(this.rules, this.state, e, at), data = leafData(at, e);
          step = { res, at, data, h: await leafHash(data) };
        } catch (error) { outcomes.push({ job, error: error instanceof Reject ? error : new Reject('INTERNAL') }); continue; }
        // 여기서부터의 실패는 치명적이다
        step.res.commit(); this.lastAt = step.at;
        this.index.set(step.res.id, { index: this.store.size, at: step.at, wireHash: await wireHash(job.wire) });
        await this.store.append(step.h);
        lines += `${hex(step.h)} ${step.data}\n`;
        outcomes.push({ job, id: step.res.id });
      }
      if (lines) await this.journal.append(lines);
      if (lines || jobs.some(j => j.heartbeat)) await this._publish();
      for (const o of outcomes) {
        if (o.error) o.job.reject(o.error);
        else if (o.job.heartbeat) o.job.resolve(this.published);
        else {
          const r = await this.receipt(o.id);
          o.job.resolve({ ...r, who: this._whoOf(o.job.wire, o.id), ...(o.duplicate ? { duplicate: true } : {}) });
        }
      }
    } catch (error) {
      // 저장 실패: 결과를 알 수 없다. 보낸 쪽은 나중에 같은 문자열을 다시 보내면 된다.
      this.fatal = error;
      for (const j of [...jobs, ...this.pending.splice(0)]) j.reject(new Reject('UNAVAILABLE'));
      this.onFatal(error);
    }
  }
  _whoOf(wire, id) { const u = JSON.parse(wire).u; return u.type === 'genesis' ? id : u.who; }

  async close() {
    if (this.closed) return;
    this.closed = true;
    while (this.running) await this.running;
    await this.journal?.close().catch(() => {}); await this.sthFile?.close().catch(() => {});
    await this.unlock();
  }
}

/** 감사용 묶음 만들기 (읽기만 한다). full 은 사건 원문을 담으므로 감사인에게만 전달한다. */
export async function exportBundle(dir, { full = false } = {}) {
  const p = paths(dir), meta = JSON.parse(await readFile(p.meta, 'utf8'));
  const sths = (await readLines(p.sths)).lines.map(l => JSON.parse(l));     // 요약값을 먼저 읽는다 → 사건 파일이 항상 더 길거나 같다
  const lines = (await readLines(p.journal)).lines;
  const size = sths.reduce((m, s) => Math.max(m, s.size), 0);
  must(lines.length >= size, 'LEDGER_ROLLED_BACK');
  const kept = lines.slice(0, size);
  return {
    bundle: { sths, leaf_hashes: kept.map(l => l.slice(0, 64)), ...(full ? { leaves: kept.map(l => l.slice(65)) } : {}) },
    trust: { logKey: meta.logPub, rules: { net: meta.net, log: meta.log, attester: meta.attester, rpId: meta.rpId, origins: meta.origins, issuer: meta.issuer } },
  };
}
