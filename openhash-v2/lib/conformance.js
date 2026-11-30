// 고정 시험 벡터 실행기: 브라우저와 서버가 같은 입력에 같은 값·같은 판정을 내는지 확인
import * as B from './base.js';
import { eventId, decode } from './event.js';
import { decodeTx, txId } from './tx.js';
import { txLeafHex } from './ledger.js';
import { leafHash, treeHash, inclusionProof, consistencyProof, verifyInclusion, verifyConsistency } from './merkle.js';
import { bucket, tierFor, scoreE4 } from './plsm.js';
import { audit } from './audit.js';

const verdict = async f => { try { return { ok: await f() }; } catch (e) { return { err: e.code || 'ERROR' }; } };
/** 벡터의 입력만 읽어 실제 값을 계산한다 */
export async function compute(v) {
  const out = {};
  out.canon = await Promise.all(v.canon.map(o => verdict(async () => B.canon(o))));
  out.wire = await Promise.all(v.wire.map(w => verdict(async () => B.canon(B.parseWire(w)))));
  out.sigs = []; for (const s of v.sigs) out.sigs.push(await B.verifySig(s.domain, s.obj, s.sig, s.pub));
  out.keys = [];
  for (const k of v.keys) { const key = await B.keyFromSeed(B.unhex(k.seed)); out.keys.push({ pub: key.pub, sig: await B.sign(k.domain, k.obj, key) }); }
  out.recovery = []; for (const c of v.recovery) out.recovery.push((await B.recoveryKey(c)).pub);
  out.commits = []; for (const c of v.commits) out.commits.push(await B.commit(c.content, B.unhex(c.salt)));
  out.events = []; for (const w of v.events) out.events.push(await eventId(decode(w).u));
  out.txs = []; for (const w of v.txs) { const tx = decodeTx(w); out.txs.push({ id: await txId(tx.b), sa: await B.verifySig('navi/v2/tx', tx.b, tx.sa, tx.b.A.device), sb: await B.verifySig('navi/v2/tx', tx.b, tx.sb, tx.b.B.device), leaf: await txLeafHex({ tx, tier: 'L1', server: tx.b.A.home, at: 0, reg_size: 0 }) }); }
  const L = []; for (const d of v.merkle.data) L.push(await leafHash(d));
  out.merkle = [];
  for (let n = 1; n <= L.length; n++) {
    const S = L.slice(0, n), root = await treeHash(S), inc = await inclusionProof(0, S), m = Math.max(1, n >> 1), con = await consistencyProof(m, S);
    out.merkle.push({ root: B.hex(root), inc: inc.map(B.hex), con: con.map(B.hex), okInc: await verifyInclusion(L[0], 0, n, inc, root), okCon: await verifyConsistency(m, await treeHash(L.slice(0, m)), n, root, con) });
  }
  out.plsm = []; for (const p of v.plsm) { const r = await bucket(p.doc, p.ts); out.plsm.push({ r, score: scoreE4(p.amount), tier: tierFor(r, p.lcat, scoreE4(p.amount)) }); }
  out.audits = [];
  for (const a of v.audits) { const r = await audit(a.bundle, a.trust); out.audits.push({ ok: r.ok, leaves: r.checked.leaves, failures: r.failures.map(f => f.code + (f.reason ? ':' + f.reason : '')) }); }
  return out;
}
export async function run(v) {
  const got = await compute(v), failed = []; let total = 0;
  for (const k of Object.keys(v.expect)) v.expect[k].forEach((x, i) => { total++; if (B.canon(got[k]?.[i] ?? null) !== B.canon(x)) failed.push({ group: k, i, want: x, got: got[k]?.[i] }); });
  for (const k of Object.keys(got)) if (!v.expect[k] || v.expect[k].length !== got[k].length) failed.push({ group: k, want: 'count ' + v.expect[k]?.length, got: 'count ' + got[k].length });
  return { total, failed };
}
