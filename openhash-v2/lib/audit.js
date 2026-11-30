// 독립 검사: 기본값은 「실패」. 검사한 것이 없으면 통과가 아니다.
import { canon, hex, unhex, parseWire } from './base.js';
import { check, checkTx, newState, makeRules } from './rules.js';
import { Frontier, leafHash, treeHash, verifyInclusion, consistencyProof } from './merkle.js';
import { checkSth, conserved, valueSummary, contradicts, checkReceipt, checkTxReceipt, checkCosign } from './ledger.js';

/**
 * bundle: { sths:[…], leaf_hashes:[거래 잎 해시…], reg_hashes:[등록부 잎 해시…], leaves?:[잎 원문, 접수 순서…],
 *           receipts?:[확인서 {txid, core, …} 또는 {wire, receipt}(등록부)], cosigns?:[…] }
 * trust : { logKey, rules?(전체 감사에 필요), parents?:{ 계층ID: 공개키 } }  ← 검사 묶음 밖에서 가져온 기준값
 */
export async function audit(bundle, trust) {
  const failures = [], checked = { sths: 0, leaves: 0, receipts: 0, cosigns: 0 };
  const fail = (code, info) => failures.push({ code, ...info });
  const done = () => ({ ok: failures.length === 0 && checked.sths > 0, mode: bundle?.leaves ? 'full' : 'public', checked, failures });
  try {
    if (!trust?.logKey) { fail('NO_TRUSTED_KEY'); return done(); }
    const txh = (bundle.leaf_hashes || []).map(unhex), regh = (bundle.reg_hashes || []).map(unhex);
    if ([...txh, ...regh].some(h => h.length !== 32)) { fail('BAD_LEAF_HASH'); return done(); }
    const sths = [...(bundle.sths || [])].sort((a, b) => a.size - b.size || a.reg_size - b.reg_size || a.time - b.time);
    if (!sths.length) fail('NO_STH');
    /** 두 나무의 앞부분이 서명한 뿌리와 같은가 */
    const matches = async s => s.size <= txh.length && s.reg_size <= regh.length &&
      hex(await treeHash(txh.slice(0, s.size))) === s.root && hex(await treeHash(regh.slice(0, s.reg_size))) === s.reg_root;

    // 1) 서명·뿌리·단조성·가치 불변
    let prev = null;
    for (const s of sths) {
      if (!(await checkSth(s, trust.logKey))) { fail('STH_SIGNATURE', { size: s.size }); continue; }
      if (trust.rules && (s.net !== trust.rules.net || s.log !== trust.rules.log)) fail('WRONG_LOG', { size: s.size });
      checked.sths++;
      if (s.size > txh.length || s.reg_size > regh.length) fail('LEAVES_MISSING', { size: s.size, reg_size: s.reg_size });
      else if (!(await matches(s))) fail('ROOT_MISMATCH', { size: s.size, reg_size: s.reg_size });   // 요약값 전부가 같은 한 장부의 앞부분이어야 한다
      if (!conserved(s.value)) fail('VALUE_NOT_CONSERVED', { size: s.size });
      if (prev) {
        if (s.log !== prev.log || s.net !== prev.net) fail('MIXED_LOGS', { size: s.size });
        else if (contradicts(prev, s)) fail('SPLIT_VIEW', { size: s.size, evidence: [prev, s] });
        if (s.time < prev.time || s.value.minted < prev.value.minted || s.value.burned < prev.value.burned) fail('NOT_MONOTONIC', { size: s.size });
      }
      prev = s;
    }
    const maxSize = sths.reduce((m, s) => Math.max(m, s.size), 0), maxReg = sths.reduce((m, s) => Math.max(m, s.reg_size), 0);
    if (txh.length > maxSize || regh.length > maxReg) fail('UNSIGNED_LEAVES', { size: maxSize, reg_size: maxReg });

    // 2) 상위 계층 연서
    for (const c of bundle.cosigns || []) {
      const pub = trust.parents?.[c.parent];
      if (!pub || !(await checkCosign(c, pub))) { fail('COSIGN', { parent: c.parent, size: c.size }); continue; }
      checked.cosigns++;
      if (!(await matches(c))) fail('COSIGN_CONFLICT', { parent: c.parent, size: c.size, evidence: c });
    }
    // 3) 기기가 보관한 확인서·영수증: 지금 장부에도 그 기록이 같은 자리에 있어야 한다
    for (const item of bundle.receipts || []) {
      const isTx = !!item.core, receipt = isTx ? item : item.receipt;
      const good = isTx ? await checkTxReceipt(receipt, trust.logKey) : await checkReceipt(item.wire, receipt, trust.logKey);
      if (!good) { fail('RECEIPT_INVALID', { index: receipt.index }); continue; }
      checked.receipts++;
      if (!(await matches(receipt.sth))) fail('HISTORY_REWRITTEN', { index: receipt.index, evidence: receipt.sth });
    }
    // 4) 전체 감사: 모든 기록을 접수 순서대로 규칙에 따라 다시 계산
    if (bundle.leaves) {
      if (!trust.rules) { fail('NO_RULES'); return done(); }
      const rules = makeRules(trust.rules), state = newState(), f = new Frontier(), roots = [hex(await f.root())];
      if (bundle.leaves.length !== txh.length + regh.length) fail('LEAF_COUNT', { leaves: bundle.leaves.length, hashes: txh.length + regh.length });
      const at = (n, r) => n + ':' + r, byHead = new Map();
      for (const s of sths) byHead.set(at(s.size, s.reg_size), [...(byHead.get(at(s.size, s.reg_size)) || []), s]);
      const visited = new Set();
      let lastAt = 0, replayed = true;
      const checkHeads = async () => {
        const k = at(state.txCount, state.regCount), here = byHead.get(k); if (!here) return;
        visited.add(k);
        const value = canon(await valueSummary(state));
        for (const s of here) { if (value !== canon(s.value)) fail('VALUE_MISMATCH', { size: s.size }); if (s.time < lastAt) fail('STH_BEFORE_EVENT', { size: s.size }); }
      };
      await checkHeads();
      for (let i = 0; i < bundle.leaves.length; i++) {
        try {
          const text = bundle.leaves[i], leaf = parseWire(text, 20000), isTx = Object.hasOwn(leaf, 'tx');
          if (!(Number.isSafeInteger(leaf.at) && leaf.at >= lastAt)) throw new Error('LEAF_TIME');
          const h = await leafHash(text), want = isTx ? bundle.leaf_hashes[state.txCount] : bundle.reg_hashes[state.regCount];
          if (hex(h) !== want) throw new Error('LEAF_HASH_MISMATCH');
          let res;
          if (isTx) {
            res = await checkTx(rules, state, leaf.tx, leaf.at);
            if (res.data !== text) throw new Error('CORE_MISMATCH');     // 계층·서버 이름·등록부 크기까지 같아야 한다
          } else {
            if (Object.keys(leaf).length !== 2) throw new Error('SCHEMA');
            const seen = leaf.e?.u?.seen;
            if (seen && roots[seen.size] !== seen.root) throw new Error('SEEN_MISMATCH');
            res = await check(rules, state, leaf.e, leaf.at);
          }
          res.commit(); lastAt = leaf.at; checked.leaves++;
          if (isTx) { await f.push(h); roots.push(hex(await f.root())); }
          await checkHeads();
        } catch (e) { fail('REPLAY', { index: i, reason: e.code || e.message }); replayed = false; break; }       // 첫 실패에서 중단 — 뒤는 검증되지 않음
      }
      if (replayed) for (const k of byHead.keys()) if (!visited.has(k)) fail('HEAD_NOT_IN_HISTORY', { head: k });
    }
  } catch (e) { fail('CHECKER_ERROR', { reason: e.code || e.message }); }
  return done();
}
export { verifyInclusion, consistencyProof };
