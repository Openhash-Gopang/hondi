// 시험 벡터 생성기. 규약을 바꿀 때만 실행하고, 바뀐 vectors.json 은 검토 대상이다.
// 여기 쓰는 씨앗·열쇠는 시험 전용이며 망 이름은 navi-test 다.
import { writeFile } from 'node:fs/promises';
import * as B from '../lib/base.js';
import { compute } from '../lib/conformance.js';
import { world, newKey } from '../test/helpers.js';

const seed = n => B.hex(new Uint8Array(32).fill(n));
const k1 = await B.keyFromSeed(B.unhex(seed(1)));
const obj = { b: [1, -2, 9007199254740991], a: '한글 🦋 "따옴표"\n', z: null, '가': true, A: false };
const good = await B.sign('navi/v2/event', obj, k1);
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const addL = s => { const b = B.unb64u(s); let x = b.slice(32).reduceRight((a, y) => (a << 8n) | BigInt(y), 0n) + L; for (let i = 32; i < 64; i++) { b[i] = Number(x & 255n); x >>= 8n; } return B.b64u(b); };
const smallPub = B.b64u(Uint8Array.from([1, ...new Array(31).fill(0)]));                  // 항등원
const zeroSig = B.b64u(Uint8Array.from([1, ...new Array(63).fill(0)]));                  // R = 항등원, S = 0

const W = await world(), a = await W.join(), b = await W.join();
await W.fund(a, 100); await W.pay(a, b, 30); await W.tx(a, b, 'agreement', 0);
const bundle = await W.bundle(), trust = W.trust();
const flip = h => (h[0] === '0' ? '1' : '0') + h.slice(1);
const tampered = { ...bundle, leaves: bundle.leaves.map(l => l.includes('"amount":30') ? l.replace('"amount":30', '"amount":31') : l) };
const v = {
  note: 'OpenHash v2 고정 시험 벡터 (시험 전용 열쇠)',
  canon: [obj, { x: 1.5 }, { x: 2 ** 53 }, { x: '\uD800' }, [[[[[[[[[[1]]]]]]]]]], { '10': 1, '2': 2, a: { d: 1, c: 2 } }],
  wire: ['{"a":1,"b":2}', '{"b":2,"a":1}', '{"a":1,"a":2}', '{"a": 1}', '{"a":1.0}', '{"a":"\\u0041"}', '{"__proto__":1}', 'x'],
  sigs: [
    { domain: 'navi/v2/event', obj, sig: good, pub: k1.pub }, { domain: 'navi/v2/sth', obj, sig: good, pub: k1.pub },
    { domain: 'navi/v2/event', obj: { ...obj, z: 0 }, sig: good, pub: k1.pub }, { domain: 'navi/v2/event', obj, sig: addL(good), pub: k1.pub },
    { domain: 'navi/v2/event', obj, sig: zeroSig, pub: smallPub }, { domain: 'navi/v2/event', obj, sig: good + 'A', pub: k1.pub },
    { domain: 'navi/v2/event', obj, sig: good, pub: (await newKey()).pub },
  ],
  keys: [{ seed: seed(1), domain: 'navi/v2/event', obj }, { seed: seed(2), domain: 'navi/v2/sth', obj: { size: 0 } }],
  recovery: ['000102030405060708090a0b0c0d0e0f', 'FFFF-FFFF 0000-0000 1234-5678 9abc-def0'],
  commits: [{ content: '예', salt: seed(7) }, { content: '예', salt: seed(8) }],
  events: bundle.leaves.map(l => JSON.parse(l)).filter(x => x.e).slice(0, 3).map(x => B.canon(x.e)),
  txs: bundle.leaves.map(l => JSON.parse(l)).filter(x => x.tx).map(x => B.canon(x.tx)),
  merkle: { data: Array.from({ length: 9 }, (_, i) => '잎 ' + i) },
  plsm: [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ doc: seed(i + 10), ts: 1_800_000_000_000 + i, amount: i % 2 ? 100000 : 100, lcat: 'L' + (1 + (i >> 1)) })),
  audits: [
    { bundle, trust },
    { bundle: { sths: bundle.sths, leaf_hashes: bundle.leaf_hashes, reg_hashes: bundle.reg_hashes }, trust: { logKey: trust.logKey } },
    { bundle: tampered, trust },
    { bundle: { ...bundle, leaf_hashes: bundle.leaf_hashes.map((h, i) => i === 2 ? flip(h) : h) }, trust },
    { bundle: {}, trust },
  ],
};
v.expect = await compute(v);
await writeFile(new URL('./vectors.json', import.meta.url), JSON.stringify(v, null, 1) + '\n');
console.log('written');
