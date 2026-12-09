import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
const ctx = { self: {}, crypto: webcrypto, TextEncoder }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(new URL('../pdv-med.js', import.meta.url), 'utf8'), ctx);
const M = ctx.self.PdvMed;

const D = 86400000, NOW = Date.parse('2026-12-10T12:00:00+09:00');
const vit = (metric, value, daysAgo) => M.normalize({ mtype: 'vital', metric, value, at: NOW - daysAgo * D }, NOW).rec;

test('normalize: 종류·시각·값이 없으면 받지 않는다', () => {
  assert.equal(M.normalize({ mtype: 'x', at: NOW }, NOW).error, 'BAD_TYPE');
  assert.equal(M.normalize({ mtype: 'vital', metric: '체온', value: 37 }, NOW).error, 'NO_TIME');
  assert.equal(M.normalize({ mtype: 'vital', metric: '체온', at: NOW }, NOW).error, 'NO_VALUE');
  assert.equal(M.normalize({ mtype: 'vital', value: 3, at: NOW }, NOW).error, 'NO_METRIC');
  assert.equal(M.normalize({ mtype: 'vital', metric: '체온', value: 37, at: NOW + 3 * D }, NOW).error, 'FUTURE');
  assert.equal(M.normalize({ mtype: 'rx', at: NOW }, NOW).error, 'NO_DRUG');
  assert.equal(M.normalize({ mtype: 'rx', drug: 'A', at: NOW, end: NOW - D }, NOW).error, 'END_BEFORE_START');
});

test('normalize: 단위는 아는 항목이면 채우고, 출처 기본은 본인', () => {
  const r = M.normalize({ mtype: 'vital', metric: '체온', value: '37.2', at: NOW }, NOW).rec;
  assert.equal(r.value, 37.2); assert.equal(r.unit, '℃'); assert.equal(r.src, 'self');
  const t = M.normalize({ mtype: 'test', metric: 'CRP', text: '음성', at: NOW }, NOW).rec;
  assert.equal(t.text, '음성'); assert.equal(t.value, null);
});

test('rxEffect: 시작 직전과 종료 직후 값을 짝짓고 변화량을 계산한다', () => {
  const all = [vit('수축기 혈압', 150, 12), vit('수축기 혈압', 148, 11), vit('수축기 혈압', 130, 2), vit('체온', 38.5, 11)];
  const rx = M.normalize({ mtype: 'rx', drug: '암로디핀', dose: '5 mg', freq: '하루 1회', at: NOW - 10 * D, end: NOW - 3 * D }, NOW).rec;
  const rows = M.rxEffect(rx, all);
  const bp = rows.find(r => r.metric === '수축기 혈압');
  assert.equal(bp.before.value, 148); assert.equal(bp.after.value, 130); assert.equal(bp.delta, -18);
  const tp = rows.find(r => r.metric === '체온');
  assert.equal(tp.before.value, 38.5); assert.equal(tp.after, null); assert.equal(tp.delta, null);   // 이후 값이 없으면 추정하지 않는다
});

test('rxEffect: 기간 밖의 값은 쓰지 않고, 복용 중이면 가장 최근 값을 본다', () => {
  const all = [vit('혈당', 200, 30), vit('혈당', 160, 1)];
  const rx = M.normalize({ mtype: 'rx', drug: '메트포르민', at: NOW - 5 * D }, NOW).rec;
  const row = M.rxEffect(rx, all)[0];
  assert.equal(row.before, null); assert.equal(row.after.value, 160);
  assert.equal(M.rxDays(rx, NOW), 5);
});

test('search: 모든 낱말이 들어 있어야 한다', () => {
  const l = [M.normalize({ mtype: 'rx', drug: '아목시실린', org: '제주대병원', at: NOW }, NOW).rec, vit('체온', 36.5, 1)];
  assert.equal(M.search(l, '아목 제주').length, 1);
  assert.equal(M.search(l, '아목 서울').length, 0);
  assert.equal(M.search(l, '').length, 2);
});

test('exportBundle: 환자가 고른 종류와 기간만 담고, 투약에는 전후 변화를 넣는다', () => {
  const rx = M.normalize({ mtype: 'rx', drug: '약', at: NOW - 6 * D, end: NOW - 2 * D }, NOW).rec;
  const dx = M.normalize({ mtype: 'dx', title: '고혈압', at: NOW - 20 * D }, NOW).rec;
  const all = [rx, dx, vit('맥박', 90, 7), vit('맥박', 72, 1)];
  assert.equal(M.exportBundle(all, { types: [] }, NOW).error, 'NO_SCOPE');
  const b = M.exportBundle(all, { types: ['rx'] }, NOW);
  assert.equal(b.count, 1); assert.equal(b.items[0].effect[0].delta, -18);
  const b2 = M.exportBundle(all, { types: ['dx', 'vital'], from: NOW - 10 * D }, NOW);
  assert.deepEqual(b2.items.map(i => i.mtype).sort(), ['vital', 'vital']);   // 20일 전 진단은 기간 밖
});


async function hospital(name) {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await webcrypto.subtle.exportKey('jwk', kp.publicKey), priv = await webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const { org } = await M.makeOrg({ name, publicKey: pub });
  return { org, priv, signRec: async (rec) => ({ org: org.id, rec, sig: await M.signWith(priv, { org: org.id, rec }) }),
    signReq: async (q) => { const r = { org: org.id, ts: NOW, nonce: 'n-' + Math.random().toString(36).slice(2, 12), ...q }; r.sig = await M.signWith(priv, { org: r.org, types: r.types, from: r.from, to: r.to, ts: r.ts, nonce: r.nonce }); return r; } };
}
const lab = { mtype: 'test', metric: 'HbA1c', value: 6.8, unit: '%', at: NOW - D };

test('makeOrg: 키가 없거나 잘못되면 승인할 수 없다', async () => {
  assert.equal((await M.makeOrg({ name: '', publicKey: {} })).error, 'NO_ORG');
  assert.equal((await M.makeOrg({ name: 'A', publicKey: { kty: 'RSA' } })).error, 'BAD_KEY');
});

test('importSigned: 승인된 기관의 올바른 서명만 받는다', async () => {
  const h = await hospital('제주대병원'), other = await hospital('다른병원');
  const ok = await h.signRec(lab);
  const tampered = { ...ok, rec: { ...lab, value: 5.0 } };          // 서명 뒤 값 변경
  const unapproved = await other.signRec(lab);                      // 승인 목록에 없는 기관
  const noSig = { org: h.org.id, rec: lab, sig: '' };
  const r = await M.importSigned([ok, tampered, unapproved, noSig], [h.org], NOW);
  assert.equal(r.accepted.length, 1); assert.equal(r.accepted[0].src, 'hospital'); assert.equal(r.accepted[0].org, '제주대병원');
  assert.equal(r.rejected.map(x => x.error).sort().join(), 'BAD_SIGNATURE,BAD_SIGNATURE,ORG_NOT_APPROVED');
  const revoked = await M.importSigned([ok], [{ ...h.org, revokedAt: NOW }], NOW);
  assert.equal(revoked.rejected[0].error, 'ORG_NOT_APPROVED');       // 승인을 철회하면 받지 않는다
});

test('exportSigned: 인출마다 요청 서명·승인·시각·일회용 번호를 검증한다', async () => {
  const h = await hospital('제주대병원'), x = await hospital('낯선병원');
  const rec = (await M.importSigned([await h.signRec(lab)], [h.org], NOW)).accepted[0];
  const mine = vit('체온', 36.6, 1);
  const all = [rec, mine];
  const req = await h.signReq({ types: ['test', 'vital'] });
  const ok = await M.exportSigned(all, req, [h.org], [], NOW);
  assert.equal(ok.bundle.count, 2); assert.equal(ok.bundle.orgName, '제주대병원');
  assert.ok(ok.bundle.items.find(i => i.mtype === 'test').sig);       // 병원 기록은 서명과 함께 나간다
  assert.equal((await M.exportSigned(all, req, [h.org], [req.nonce], NOW)).error, 'REPLAY');
  assert.equal((await M.exportSigned(all, await h.signReq({ types: ['test'], ts: NOW - 10 * 60000 }), [h.org], [], NOW)).error, 'EXPIRED');
  assert.equal((await M.exportSigned(all, { ...req, types: ['dx'] }, [h.org], [], NOW)).error, 'BAD_SIGNATURE');   // 범위를 바꾸면 서명이 깨진다
  assert.equal((await M.exportSigned(all, await x.signReq({ types: ['test'] }), [h.org], [], NOW)).error, 'ORG_NOT_APPROVED');
  assert.equal((await M.exportSigned(all, req, [{ ...h.org, revokedAt: NOW }], [], NOW)).error, 'ORG_NOT_APPROVED');
});

test('exportSigned: 저장된 병원 기록이 바뀌었으면 서명 검증에서 걸러 내보내지 않는다', async () => {
  const h = await hospital('제주대병원');
  const rec = (await M.importSigned([await h.signRec(lab)], [h.org], NOW)).accepted[0];
  const forged = { ...rec, signed: { ...rec.signed, value: 4.0 } };   // 저장소 안에서 서명된 원문을 바꿈
  const out = await M.exportSigned([forged], await h.signReq({ types: ['test'] }), [h.org], [], NOW);
  assert.equal(out.bundle.count, 0); assert.equal(out.bundle.invalid, 1);
  const swapped = { ...rec, value: 1.0 };                             // 표시용 값만 바꿔도 서명된 원문에서 다시 만든다
  const out2 = await M.exportSigned([swapped], await h.signReq({ types: ['test'] }), [h.org], [], NOW);
  assert.equal(out2.bundle.items[0].value, 6.8);
});
