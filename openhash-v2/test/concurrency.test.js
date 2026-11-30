import test from 'node:test'; import assert from 'node:assert/strict';
import { world } from './helpers.js';
import { checkGrowth, checkReceipt, isSplitViewEvidence } from '../lib/ledger.js';
import { audit } from '../lib/audit.js';
test('접수와 요약값 조회가 겹쳐도 서버의 모든 서명은 서로 모순되지 않는다', async () => {
  const W = await world(); const people = []; for (let i = 0; i < 6; i++) { const p = await W.join(); await W.fund(p, 100); people.push(p); }
  const wires = []; for (let i = 0; i < 6; i++) wires.push(await W.wire(people[i], 'gdc.send', { acct_seq: W.acct(people[i]), to: people[(i + 1) % 6].who, amount: 10, commit: W.c() }));
  const peeks = []; let running = true;
  const peeker = (async () => { while (running) { peeks.push(await W.log.sth()); await new Promise(r => setImmediate(r)); } })();
  const rs = await Promise.all(wires.map(w => W.log.submit(w))); running = false; await peeker;
  const bundle = await W.bundle(); const final = bundle.sths[0];
  for (let i = 0; i < rs.length; i++) assert.ok(await checkReceipt(wires[i], rs[i], W.logKey.pub), '영수증 ' + i);
  for (const s of [...peeks, ...rs.map(r => r.sth)]) {
    assert.ok(await checkGrowth(s, final, await W.log.consistency(s.size), W.logKey.pub), '일관성 ' + s.size);
    for (const t of peeks) assert.ok(!(await isSplitViewEvidence(s, t, W.logKey.pub)));
  }
  const rep = await audit({ ...bundle, sths: [...peeks, ...rs.map(r => r.sth), final] }, W.trust());
  assert.deepEqual(rep.failures.slice(0, 3), []);
});
test('같은 계정에서 동시에 두 번 지출해도 하나만 접수', async () => {
  const W = await world(); const a = await W.join(), b = await W.join(), c = await W.join(); await W.fund(a, 100);
  const x = await W.wire(a, 'gdc.send', { acct_seq: W.acct(a), to: b.who, amount: 100, commit: W.c() });
  const y = await W.wire(a, 'gdc.send', { acct_seq: W.acct(a), to: c.who, amount: 100, commit: W.c() });
  const res = await Promise.allSettled([W.log.submit(x), W.log.submit(y)]);
  assert.equal(res.filter(r => r.status === 'fulfilled').length, 1); assert.equal(W.bal(a), 0);
});
test('강제 끼어들기: 장부에 덧붙이는 도중의 조회', async () => {
  const W = await world(); const a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const proto = Object.getPrototypeOf(W.log.frontier), orig = proto.push; let during;
  proto.push = async function (leaf) { await new Promise(r => setTimeout(r, 5)); during = await W.log.sth(); return orig.call(this, leaf); };
  let r, w;
  try { w = await W.wire(a, 'gdc.send', { acct_seq: W.acct(a), to: b.who, amount: 10, commit: W.c() }); r = await W.log.submit(w); } finally { proto.push = orig; }
  const bundle = await W.bundle();
  assert.deepEqual((await audit({ ...bundle, sths: [during, r.sth, ...bundle.sths] }, W.trust())).failures.slice(0, 3), []);
});
test('강제 끼어들기: 요약값을 계산하는 도중의 접수', async () => {
  const W = await world(); const a = await W.join(), b = await W.join(); await W.fund(a, 100);
  const w = await W.wire(a, 'gdc.send', { acct_seq: W.acct(a), to: b.who, amount: 10, commit: W.c() });
  const [peek] = await Promise.all([W.log.sth(), W.log.submit(w)]);
  const bundle = await W.bundle();
  assert.deepEqual((await audit({ ...bundle, sths: [peek, ...bundle.sths] }, W.trust())).failures.slice(0, 3), []);
});
