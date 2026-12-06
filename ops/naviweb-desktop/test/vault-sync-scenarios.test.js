/* PDV 변경 기록 동기화 — 무작위 시나리오 시험(사고 실험을 코드로): 기기 3대가 오프라인·재시작·동시 수정·삭제·정리를 섞어 겪은 뒤 모두 같은 상태로 모이는가.
 * 실행: node test/vault-sync-scenarios.test.js [시나리오 수=300] [시작 seed=1]   (실제 서버 처리기 + 요청당 저장소 호출 횟수 한도 모의) */
'use strict';
const assert = require('assert');
const { pathToFileURL } = require('url');
const path = require('path');
const { createVault } = require('../src/site-vault.js');
const { createSync } = require('../src/vault-sync.js');

const N = Number(process.argv[2]) || 300, SEED0 = Number(process.argv[3]) || 1, SNAPMODE = process.argv[4] === 'snap';   // snap: 스냅샷·정리를 자주 일으키고 늦게 합류하는 기기를 넣는다
const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const HOSTS = ['gov.kr', 'hometax.go.kr', 'bank.kr', 'nhis.or.kr', 'edu.go.kr', 'police.go.kr'], USERS = ['hong', 'kim', 'lee'], KP = ['bank.kr', 'nhis.or.kr', 'pay.kr'];

async function run(seed, H) {
  const R = rng(seed), pick = (a) => a[Math.floor(R() * a.length)], log = [];
  let clock = 10000;
  // 서버: 실제 처리기 + 한 요청(append/since/…)이 쓰는 저장소 호출 수를 센다(워커의 외부 호출 한도 모의)
  const m = new Map(), k = (g, n) => g + '\u0000' + n; let calls = 0, maxCalls = 0;
  const cnt = (f) => async (...a) => { calls++; return f(...a); };
  const store = { get: cnt(async (g, n) => m.get(k(g, n)) || null), put: cnt(async (g, n, v) => { m.set(k(g, n), JSON.parse(JSON.stringify(v))); }), list: cnt(async (g, p) => [...m.keys()].filter((x) => x.startsWith(g + '\u0000')).map((x) => x.split('\u0000')[1]).filter((n) => n.startsWith(p))), remove: cnt(async (g, n) => { m.delete(k(g, n)); }), count: cnt(async (g) => [...m.keys()].filter((x) => x.startsWith(g + '\u0000') && !x.includes('slog-')).length) };
  // 실제 PocketBase 저장소처럼 변경 기록 전용 조회는 각각 요청 1회
  const slogs = (g) => [...m.keys()].filter((x) => x.startsWith(g + '\u0000')).map((x) => x.split('\u0000')[1]).filter((n) => /^pdv\/slog-/.test(n)).sort();
  store.logHead = cnt(async (g) => { const a = slogs(g); return a.length ? Number(/slog-(\d{10})/.exec(a[a.length - 1])[1]) : 0; });
  store.logFind = cnt(async (g, nonce) => slogs(g).find((n) => n.endsWith('-' + nonce + '.bin')) || null);
  store.logCount = cnt(async (g) => slogs(g).length);
  store.logRows = cnt(async (g, from, limit) => slogs(g).filter((n) => Number(/slog-(\d{10})/.exec(n)[1]) >= from).slice(0, limit).map((n) => ({ name: n, data: m.get(k(g, n)).data, ts: m.get(k(g, n)).ts })));
  const srv = H.makePdvBackupServer({ store, now: () => clock, auth: async () => ({ ok: true, guid: 'usr1' }) });
  const b64 = (u8) => Buffer.from(u8).toString('base64'), unb = (s) => new Uint8Array(Buffer.from(s, 'base64'));
  const mkAdapter = (dev) => {
    const call = async (op, body) => {
      if (!dev.online) throw Object.assign(new Error('offline'), { code: 'OFFLINE' });
      if (!dev.final && R() < 0.04) throw Object.assign(new Error('flaky'), { code: 'FLAKY' });          // 가끔 요청이 실패한다
      calls = 0; const r = await srv[op](body); maxCalls = Math.max(maxCalls, calls);
      if (!dev.final && R() < 0.05 && op === 'append') throw Object.assign(new Error('응답 유실'), { code: 'LOST' });   // 서버는 처리했는데 응답이 사라짐 → 재시도해도 중복되면 안 된다
      if (r.status >= 400) throw Object.assign(new Error(r.json.message), { code: r.json.code, status: r.status }); return r.json;
    };
    return { put: async (n, b) => { await call('put', { name: n, data: b64(b) }); }, get: async (n) => unb((await call('get', { name: n })).data), list: async (p) => (await call('list', { prefix: p })).names, remove: async (n) => { await call('remove', { name: n }); },
      append: async (b, nonce) => call('append', { nonce, data: b64(b) }), since: async (seq) => { const j = await call('since', { seq }); return { head: j.head, more: j.more, entries: j.entries.map((e) => ({ seq: e.seq, name: e.name, bytes: unb(e.data) })) }; } };
  };
  const devs = (SNAPMODE ? ['phone', 'pc', 'tablet', 'pc'] : ['phone', 'pc', 'tablet']).map((kind, i) => {
    const d = { kind, online: true, final: true, vstore: null, st: {}, ks: null, n: 0, tag: kind + i };
    d.boot = () => {   // (재)시작 — 저장된 것(금고 파일·동기화 상태·열쇠)만 남고 메모리는 새로
      const io = { read: () => (d.vstore ? JSON.parse(JSON.stringify(d.vstore)) : null), write: (o) => { d.vstore = JSON.parse(JSON.stringify(o)); }, canEncrypt: () => true, enc: (s) => Buffer.from('E:' + s).toString('base64'), dec: (b) => Buffer.from(b, 'base64').toString().slice(2), now: () => clock, id: () => d.tag + '-' + (++d.n) + '-' + Math.floor(R() * 1e6) };
      d.sync = null; d.v = createVault(io, { onChange: (ev) => d.sync && d.sync.markDirty(ev) });
      d.sync = createSync({ vault: d.v, adapter: mkAdapter(d), device: d.tag.padEnd(12, '0'), kind, state: { get: () => d.st, set: (o) => { d.st = o; } }, keystore: { load: () => d.ks, save: (x) => { d.ks = x; }, clear: () => { d.ks = null; } }, now: () => clock, kdfIterations: 1000, snapEvery: SNAPMODE ? 10 : 0, snapForce: SNAPMODE ? 25 : 0 });
    };
    d.boot(); return d;
  });
  const sig = (d) => { const a = d.v.exportAll(); return JSON.stringify({ items: a.records.map((r) => [r.host, r.username, r.method, r.password || ''].join('|')).sort(), keypad: [...a.keypad].sort() }); };
  const trySync = async (d) => { try { await d.sync.sync(); } catch (e) { if (!/offline|flaky|응답 유실/.test(e.message)) throw e; } };
  // 첫 기기가 복구 암호를 정하고, 나머지는 풀어서 시작
  await devs[0].sync.unlock('scenario recovery phrase'); await devs[0].sync.sync();
  for (const d of devs.slice(1, 3)) { await d.sync.unlock('scenario recovery phrase'); }
  const late = SNAPMODE ? devs[3] : null, lateAt = 10 + Math.floor(R() * 25); let lateIn = false;
  for (const d of devs) d.final = false;   // 여기부터 요청이 가끔 실패한다
  const steps = 25 + Math.floor(R() * 40);
  for (let s = 0; s < steps; s++) {
    if (late && !lateIn && s >= lateAt) { lateIn = true; log.push('late 합류'); late.final = true; await late.sync.unlock('scenario recovery phrase'); late.final = false; }
    const d = pick(late && !lateIn ? devs.slice(0, 3) : devs), x = R(); clock += 1 + Math.floor(R() * 50);
    if (x < 0.22) { const host = pick(HOSTS), u = pick(USERS), pw = 'pw' + Math.floor(R() * 1e5); log.push(`${d.tag} 추가 ${host}/${u}`); d.v.put({ host, username: u, password: pw, label: host }); }
    else if (x < 0.40) { const it = d.v.list().filter((r) => !r.auto); if (it.length) { const t = pick(it); log.push(`${d.tag} 수정 ${t.host}`); d.v.put({ id: t.id, host: t.host, username: t.username, method: t.method, password: t.method === 'password' ? 'pw' + Math.floor(R() * 1e5) : undefined, label: t.label + '.' }); } }
    else if (x < 0.48) { const it = d.v.list().filter((r) => !r.auto); if (it.length) { const t = pick(it); log.push(`${d.tag} 삭제 ${t.host}`); d.v.remove(t.id); } }
    else if (x < 0.54) { const h = pick(KP); log.push(`${d.tag} 키패드 ${h}`); if (R() < 0.7) d.v.markKeypad(h); else d.v.remove('kp:' + h); }
    else if (x < 0.74) { log.push(`${d.tag} 동기화`); await trySync(d); }
    else if (x < 0.84) { d.online = !d.online; log.push(`${d.tag} ${d.online ? '온라인' : '오프라인'}`); }
    else if (x < 0.90) { log.push(`${d.tag} 재시작`); d.boot(); }
    else if (x < 0.94) { const it = d.v.list().filter((r) => !r.auto && r.method === 'password'); if (it.length) { log.push(`${d.tag} 인증방식 변경`); const t = pick(it); d.v.put({ id: t.id, host: t.host, username: t.username, method: 'cert', password: '' }); } }
    else { for (let i = 0; i < 12; i++) d.v.put({ host: 'bulk' + i + '.kr', username: 'b' + (s % 3), password: 'x' + i + s, label: 'b' }); log.push(`${d.tag} 대량 추가`); }
  }
  // 마무리: 모두 온라인(요청 실패 없음) — 돌아가며 동기화한 뒤 같은 상태가 되어야 한다
  if (late && !lateIn) { late.final = true; await late.sync.unlock('scenario recovery phrase'); }
  for (const d of devs) { d.online = true; d.final = true; }
  for (let round = 0; round < 5; round++) for (const d of devs) await d.sync.sync();
  const diff = (a, b) => { const A = JSON.parse(a), B = JSON.parse(b); return '\n차이: 앞에만 ' + JSON.stringify(A.items.filter((x) => !B.items.includes(x))) + ' 뒤에만 ' + JSON.stringify(B.items.filter((x) => !A.items.includes(x))) + ' 키패드 ' + JSON.stringify(A.keypad) + ' vs ' + JSON.stringify(B.keypad); };
  const where = ' [seed ' + seed + '] 순서: ' + log.join(' → ');
  const sigs = devs.map(sig);
  for (const sg of sigs.slice(3)) assert.strictEqual(sg, sigs[0], '늦게 합류한 기기가 다르다' + diff(sigs[0], sg) + where);
  assert.strictEqual(sigs[1], sigs[0], 'pc 가 phone 과 다르다' + diff(sigs[0], sigs[1]) + where); assert.strictEqual(sigs[2], sigs[0], 'tablet 이 phone 과 다르다' + diff(sigs[0], sigs[2]) + where);
  for (const d of devs) { assert.strictEqual(d.sync.status().pending, 0, d.tag + ' 대기 변경이 남음' + where); assert.strictEqual(d.sync.status().warn, '', d.tag + ' 경고: ' + d.sync.status().warn + where); }
  const blob = [...m.values()].map((x) => Buffer.from(x.data, 'base64').toString('latin1')).join('|'); { const mm = /bank\.kr|gov\.kr|nhis\.or\.kr|edu\.go\.kr|pay\.kr|police\.go\.kr|hometax\.go\.kr|bulk\d+\.kr|[^A-Za-z0-9+/]pw\d{5}|password/.exec(blob); assert(!mm, '서버에 평문: ' + (mm && JSON.stringify(blob.slice(Math.max(0, mm.index - 30), mm.index + 40)))); }
  assert(maxCalls <= 12, '한 요청이 저장소를 ' + maxCalls + '회 호출');
  return { maxCalls, snaps: [...m.keys()].filter((x) => /lsnap-/.test(x)).length, logs: [...m.keys()].filter((x) => /slog-/.test(x)).length };
}

(async () => {
  const H = await import(pathToFileURL(path.join(__dirname, '../../../src/worker/pdv-backup-handler.js')).href);
  let worst = 0, fails = 0, snapRuns = 0;
  for (let i = 0; i < N; i++) {
    const seed = SEED0 + i;
    try { const r = await run(seed, H); worst = Math.max(worst, r.maxCalls); if (r.snaps) snapRuns++; }
    catch (e) { fails++; console.error("seed " + seed + " 실패: " + String(e.stack || e).slice(0, 900)); if (fails >= 4) break; }
  }
  if (fails) { console.error(fails + '건 실패'); process.exit(1); }
  console.log('vault-sync-scenarios: ' + N + '개 시나리오 통과 (요청당 저장소 호출 최대 ' + worst + '회' + (SNAPMODE ? ', 스냅샷이 만들어진 시나리오 ' + snapRuns + '개' : '') + ')');
})();
