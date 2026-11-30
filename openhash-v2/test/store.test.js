import test from 'node:test'; import assert from 'node:assert/strict';
import { MerkleStore } from '../lib/store.js';
import * as M from '../lib/merkle.js';
import { hex } from '../lib/base.js';

test('서버용 Merkle 저장 구조는 모든 크기·위치에서 기준 구현과 같다', async () => {
  const s = new MerkleStore(), leaves = [];
  for (let n = 0; n <= 70; n++) {
    assert.equal(hex(await s.root()), hex(await M.treeHash(leaves)), `root ${n}`);
    for (let i = 0; i < n; i++) assert.deepEqual((await s.inclusionProof(i, n)).map(hex), (await M.inclusionProof(i, leaves.slice(0, n))).map(hex), `incl ${i}/${n}`);
    for (let m = 0; m <= n; m++) {
      assert.deepEqual((await s.consistencyProof(m, n)).map(hex), (await M.consistencyProof(m, leaves.slice(0, n))).map(hex), `cons ${m}/${n}`);
      assert.equal(hex(await s.root(m)), hex(await M.treeHash(leaves.slice(0, m))));
    }
    const h = await M.leafHash(`leaf-${n}`); leaves.push(h); await s.append(h);
  }
  await assert.rejects(s.root(s.size + 1)); await assert.rejects(s.inclusionProof(5, 5)); await assert.rejects(s.consistencyProof(6, 5));
});
