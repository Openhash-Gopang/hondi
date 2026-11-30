import test from 'node:test'; import assert from 'node:assert/strict';
import { readFile, writeFile, copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { durableWorld, startServer, CLI } from './server-helpers.js';
import { DurableWitness, exportBundle, initLedger, setIssuer } from '../server/witness.js';
import { AppendFile } from '../server/files.js';
import { checkReceipt, checkGrowth, isSplitViewEvidence } from '../lib/ledger.js';
import { audit } from '../lib/audit.js';

const act = (W, p, o) => W.wire(p, 'act', { kind: 'test.write', commit: W.c() }, o);
const advance = (p, r) => { p.seq++; p.prev = r.id; };
const code = c => e => e.code === c;
const fullAudit = async (W, extra = {}) => { const x = await exportBundle(W.dir, { full: true }); return audit({ ...x.bundle, ...extra, sths: [...x.bundle.sths, ...(extra.sths || [])] }, x.trust); };

test('껐다 켜도 장부·잔액·영수증이 그대로이고, 같은 문자열을 다시 보내면 같은 자리를 알려 준다', async t => {
  const W = await durableWorld(t, { people: 3 });
  const [a, b] = W.people; await W.pay(a, b, 30);
  const wire = await act(W, a), r = await W.log.submit(wire); advance(a, r);
  const before = W.log.sth(), bal = W.bal(a);
  await W.reopen();
  assert.equal(W.log.sth().root, before.root); assert.equal(W.log.sth().size, before.size); assert.equal(W.bal(a), bal);
  const again = await W.log.submit(wire);
  assert.equal(again.duplicate, true); assert.equal(again.index, r.index); assert.equal(again.id, r.id); assert.equal(W.log.sth().size, before.size);
  assert.ok(await checkReceipt(wire, again, W.logKey.pub));
  assert.ok(await checkGrowth(r.sth, W.log.sth(), await W.log.consistency(r.sth.size), W.logKey.pub));
  await W.send(a, 'act', { kind: 'test.write', commit: W.c() });
  assert.deepEqual((await fullAudit(W, { receipts: [{ wire, receipt: r }] })).failures, []);
});

test('동시에 300건: 같은 전송은 한 자리, 이중 지출은 하나만, 순번 중복 없음', async t => {
  const W = await durableWorld(t, { people: 20, fund: 100 });
  const base = W.log.sth().size, jobs = [];
  for (let i = 0; i < 20; i++) {
    const p = W.people[i], q = W.people[(i + 1) % 20], r = W.people[(i + 2) % 20];
    const x = await W.wire(p, 'gdc.send', { acct_seq: W.acct(p), to: q.who, amount: 100, commit: W.c() });
    const y = await W.wire(p, 'gdc.send', { acct_seq: W.acct(p), to: r.who, amount: 100, commit: W.c() });
    jobs.push(x, y);                       // 이중 지출 한 쌍
    for (let k = 0; k < 13; k++) jobs.push(x); // 같은 전송의 반복
  }
  const results = await Promise.allSettled(jobs.map(w => W.log.submit(w)));
  assert.equal(W.log.sth().size, base + 20);
  const ok = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  assert.equal(new Set(ok.map(r => r.index)).size, 20);
  assert.equal(ok.filter(r => !r.duplicate).length, 20);
  for (const p of W.people) assert.equal(W.bal(p), 0);
  const rep = await fullAudit(W); assert.deepEqual(rep.failures.slice(0, 3), []);
  const leaves = (await exportBundle(W.dir, { full: true })).bundle.leaves.map(l => JSON.parse(l).e.u);
  assert.equal(new Set(leaves.map(u => `${u.who}|${u.device}|${u.seq}`)).size, leaves.length, '순번 중복');
});

test('서버 프로세스를 접수 도중에 12번 강제 종료해도 장부는 이어지고, 응답한 기록은 모두 남는다', { timeout: 240000 }, async t => {
  const W = await durableWorld(t, { live: true, people: 8, fund: 1000 });
  await W.log.close();
  const acct = new Map(W.people.map(p => [p, W.acct(p)]));
  const acked = new Map(), heads = [], pending = new Map();
  let kills = 0, resent = 0, resentCommitted = 0;
  const post = async (url, wire) => { const res = await fetch(`${url}/v2/events`, { method: 'POST', body: wire }); return { status: res.status, body: await res.json() }; };
  const drive = async (url, p, n, stop) => {
    while (!stop.dead && n.count < n.limit) {
      let job = pending.get(p);
      if (!job) {
        W.now = Date.now();
        const spend = Math.random() < 0.4, to = W.people[(W.people.indexOf(p) + 1) % W.people.length];
        const wire = spend ? await W.wire(p, 'gdc.send', { acct_seq: acct.get(p), to: to.who, amount: 1, commit: W.c() }) : await act(W, p);
        pending.set(p, job = { wire, spend });
      } else { resent++; }
      let r; try { r = await post(url, job.wire); } catch { return; }          // 연결이 끊김: 결과를 모른다 → 다음에 같은 문자열을 다시 보낸다
      assert.equal(r.status, 200, JSON.stringify(r.body));
      if (r.body.duplicate) resentCommitted++;
      assert.ok(await checkReceipt(job.wire, r.body, W.logKey.pub));
      acked.set(r.body.id, { wire: job.wire, receipt: r.body }); heads.push(r.body.sth);
      advance(p, r.body); if (job.spend) acct.set(p, acct.get(p) + 1); pending.delete(p); n.count++;
    }
  };
  for (let round = 0; round < 12; round++) {
    const s = startServer(W.dir), { url } = await s.ready, stop = { dead: false }, n = { count: 0, limit: 400 };
    heads.push(await (await fetch(`${url}/v2/sth`)).json());
    const load = W.people.map(p => drive(url, p, n, stop));
    await new Promise(r => setTimeout(r, 40 + Math.random() * 260));
    s.child.kill('SIGKILL'); stop.dead = true; kills++;
    await s.exited; await Promise.all(load);
  }
  // 마지막: 켜서 남은 전송을 모두 확정하고 일관성 증명을 API 로 받아 확인
  const s = startServer(W.dir), { url } = await s.ready;
  for (const p of W.people) if (pending.has(p)) await drive(url, p, { count: 0, limit: 1 }, { dead: false });
  const final = await (await fetch(`${url}/v2/sth`)).json();
  const distinct = [...new Map(heads.map(h => [`${h.size}:${h.sig}`, h])).values()];
  for (const h of distinct) {
    const { proof } = await (await fetch(`${url}/v2/consistency?from=${h.size}&to=${final.size}`)).json();
    assert.ok(await checkGrowth(h, final, proof, W.logKey.pub), `일관성 ${h.size} → ${final.size}`);
  }
  const bySize = new Map();
  for (const h of distinct) { const o = bySize.get(h.size); if (o) assert.ok(!(await isSplitViewEvidence(o, h, W.logKey.pub))); else bySize.set(h.size, h); }
  s.child.kill('SIGKILL'); await s.exited;
  W.log = await DurableWitness.open(W.dir);

  const x = await exportBundle(W.dir, { full: true });
  const leaves = x.bundle.leaves.map(l => JSON.parse(l).e.u);
  assert.equal(new Set(leaves.map(u => `${u.who}|${u.device}|${u.seq}`)).size, leaves.length, '순번 중복');
  assert.equal(new Set(x.bundle.leaf_hashes).size, leaves.length);
  for (const { receipt } of acked.values()) assert.equal(x.bundle.leaf_hashes.length > receipt.index && W.log.index.get(receipt.id)?.index, receipt.index, '응답한 기록이 사라짐');
  const sample = [...acked.values()].filter((_, i) => i % Math.ceil(acked.size / 60) === 0);
  const rep = await audit({ ...x.bundle, receipts: sample, sths: [...x.bundle.sths, ...bySize.values()] }, x.trust);
  assert.deepEqual(rep.failures.slice(0, 3), []);
  t.diagnostic(`강제 종료 ${kills + 1}회, 응답 받은 접수 ${acked.size}건, 장부 ${final.size}건, 재전송 ${resent}건(그중 이미 기록돼 있던 것 ${resentCommitted}건), 확인한 요약값 ${distinct.length}개`);
  assert.ok(acked.size > 50);
});

test('기록자는 하나뿐: 같은 장부를 두 번 열 수 없고, 주인이 강제 종료되면 잠금이 풀린다', async t => {
  const W = await durableWorld(t, { live: true });
  await assert.rejects(DurableWitness.open(W.dir), code('LEDGER_LOCKED'));
  await W.log.close();
  const s = startServer(W.dir); await s.ready;
  await assert.rejects(DurableWitness.open(W.dir), code('LEDGER_LOCKED'));
  const second = startServer(W.dir); await assert.rejects(second.ready, /LEDGER_LOCKED/);
  s.child.kill('SIGKILL'); await s.exited;
  W.log = await DurableWitness.open(W.dir);
});

test('저장 순서의 어느 지점에서 끊겨도: 서명한 기록 이전이면 거부, 이후면 복구', async t => {
  const W = await durableWorld(t, { people: 2 });
  const jPath = join(W.dir, 'journal.log'), sPath = join(W.dir, 'sths.log');
  const j0 = await readFile(jPath), s0 = await readFile(sPath), size0 = W.log.sth().size;
  const wires = []; for (const p of W.people) wires.push(await act(W, p));
  const rs = await Promise.all(wires.map(w => W.log.submit(w)));       // 한 묶음 또는 두 묶음
  await W.log.close();
  const j1 = await readFile(jPath);
  // (가) 사건 파일을 쓰는 도중: 새 요약값은 아직 없다
  let recovered = 0;
  for (let cut = j0.length; cut <= j1.length; cut += (cut > j0.length + 3 && cut < j1.length - 40 ? 37 : 1)) {
    await writeFile(jPath, j1.subarray(0, cut)); await writeFile(sPath, s0);
    const w = await DurableWitness.open(W.dir, { clock: W.clock });
    const complete = j1.subarray(0, cut).toString().split('\n').length - 1;
    assert.equal(w.sth().size, complete, `cut ${cut}`);
    for (const [i, wire] of wires.entries()) { const r = await w.submit(wire); assert.equal(r.index, rs[i].index); }
    await w.close(); recovered++;
    assert.deepEqual((await fullAudit(W)).failures, []);
  }
  assert.ok(recovered > 20);
  // (나) 요약값을 쓰는 도중에 끊긴 꼬리
  await writeFile(jPath, j1); await writeFile(sPath, Buffer.concat([s0, Buffer.from('{"log":"KR.JE')]));
  let w = await DurableWitness.open(W.dir, { clock: W.clock }); assert.equal(w.repaired.sths, true); assert.equal(w.sth().size, size0 + 2); await w.close();
  // (다) 서명한 크기보다 짧은 사건 파일은 어떤 길이든 거부, 파일도 건드리지 않는다
  const sNow = await readFile(sPath);
  for (const cut of [0, j0.length, j1.length - 1]) {
    await writeFile(jPath, j1.subarray(0, cut));
    await assert.rejects(DurableWitness.open(W.dir), e => ['LEDGER_ROLLED_BACK'].includes(e.code), `cut ${cut}`);
    assert.equal((await readFile(jPath)).length, cut); assert.ok((await readFile(sPath)).equals(sNow));
  }
  await writeFile(jPath, j1);
});

test('손상·바꿔치기·되감기는 켜지 않는다 (디스크 전체 되감기는 바깥 요약값이 있어야 잡힌다)', async t => {
  const W = await durableWorld(t, { people: 2 });
  const jPath = join(W.dir, 'journal.log'), sPath = join(W.dir, 'sths.log');
  const oldJ = await readFile(jPath), oldS = await readFile(sPath);
  await W.send(W.people[0], 'act', { kind: 'test.write', commit: W.c() });
  const anchor = W.log.sth(); await W.log.close();
  const j = (await readFile(jPath)).toString(), s = (await readFile(sPath)).toString(), lines = j.trimEnd().split('\n');
  const refuse = async (journal, sths, expect, label) => {
    await writeFile(jPath, journal); await writeFile(sPath, sths);
    await assert.rejects(DurableWitness.open(W.dir, { clock: W.clock }), e => { assert.match(e.code, expect, `${label}: ${e.code} ${e.message}`); return true; }, label);
  };
  const mid = Math.floor(j.length / 2);
  await refuse(j.slice(0, mid) + (j[mid] === 'a' ? 'b' : 'a') + j.slice(mid + 1), s, /JOURNAL_CORRUPT|HISTORY_MISMATCH/, '한 글자 변조');
  await refuse([...lines.slice(0, 2), ...lines.slice(3)].join('\n') + '\n', s, /JOURNAL_CORRUPT|HISTORY_MISMATCH|ROLLED_BACK/, '줄 삭제');
  await refuse([lines[1], lines[0], ...lines.slice(2)].join('\n') + '\n', s, /JOURNAL_CORRUPT|HISTORY_MISMATCH/, '줄 순서');
  await refuse(j + lines[lines.length - 1] + '\n', s, /JOURNAL_CORRUPT/, '줄 중복');
  await refuse(j + '\0\0\0\n', s, /JOURNAL_CORRUPT/, '완성된 쓰레기 줄');
  await refuse(j, s.replace('"size":1,', '"size":2,'), /STH_FILE/, '요약값 변조');
  await refuse(j, '', /NO_SIGNED_HEAD/, '요약값 파일 비움');
  await refuse(oldJ.toString(), s, /ROLLED_BACK/, '사건 파일만 되감기');
  // 두 파일을 함께 옛 시점으로: 장부 안의 정보만으로는 알 수 없다 (알려진 한계)
  await writeFile(jPath, oldJ); await writeFile(sPath, oldS);
  await assert.rejects(DurableWitness.open(W.dir, { clock: W.clock, anchors: [anchor] }), code('LEDGER_ROLLED_BACK'));
  const w = await DurableWitness.open(W.dir, { clock: W.clock }); await w.close();
  await writeFile(jPath, j); await writeFile(sPath, s);
  const ok = await DurableWitness.open(W.dir, { clock: W.clock, anchors: [anchor] }); await ok.close();
  await writeFile(join(W.dir, 'log.key'), '11'.repeat(32) + '\n');
  await assert.rejects(DurableWitness.open(W.dir), code('WRONG_LOG_KEY'));
});

for (const which of ['journal.log', 'sths.log']) {
  test(`${which} 저장 실패: 영수증을 내보내지 않고 멈추며, 다시 켜면 일관된다`, async t => {
    const W = await durableWorld(t, { people: 2 });
    let broken = false, fatal = null;
    await W.reopen({ onFatal: e => { fatal = e; }, openFile: async path => { const f = await AppendFile.open(path); const real = f.append.bind(f); f.append = async x => { if (broken && path.endsWith(which)) throw new Error('disk full'); return real(x); }; return f; } });
    const before = W.log.sth(), wires = [await act(W, W.people[0]), await act(W, W.people[1])];
    broken = true;
    const res = await Promise.allSettled(wires.map(w => W.log.submit(w)));
    assert.deepEqual(res.map(r => r.reason?.code), ['UNAVAILABLE', 'UNAVAILABLE']);
    assert.ok(fatal);
    assert.throws(() => W.log.sth(), code('UNAVAILABLE')); await assert.rejects(W.log.submit(wires[0]), code('UNAVAILABLE'));
    await W.reopen();
    assert.ok(await checkGrowth(before, W.log.sth(), await W.log.consistency(before.size), W.logKey.pub));
    for (const w of wires) assert.ok(await checkReceipt(w, await W.log.submit(w), W.logKey.pub));
    assert.equal(W.log.sth().size, before.size + 2);
    assert.deepEqual((await fullAudit(W)).failures, []);
  });
}

test('디스크 저장이 끝나기 전에는 영수증도 새 요약값도 보이지 않는다', async t => {
  const W = await durableWorld(t, { people: 1 });
  const gates = []; let hold = false;
  await W.reopen({ openFile: async path => { const f = await AppendFile.open(path); const real = f.append.bind(f); f.append = async x => { await real(x); if (hold) await new Promise(r => gates.push({ path, r })); }; return f; } });
  const before = W.log.sth(), wire = await act(W, W.people[0]); hold = true;
  let done = null; const sub = W.log.submit(wire).then(r => (done = r));
  for (const file of ['journal.log', 'sths.log']) {
    while (!gates.length) await new Promise(r => setTimeout(r, 2));
    assert.ok(gates[0].path.endsWith(file), '저장 순서');
    assert.equal(done, null); assert.equal(W.log.sth().sig, before.sig);
    assert.throws(() => assert.equal(W.log.leafHashes(before.size, 1).length, 1));
    const { eventId } = await import('../lib/event.js');
    await assert.rejects(W.log.receipt(await eventId(JSON.parse(wire).u)), code('NOT_FOUND'));
    gates.shift().r();
  }
  hold = false; await sub; assert.equal(W.log.sth().size, before.size + 1);
});

test('다시 켤 때는 사건 파일을 디스크에 확정한 다음에야 시작 요약값에 서명한다', async t => {
  const W = await durableWorld(t, { people: 1 }); const order = [];
  await W.reopen({ openFile: async path => { const f = await AppendFile.open(path); const real = f.append.bind(f); f.append = async x => { await real(x); order.push(`${path.endsWith('journal.log') ? 'journal' : 'sth'}:${x.length ? 'data' : 'sync'}`); }; return f; } });
  assert.deepEqual(order, ['journal:sync', 'sth:data']);
});

test('시계가 뒤로 가도 장부의 시각은 뒤로 가지 않고, 새 사건 없이도 요약값을 새로 서명한다', async t => {
  const W = await durableWorld(t, { people: 1 });
  W.now += 100000; const h1 = await W.log.heartbeat();
  W.now -= 3600000; await W.reopen();
  assert.ok(W.log.sth().time >= h1.time);
  W.now += 7200000; const h2 = await W.log.heartbeat(); assert.equal(h2.size, h1.size); assert.ok(h2.time > h1.time);
  assert.deepEqual((await fullAudit(W)).failures, []);
});

test('발행 신원은 발행 전에 한 번만, 장부는 빈 폴더에만 만든다', async t => {
  const W = await durableWorld(t, { people: 1 });
  await W.log.close();
  await assert.rejects(setIssuer(W.dir, W.people[0].who), code('ISSUER_NOT_SERVICE'));
  await assert.rejects(setIssuer(W.dir, W.bank.who), code('ISSUER_ALREADY_SET'));
  await assert.rejects(initLedger(W.dir, { net: 'x', log: 'x', attester: W.attester.pub, rpId: 'x', origins: [] }), code('DIR_NOT_EMPTY'));
  W.log = await DurableWitness.open(W.dir, { clock: W.clock });
});

test('명령줄: check 와 export → 독립 검사기(verify.js) 통과', async t => {
  const W = await durableWorld(t, { live: true, people: 2 }); await W.log.close();
  const out = await mkdtemp(join(tmpdir(), 'oh2-out-'));
  const run = (...a) => execFileSync(process.execPath, a, { encoding: 'utf8' });
  assert.equal(JSON.parse(run(CLI, 'check', W.dir)).ok, true);
  for (const full of [[], ['--full']]) {
    run(CLI, 'export', W.dir, join(out, 'b.json'), join(out, 't.json'), ...full);
    assert.match(run(fileURLToPath(new URL('../verify.js', import.meta.url)), join(out, 'b.json'), join(out, 't.json')), /"ok": ?true|통과/);
    if (!full.length) assert.ok(!(await readFile(join(out, 'b.json'), 'utf8')).includes('commit'), '공개용 묶음에 사건 원문 없음');
  }
  W.log = await DurableWitness.open(W.dir);
});
