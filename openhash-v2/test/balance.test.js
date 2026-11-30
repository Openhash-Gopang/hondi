import test from 'node:test'; import assert from 'node:assert/strict';
import { BalanceTree } from '../server/balance.js';
import { valueSummary } from '../lib/ledger.js';

test('서버의 빠른 잔액 뿌리는 무작위 추가·변경에서 기준 계산과 항상 같다', async () => {
  let x = 12345; const rand = n => (x = (x * 1103515245 + 12345) % 2147483648) % n;
  for (let trial = 0; trial < 8; trial++) {
    const state = { minted: 0, burned: 0, accounts: new Map(), sends: new Map() }, tree = new BalanceTree();
    for (let step = 0; step < 220; step++) {
      for (let k = rand(trial % 3 === 0 ? 6 : 3); k >= 0; k--) {
        const keys = [...state.accounts.keys()];
        if (rand(3) === 0 || !keys.length) { if (state.accounts.size < 90) state.accounts.set(`id-${rand(100000)}`, { seq: 0, balance: rand(1000) }); }
        else { const who = keys[rand(keys.length)]; state.accounts.set(who, { seq: 1, balance: rand(1000) }); }
      }
      const fast = await valueSummary(state, a => tree.root(a)), reference = await valueSummary(state);
      assert.equal(fast.bmi, reference.bmi, `trial ${trial} step ${step} accounts ${state.accounts.size}`);
    }
  }
  assert.equal(new BalanceTree().root(new Map()), (await valueSummary({ minted: 0, burned: 0, accounts: new Map(), sends: new Map() })).bmi);
});
