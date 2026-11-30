// 독립 검사: 기본값은 「실패」. 검사한 것이 없으면 통과가 아니다.
import { canon, hex, unhex, parseWire } from './base.js';
import { check, newState, makeRules } from './rules.js';
import { Frontier, leafHash, treeHash, verifyInclusion, consistencyProof } from './merkle.js';
import { checkSth, conserved, valueSummary, isSplitViewEvidence, checkReceipt, checkCosign } from './ledger.js';

/**
 * bundle: { sths:[…], leaf_hashes:[hex…], leaves?:[잎 원문…], receipts?:[{wire, receipt}], cosigns?:[…] }
 * trust : { logKey, rules?(전체 감사에 필요), parents?:{ 계층ID: 공개키 } }  ← 검사 묶음 밖에서 가져온 기준값
 */
export async function audit(bundle, trust) {
  const failures = [], checked = { sths: 0, leaves: 0, receipts: 0, cosigns: 0 };
  const fail = (code, info) => failures.push({ code, ...info });
  const done = () => ({ ok: failures.length === 0 && checked.sths > 0, mode: bundle?.leaves ? 'full' : 'public', checked, failures });
  try {
    if (!trust?.logKey) { fail('NO_TRUSTED_KEY'); return done(); }
    const hashes = (bundle.leaf_hashes || []).map(unhex);
    if (hashes.some(h => h.length !== 32)) { fail('BAD_LEAF_HASH'); return done(); }
    const sths = [...(bundle.sths || [])].sort((a, b) => a.size - b.size || a.time - b.time);
    if (!sths.length) fail('NO_STH');

    // 1) 서명·뿌리·단조성·가치 불변
    let prev = null;
    for (const s of sths) {
      if (!(await checkSth(s, trust.logKey))) { fail('STH_SIGNATURE', { size: s.size }); continue; }
      if (trust.rules && (s.net !== trust.rules.net || s.log !== trust.rules.log)) fail('WRONG_LOG', { size: s.size });
      checked.sths++;
      if (s.size > hashes.length) fail('LEAVES_MISSING', { size: s.size, have: hashes.length });
      else if (hex(await treeHash(hashes.slice(0, s.size))) !== s.root) fail('ROOT_MISMATCH', { size: s.size });   // 요약값 전부가 같은 한 장부의 앞부분이어야 한다
      if (!conserved(s.value)) fail('VALUE_NOT_CONSERVED', { size: s.size });
      if (prev) {
        if (await isSplitViewEvidence(prev, s, trust.logKey)) fail('SPLIT_VIEW', { size: s.size, evidence: [prev, s] });
        if (s.log !== prev.log || s.net !== prev.net) fail('MIXED_LOGS', { size: s.size });
        if (s.time < prev.time || s.value.minted < prev.value.minted || s.value.burned < prev.value.burned) fail('NOT_MONOTONIC', { size: s.size });
        if (s.size === prev.size && canon(s.value) !== canon(prev.value)) fail('VALUE_CHANGED_WITHOUT_EVENT', { size: s.size });
      }
      prev = s;
    }
    const maxSize = sths.reduce((m, s) => Math.max(m, s.size), 0);
    if (hashes.length > maxSize) fail('UNSIGNED_LEAVES', { from: maxSize });

    // 2) 상위 계층 연서
    for (const c of bundle.cosigns || []) {
      const pub = trust.parents?.[c.parent];
      if (!pub || !(await checkCosign(c, pub))) { fail('COSIGN', { parent: c.parent, size: c.size }); continue; }
      checked.cosigns++;
      if (c.size > hashes.length || hex(await treeHash(hashes.slice(0, c.size))) !== c.root) fail('COSIGN_CONFLICT', { parent: c.parent, size: c.size, evidence: c });
    }
    // 3) 기기가 보관한 영수증: 지금 장부에도 그 기록이 같은 자리에 있어야 한다
    for (const { wire, receipt } of bundle.receipts || []) {
      if (!(await checkReceipt(wire, receipt, trust.logKey))) { fail('RECEIPT_INVALID', { index: receipt.index }); continue; }
      checked.receipts++;
      const n = receipt.sth.size;
      if (n > hashes.length || hex(await treeHash(hashes.slice(0, n))) !== receipt.sth.root) fail('HISTORY_REWRITTEN', { index: receipt.index, evidence: receipt.sth });
    }
    // 4) 전체 감사: 모든 사건을 규칙대로 다시 계산
    if (bundle.leaves) {
      if (!trust.rules) { fail('NO_RULES'); return done(); }
      const rules = makeRules(trust.rules), state = newState(), f = new Frontier(), roots = [hex(await f.root())];
      if (bundle.leaves.length !== hashes.length) fail('LEAF_COUNT', { leaves: bundle.leaves.length, hashes: hashes.length });
      const bySize = new Map(); for (const s of sths) bySize.set(s.size, [...(bySize.get(s.size) || []), s]);
      const checkValue = async n => { for (const s of bySize.get(n) || []) if (canon(await valueSummary(state)) !== canon(s.value)) fail('VALUE_MISMATCH', { size: n }); };
      await checkValue(0);
      let lastAt = 0;
      for (let i = 0; i < bundle.leaves.length; i++) {
        try {
          const leaf = parseWire(bundle.leaves[i], 20000);
          if (!(Number.isSafeInteger(leaf.at) && leaf.at >= lastAt) || Object.keys(leaf).length !== 2) throw new Error('LEAF_TIME');
          lastAt = leaf.at;
          const h = await leafHash(bundle.leaves[i]);
          if (hex(h) !== bundle.leaf_hashes[i]) throw new Error('LEAF_HASH_MISMATCH');
          const seen = leaf.e?.u?.seen;
          if (seen && roots[seen.size] !== seen.root) fail('SEEN_MISMATCH', { index: i, evidence: seen });
          (await check(rules, state, leaf.e, leaf.at)).commit();
          await f.push(h); roots.push(hex(await f.root())); checked.leaves++;
          for (const s of bySize.get(i + 1) || []) if (s.time < leaf.at) fail('STH_BEFORE_EVENT', { size: s.size });
          await checkValue(i + 1);
        } catch (e) { fail('REPLAY', { index: i, reason: e.code || e.message }); break; }       // 첫 실패에서 중단 — 뒤는 검증되지 않음
      }
    }
  } catch (e) { fail('CHECKER_ERROR', { reason: e.code || e.message }); }
  return done();
}
export { verifyInclusion, consistencyProof };
