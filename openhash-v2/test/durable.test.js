import test from 'node:test'; import assert from 'node:assert/strict';
import { readFile, writeFile, copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { durableWorld, startServer, CLI } from './server-helpers.js';
import { DurableLedger, exportBundle, initLedger, setIssuer } from '../server/durable.js';
import { AppendFile } from '../server/files.js';
import { checkReceipt, checkTxReceipt, checkGrowth, isSplitViewEvidence } from '../lib/ledger.js';
import { record, verifyUserLedger, newUserLedger, fetchRequest } from '../lib/userchain.js';
import { DOMAIN } from '../lib/event.js';
import { B } from './helpers.js';
import { audit } from '../lib/audit.js';

/** 등록부 사건 전송 문자열 (새 기기 추가) */
const reg = async (W, p) => { const d = await B.keyFromSeed(crypto.getRandomValues(new Uint8Array(32))); return W.wire(p, 'device.add', { device: d.pub, pop: await B.sign(DOMAIN.device, { who: p.who, device: d.pub, by: p.dev.pub }, d) }); };
const advance = (p, r) => { p.seq++; p.prev = r.id; };
const proofs = async (log, from) => ({ tx: await log.consistency(from.size), reg: await log.consistency(from.reg_size, undefined, 'reg') });
const take = async (W, r, ...people) => { for (const p of people) p.book = await record(p.book, r, W.logKey.pub); };
const journalKeys = leaves => { const regs = [], txs = []; for (const l of leaves) { const x = JSON.parse(l); if (x.tx) for (const s of [x.tx.b.A, x.tx.b.B]) txs.push(`${s.who}|${s.seq}`); else regs.push(`${x.e.u.who}|${x.e.u.device}|${x.e.u.seq}`); } return { regs, txs }; };
const unique = (a, label) => assert.equal(new Set(a).size, a.length, label);
const code = c => e => e.code === c;
const fullAudit = async (W, extra = {}) => { const x = await exportBundle(W.dir, { full: true }); return audit({ ...x.bundle, ...extra, sths: [...x.bundle.sths, ...(extra.sths || [])] }, x.trust); };

test('껐다 켜도 장부·잔액·확인서가 그대로이고, 같은 문자열을 다시 보내면 같은 확인서를 돌려준다', async t => {
  const W = await durableWorld(t, { people: 3 });
  const [a, b] = W.people; await W.pay(a, b, 30);
  const wire = await W.txWire(a, b, 'gdc.transfer', 5), r = await W.log.submitTx(wire);
  const regWire = await reg(W, a), rr = await W.log.submit(regWire); advance(a, rr);
  const before = W.log.sth(), bal = W.bal(a), head = W.log.state.accounts.get(a.who).head;
  await W.reopen();
  assert.deepEqual([W.log.sth().root, W.log.sth().reg_root, W.log.sth().size, W.log.sth().reg_size], [before.root, before.reg_root, before.size, before.reg_size]);
  assert.equal(W.bal(a), bal); assert.equal(W.log.state.accounts.get(a.who).head, head);
  const again = await W.log.submitTx(wire);
  assert.equal(again.duplicate, true); assert.equal(again.index, r.index); assert.deepEqual(again.core, r.core);
  const regAgain = await W.log.submit(regWire);
  assert.equal(regAgain.duplicate, true); assert.equal(regAgain.index, rr.index); assert.equal(regAgain.who, a.who);
  assert.deepEqual([W.log.sth().size, W.log.sth().reg_size], [before.size, before.reg_size]);
  assert.ok(await checkTxReceipt(again, W.logKey.pub)); assert.ok(await checkReceipt(regWire, regAgain, W.logKey.pub));
  assert.ok(await checkGrowth(r.sth, W.log.sth(), await proofs(W.log, r.sth), W.logKey.pub));
  await take(W, again, a, b); await W.pay(a, b, 1);
  assert.deepEqual((await fullAudit(W, { receipts: [r, { wire: regWire, receipt: rr }] })).failures, []);
});

test('같은 거래 번호를 다른 전송 문자열(다른 패스키 확인값)로 다시 보내면 확인서를 내주지 않는다', async t => {
  const W = await durableWorld(t, { people: 2 }); const [a, b] = W.people;
  const body = W.draft(a, b, 'gdc.transfer', 1), x = await W.signed(a, b, body), y = await W.signed(a, b, body);
  assert.notEqual(x, y); await W.log.submitTx(x);
  await assert.rejects(W.log.submitTx(y), code('DUPLICATE_ID'));
});

test('확인서 다시 받기: 당사자의 지금 기기 서명이 있어야 하고, 받은 순서대로 기록하면 서버와 같은 머리값이 된다', async t => {
  const W = await durableWorld(t, { people: 3 }); const [a, b, c] = W.people, start = a.book;
  const missed = [];
  for (let i = 0; i < 3; i++) { const r = await W.log.submitTx(await W.txWire(a, b, 'gdc.transfer', 1)); missed.push(r); await take(W, r, a, b); }
  await W.pay(c, b, 1);                                             // a 와 무관한 거래
  const q = (over = {}, key = a.dev) => fetchRequest({ net: 'navi-test', log: W.log.meta.log, who: a.who, from_seq: start.seq, time: W.now, ...over }, key);
  const got = await W.log.fetch(await q());
  assert.deepEqual(got.receipts.map(r => r.txid), missed.map(r => r.txid), '내 것만, 순서대로');
  let book = start; for (const r of got.receipts) book = await record(book, r, W.logKey.pub);
  assert.equal(book.head, W.log.state.accounts.get(a.who).head); await verifyUserLedger(book, W.logKey.pub);
  const all = await W.log.fetch(await q({ from_seq: 0 })); let fresh = newUserLedger(a.who, [a.dev.pub]);       // 백업을 잃은 경우: 처음부터
  for (const r of all.receipts) fresh = await record(fresh, r, W.logKey.pub); assert.equal(fresh.head, book.head);
  assert.equal((await W.log.fetch(await q({ from_seq: 99 }))).receipts.length, 0);
  await assert.rejects(W.log.fetch(await q({}, b.dev)), code('DEVICE_NOT_AUTHORIZED'));            // 남의 기기
  const forged = JSON.parse(await q()); forged.q.from_seq = 0;
  await assert.rejects(W.log.fetch(B.canon(forged)), code('BAD_SIG'));
  await assert.rejects(W.log.fetch(await q({ time: W.now - 6 * 60000 })), code('FETCH_STALE'));
  await assert.rejects(W.log.fetch(await q({ log: 'KR.JEJU.JEJU-SI.AEWOL' })), code('WRONG_LOG'));
  await assert.rejects(W.log.fetch(await q({ net: 'navi-main' })), code('WRONG_NET'));
  await assert.rejects(W.log.fetch(B.canon({ who: a.who })), code('SCHEMA'));
});

test('동시에 300건: 같은 전송은 한 자리, 이중 지출은 하나만, 순번 중복 없음', async t => {
  const W = await durableWorld(t, { people: 40, fund: 100 });
  const base = W.log.sth().size, jobs = [];
  for (let i = 0; i < 20; i++) {
    const p = W.people[2 * i], q = W.people[2 * i + 1];
    const x = await W.txWire(p, q, 'gdc.transfer', 100);
    const y = await W.txWire(p, W.people[(2 * i + 2) % 40], 'gdc.transfer', 100);
    jobs.push(x, y);                       // 이중 지출 한 쌍
    for (let k = 0; k < 13; k++) jobs.push(x); // 같은 전송의 반복
  }
  const results = await Promise.allSettled(jobs.map(w => W.log.submitTx(w)));
  const ok = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  const fresh = ok.filter(r => !r.duplicate);
  assert.equal(W.log.sth().size, base + fresh.length);
  assert.equal(new Set(ok.map(r => r.index)).size, fresh.length);
  assert.ok(fresh.length >= 1 && fresh.length <= 20);
  for (const r of results.filter(r => r.status === 'rejected')) assert.equal(r.reason.code, 'STALE_HEAD');
  assert.equal(W.people.reduce((n, p) => n + W.bal(p), 0), 4000);
  const rep = await fullAudit(W); assert.deepEqual(rep.failures.slice(0, 3), []);
  const { regs, txs } = journalKeys((await exportBundle(W.dir, { full: true })).bundle.leaves);
  unique(regs, '등록부 순번 중복'); unique(txs, '이용자 장부 순번 중복');
});

test('서버 프로세스를 접수 도중에 12번 강제 종료해도 장부는 이어지고, 응답한 기록은 모두 남는다', { timeout: 240000 }, async t => {
  const W = await durableWorld(t, { live: true, people: 8, fund: 1000 });
  await W.log.close();
  // 두 사람씩 짝을 지어 서로에게 보낸다 (한 짝의 거래는 한 번에 하나)
  const pairs = []; for (let i = 0; i < W.people.length; i += 2) pairs.push([W.people[i], W.people[i + 1]]);
  const acked = new Map(), heads = [], pending = new Map();
  let kills = 0, resent = 0, resentCommitted = 0;
  const post = async (url, path, wire) => { const res = await fetch(`${url}${path}`, { method: 'POST', body: wire }); return { status: res.status, body: await res.json() }; };
  const drive = async (url, pair, n, stop) => {
    while (!stop.dead && n.count < n.limit) {
      let job = pending.get(pair);
      if (!job) {
        W.now = Date.now();
        const [x, y] = Math.random() < 0.5 ? pair : [pair[1], pair[0]];
        const isTx = Math.random() < 0.7;
        const wire = isTx ? await (x.book.balance > 0 ? W.txWire(x, y, 'gdc.transfer', 1) : W.txWire(x, y, 'agreement', 0)) : await reg(W, x);
        pending.set(pair, job = { wire, isTx, by: x });
      } else { resent++; }
      let r; try { r = await post(url, job.isTx ? '/v2/tx' : '/v2/events', job.wire); } catch { return; }   // 연결이 끊김: 결과를 모른다 → 다음에 같은 문자열을 다시 보낸다
      assert.equal(r.status, 200, JSON.stringify(r.body));
      if (r.body.duplicate) resentCommitted++;
      if (job.isTx) { assert.ok(await checkTxReceipt(r.body, W.logKey.pub)); await take(W, r.body, ...pair); }
      else { assert.ok(await checkReceipt(job.wire, r.body, W.logKey.pub)); advance(job.by, r.body); }
      acked.set(job.isTx ? r.body.txid : r.body.id, { wire: job.wire, receipt: r.body, isTx: job.isTx }); heads.push(r.body.sth);
      pending.delete(pair); n.count++;
    }
  };
  for (let round = 0; round < 12; round++) {
    const s = startServer(W.dir), { url } = await s.ready, stop = { dead: false }, n = { count: 0, limit: 400 };
    heads.push(await (await fetch(`${url}/v2/sth`)).json());
    const load = pairs.map(p => drive(url, p, n, stop));
    await new Promise(r => setTimeout(r, 40 + Math.random() * 260));
    s.child.kill('SIGKILL'); stop.dead = true; kills++;
    await s.exited; await Promise.all(load);
  }
  // 마지막: 켜서 남은 전송을 모두 확정하고 일관성 증명을 API 로 받아 확인
  const s = startServer(W.dir), { url } = await s.ready;
  for (const p of pairs) if (pending.has(p)) await drive(url, p, { count: 0, limit: 1 }, { dead: false });
  const final = await (await fetch(`${url}/v2/sth`)).json();
  const distinct = [...new Map(heads.map(h => [h.sig, h])).values()];
  for (const h of distinct) {
    const tx = await (await fetch(`${url}/v2/consistency?from=${h.size}&to=${final.size}`)).json();
    const rg = await (await fetch(`${url}/v2/consistency?tree=reg&from=${h.reg_size}&to=${final.reg_size}`)).json();
    assert.ok(await checkGrowth(h, final, { tx: tx.proof, reg: rg.proof }, W.logKey.pub), `일관성 ${h.size}/${h.reg_size}`);
  }
  const bySize = new Map();
  for (const h of distinct) { const k = `${h.size}:${h.reg_size}`, o = bySize.get(k); if (o) assert.ok(!(await isSplitViewEvidence(o, h, W.logKey.pub))); else bySize.set(k, h); }
  s.child.kill('SIGKILL'); await s.exited;
  W.log = await DurableLedger.open(W.dir);

  const x = await exportBundle(W.dir, { full: true });
  const { regs, txs } = journalKeys(x.bundle.leaves); unique(regs, '등록부 순번 중복'); unique(txs, '이용자 장부 순번 중복');
  unique(x.bundle.leaf_hashes, '거래 잎 중복');
  for (const [id, { receipt }] of acked) assert.equal(W.log.index.get(id)?.index, receipt.index, '응답한 기록이 사라짐');
  for (const p of W.people) { assert.equal(W.log.state.accounts.get(p.who).head, p.book.head); await verifyUserLedger(p.book, W.logKey.pub); }
  const sample = [...acked.values()].filter((_, i) => i % Math.ceil(acked.size / 60) === 0).map(v => v.isTx ? v.receipt : { wire: v.wire, receipt: v.receipt });
  const rep = await audit({ ...x.bundle, receipts: sample, sths: [...x.bundle.sths, ...bySize.values()] }, x.trust);
  assert.deepEqual(rep.failures.slice(0, 3), []);
  t.diagnostic(`강제 종료 ${kills + 1}회, 응답 받은 접수 ${acked.size}건, 거래 ${final.size}건·등록부 ${final.reg_size}건, 재전송 ${resent}건(그중 이미 기록돼 있던 것 ${resentCommitted}건), 확인한 요약값 ${distinct.length}개`);
  assert.ok(acked.size > 50);
});

test('기록자는 하나뿐: 같은 장부를 두 번 열 수 없고, 주인이 강제 종료되면 잠금이 풀린다', async t => {
  const W = await durableWorld(t, { live: true });
  await assert.rejects(DurableLedger.open(W.dir), code('LEDGER_LOCKED'));
  await W.log.close();
  const s = startServer(W.dir); await s.ready;
  await assert.rejects(DurableLedger.open(W.dir), code('LEDGER_LOCKED'));
  const second = startServer(W.dir); await assert.rejects(second.ready, /LEDGER_LOCKED/);
  s.child.kill('SIGKILL'); await s.exited;
  W.log = await DurableLedger.open(W.dir);
});

test('저장 순서의 어느 지점에서 끊겨도: 서명한 기록 이전이면 거부, 이후면 복구', async t => {
  const W = await durableWorld(t, { people: 4 });
  const jPath = join(W.dir, 'journal.log'), sPath = join(W.dir, 'sths.log');
  const j0 = await readFile(jPath), s0 = await readFile(sPath), size0 = W.log.sth().size + W.log.sth().reg_size;
  const [p, q, r2] = W.people;
  const wires = [[await W.txWire(p, q, 'gdc.transfer', 1), 'submitTx'], [await reg(W, r2), 'submit']];
  const rs = await Promise.all(wires.map(([w, f]) => W.log[f](w)));       // 한 묶음 또는 두 묶음
  await W.log.close();
  const j1 = await readFile(jPath);
  // (가) 사건 파일을 쓰는 도중: 새 요약값은 아직 없다
  let recovered = 0;
  for (let cut = j0.length; cut <= j1.length; cut += (cut > j0.length + 3 && cut < j1.length - 40 ? 37 : 1)) {
    await writeFile(jPath, j1.subarray(0, cut)); await writeFile(sPath, s0);
    const w = await DurableLedger.open(W.dir, { clock: W.clock });
    const complete = j1.subarray(0, cut).toString().split('\n').length - 1;
    assert.equal(w.sth().size + w.sth().reg_size, complete, `cut ${cut}`);
    for (const [i, [wire, f]] of wires.entries()) { const r = await w[f](wire); assert.equal(r.index, rs[i].index); }
    await w.close(); recovered++;
    assert.deepEqual((await fullAudit(W)).failures, []);
  }
  assert.ok(recovered > 20);
  // (나) 요약값을 쓰는 도중에 끊긴 꼬리
  await writeFile(jPath, j1); await writeFile(sPath, Buffer.concat([s0, Buffer.from('{"log":"KR.JE')]));
  let w = await DurableLedger.open(W.dir, { clock: W.clock }); assert.equal(w.repaired.sths, true); assert.equal(w.sth().size + w.sth().reg_size, size0 + 2); await w.close();
  // (다) 서명한 크기보다 짧은 사건 파일은 어떤 길이든 거부, 파일도 건드리지 않는다
  const sNow = await readFile(sPath);
  for (const cut of [0, j0.length, j1.length - 1]) {
    await writeFile(jPath, j1.subarray(0, cut));
    await assert.rejects(DurableLedger.open(W.dir), e => ['LEDGER_ROLLED_BACK'].includes(e.code), `cut ${cut}`);
    assert.equal((await readFile(jPath)).length, cut); assert.ok((await readFile(sPath)).equals(sNow));
  }
  await writeFile(jPath, j1);
});

test('손상·바꿔치기·되감기는 켜지 않는다 (디스크 전체 되감기는 바깥 요약값이 있어야 잡힌다)', async t => {
  const W = await durableWorld(t, { people: 2 });
  const jPath = join(W.dir, 'journal.log'), sPath = join(W.dir, 'sths.log');
  const oldJ = await readFile(jPath), oldS = await readFile(sPath);
  await W.pay(W.people[0], W.people[1], 1);
  const anchor = W.log.sth(); await W.log.close();
  const j = (await readFile(jPath)).toString(), s = (await readFile(sPath)).toString(), lines = j.trimEnd().split('\n');
  const refuse = async (journal, sths, expect, label) => {
    await writeFile(jPath, journal); await writeFile(sPath, sths);
    await assert.rejects(DurableLedger.open(W.dir, { clock: W.clock }), e => { assert.match(e.code, expect, `${label}: ${e.code} ${e.message}`); return true; }, label);
  };
  const mid = Math.floor(j.length / 2);
  await refuse(j.slice(0, mid) + (j[mid] === 'a' ? 'b' : 'a') + j.slice(mid + 1), s, /JOURNAL_CORRUPT|HISTORY_MISMATCH/, '한 글자 변조');
  await refuse([...lines.slice(0, 2), ...lines.slice(3)].join('\n') + '\n', s, /JOURNAL_CORRUPT|HISTORY_MISMATCH|ROLLED_BACK/, '줄 삭제');
  await refuse([lines[1], lines[0], ...lines.slice(2)].join('\n') + '\n', s, /JOURNAL_CORRUPT|HISTORY_MISMATCH/, '줄 순서');
  await refuse(j + lines[lines.length - 1] + '\n', s, /JOURNAL_CORRUPT/, '줄 중복');
  await refuse(j + '\0\0\0\n', s, /JOURNAL_CORRUPT/, '완성된 쓰레기 줄');
  await refuse(j, s.replace('"size":1,', '"size":2,'), /STH_FILE/, '요약값 변조');
  // 서버 열쇠로 서명한 (거래 수, 등록부 수) 짝이 이 장부의 순서에 없는 경우
  const { sthBody } = await import('../lib/ledger.js'), { sign, keyFromSeed, unhex } = B;
  const key = await keyFromSeed(unhex((await readFile(join(W.dir, 'log.key'), 'utf8')).trim()));
  const heads = s.trimEnd().split('\n').map(l => JSON.parse(l));
  const early = heads.find(h => h.size === 0 && h.reg_size === 2), late = heads.at(-1);      // 거래 0건일 때의 거래 나무와 마지막 등록부 나무를 섞음
  const mixed = sthBody({ ...early, reg_size: late.reg_size, reg_root: late.reg_root, time: late.time });
  const impossible = { ...mixed, sig: await sign(DOMAIN.sth, mixed, key) };
  await refuse(j, s + B.canon(impossible) + '\n', /STH_FILE_ORDER/, '크기가 줄어든 요약값');
  await writeFile(jPath, j); await writeFile(sPath, s);
  await assert.rejects(DurableLedger.open(W.dir, { clock: W.clock, anchors: [impossible] }), e => { assert.equal(e.code, 'HISTORY_MISMATCH', e.message); assert.match(e.message, /순서에 없습니다/); return true; });
  await refuse(j, '', /NO_SIGNED_HEAD/, '요약값 파일 비움');
  await refuse(oldJ.toString(), s, /ROLLED_BACK/, '사건 파일만 되감기');
  // 두 파일을 함께 옛 시점으로: 장부 안의 정보만으로는 알 수 없다 (알려진 한계)
  await writeFile(jPath, oldJ); await writeFile(sPath, oldS);
  await assert.rejects(DurableLedger.open(W.dir, { clock: W.clock, anchors: [anchor] }), code('LEDGER_ROLLED_BACK'));
  const w = await DurableLedger.open(W.dir, { clock: W.clock }); await w.close();
  await writeFile(jPath, j); await writeFile(sPath, s);
  const ok = await DurableLedger.open(W.dir, { clock: W.clock, anchors: [anchor] }); await ok.close();
  await writeFile(join(W.dir, 'log.key'), '11'.repeat(32) + '\n');
  await assert.rejects(DurableLedger.open(W.dir), code('WRONG_LOG_KEY'));
});

for (const which of ['journal.log', 'sths.log']) {
  test(`${which} 저장 실패: 확인서를 내보내지 않고 멈추며, 다시 켜면 일관된다`, async t => {
    const W = await durableWorld(t, { people: 4 });
    let broken = false, fatal = null;
    await W.reopen({ onFatal: e => { fatal = e; }, openFile: async path => { const f = await AppendFile.open(path); const real = f.append.bind(f); f.append = async x => { if (broken && path.endsWith(which)) throw new Error('disk full'); return real(x); }; return f; } });
    const [a, b, c, d] = W.people, before = W.log.sth();
    const wires = [await W.txWire(a, b, 'gdc.transfer', 1), await W.txWire(c, d, 'gdc.transfer', 1)];
    broken = true;
    const res = await Promise.allSettled(wires.map(w => W.log.submitTx(w)));
    assert.deepEqual(res.map(r => r.reason?.code), ['UNAVAILABLE', 'UNAVAILABLE']);
    assert.ok(fatal);
    assert.throws(() => W.log.sth(), code('UNAVAILABLE')); await assert.rejects(W.log.submitTx(wires[0]), code('UNAVAILABLE'));
    await assert.rejects(W.log.fetch(await fetchRequest({ net: 'navi-test', log: before.log, who: a.who, from_seq: 0, time: W.now }, a.dev)), code('UNAVAILABLE'));
    await W.reopen();
    assert.ok(await checkGrowth(before, W.log.sth(), await proofs(W.log, before), W.logKey.pub));
    for (const w of wires) assert.ok(await checkTxReceipt(await W.log.submitTx(w), W.logKey.pub));
    assert.equal(W.log.sth().size, before.size + 2);
    assert.deepEqual((await fullAudit(W)).failures, []);
  });
}

test('디스크 저장이 끝나기 전에는 확인서도 새 요약값도 보이지 않는다 (당사자의 다시 받기 포함)', async t => {
  const W = await durableWorld(t, { people: 2 });
  const gates = []; let hold = false;
  await W.reopen({ openFile: async path => { const f = await AppendFile.open(path); const real = f.append.bind(f); f.append = async x => { await real(x); if (hold) await new Promise(r => gates.push({ path, r })); }; return f; } });
  const [a, b] = W.people, before = W.log.sth(), body = W.draft(a, b, 'gdc.transfer', 1), wire = await W.signed(a, b, body); hold = true;
  const { txId } = await import('../lib/tx.js');
  let done = null; const sub = W.log.submitTx(wire).then(r => (done = r));
  for (const file of ['journal.log', 'sths.log']) {
    while (!gates.length) await new Promise(r => setTimeout(r, 2));
    assert.ok(gates[0].path.endsWith(file), '저장 순서');
    assert.equal(done, null); assert.equal(W.log.sth().sig, before.sig);
    assert.equal(W.log.leafHashes(before.size, 1).length, 0);
    await assert.rejects(W.log.receipt(await txId(body)), code('NOT_FOUND'));
    const got = await W.log.fetch(await fetchRequest({ net: 'navi-test', log: before.log, who: a.who, from_seq: a.book.seq, time: W.now }, a.dev));
    assert.equal(got.receipts.length, 0);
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
  W.now += 7200000; const h2 = await W.log.heartbeat(); assert.deepEqual([h2.size, h2.reg_size], [h1.size, h1.reg_size]); assert.ok(h2.time > h1.time);
  assert.deepEqual((await fullAudit(W)).failures, []);
});

test('발행 신원은 발행 전에 한 번만, 장부는 빈 폴더에만 만든다', async t => {
  const W = await durableWorld(t, { people: 1 });
  await W.log.close();
  await assert.rejects(setIssuer(W.dir, W.people[0].who), code('ISSUER_NOT_SERVICE'));
  await assert.rejects(setIssuer(W.dir, W.bank.who), code('ISSUER_ALREADY_SET'));
  await assert.rejects(initLedger(W.dir, { net: 'x', log: 'x', attester: W.attester.pub, rpId: 'x', origins: [] }), code('DIR_NOT_EMPTY'));
  W.log = await DurableLedger.open(W.dir, { clock: W.clock });
});

test('명령줄: check 와 export → 독립 검사기(verify.js) 통과', async t => {
  const W = await durableWorld(t, { live: true, people: 2 }); await W.log.close();
  const out = await mkdtemp(join(tmpdir(), 'oh2-out-'));
  const run = (...a) => execFileSync(process.execPath, a, { encoding: 'utf8' });
  assert.equal(JSON.parse(run(CLI, 'check', W.dir)).ok, true);
  for (const full of [[], ['--full']]) {
    run(CLI, 'export', W.dir, join(out, 'b.json'), join(out, 't.json'), ...full);
    assert.match(run(fileURLToPath(new URL('../verify.js', import.meta.url)), join(out, 'b.json'), join(out, 't.json')), /"ok": ?true|통과/);
    if (!full.length) assert.ok(!/commit|amount|"who"/.test(await readFile(join(out, 'b.json'), 'utf8')), '공개용 묶음에 거래·사건 원문 없음');
  }
  W.log = await DurableLedger.open(W.dir);
});
