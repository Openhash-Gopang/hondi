// 공용 PC 원문: 폰이 저장에 성공한 것만 서버에서 지운다 (2026-11-30)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const wal = read('gopang-wallet.js').replace(/\r\n/g, '\n');
const src = wal.slice(wal.indexOf('  GopangWallet.receiveRelayedContent'), wal.indexOf('   *  전역 노출'));
const body = src.slice(0, src.lastIndexOf('  /*'));

async function run(save) {
  const sent = [];
  const GopangWallet = {};
  const fetch = async (url, o) => {
    sent.push([new URL(url).pathname, JSON.parse(o.body)]);
    return { json: async () => (url.endsWith('/pull') ? { ok: true, items: [{ id: 'i1', sealed: 'A' }, { id: 'i2', sealed: 'B' }, { id: 'i3', sealed: 'BAD' }] } : { ok: true }) };
  };
  new Function('GopangWallet', 'relayProof', 'fetch', 'WORKER_URL', 'console', body)(GopangWallet, async () => ({ gopang_token: 't' }), fetch, 'https://w.example', { warn() {} });
  const wallet = { openSealed: async (s) => { if (s === 'BAD') throw new Error('x'); return 'plain-' + s; } };
  return { n: await GopangWallet.receiveRelayedContent(wallet, 'g', save), sent };
}

test('저장한 항목만 지우기를 알린다 — 저장 실패·복호화 실패는 남긴다', async () => {
  const saved = [];
  const r = await run(async (t) => { if (t === 'plain-B') throw new Error('저장 실패'); saved.push(t); });
  assert.deepEqual([r.n, saved], [1, ['plain-A']]);
  assert.deepEqual(r.sent.map((s) => s[0]), ['/pdv/relay/pull', '/pdv/relay/ack']);
  assert.deepEqual(r.sent[1][1].ids, ['i1']);
});

test('저장이 끝나기 전에는 지우기를 알리지 않고, 하나도 저장 못 하면 알리지 않는다', async () => {
  const r = await run(async () => { throw new Error('저장 실패'); });
  assert.deepEqual([r.n, r.sent.map((s) => s[0])], [0, ['/pdv/relay/pull']]);
});

test('받는 화면은 webapp.html 하나이고, 지갑은 스스로 가져가지 않는다', () => {
  assert.ok(/window\.GOPANG_RELAY_RECEIVE = true;<\/script>\r?\n<script src="\/pdv-store\.js/.test(read('webapp.html')));
  assert.ok(!wal.includes('gopang:relayed-content-received'));
  assert.equal((wal.match(/receiveRelayedContent/g) || []).length >= 1, true);
  assert.ok(read('pdv.html').includes('original(r)+'));
});

test('같은 원문을 다시 받아도(지우기 알림 실패) 기록은 하나만 남는다', async () => {
  const s = read('pdv-store.js').replace(/\r\n/g, '\n');
  const code = s.slice(s.indexOf('  function relayRecord'), s.indexOf('  function showRelayNotice'));
  const db = [];
  const saveRelayed = new Function('getAllRecords', 'putRecord', code + 'return saveRelayed;')(async () => db, async (r) => { db.push(r); });
  const text = JSON.stringify({ sessionId: 'S1', messages: [{ role: 'user', content: '안녕' }] });
  assert.deepEqual([await saveRelayed(text, 'id1'), await saveRelayed(text, 'id1'), db.length], [true, false, 1]);
  assert.equal(db[0].original, text);
});
