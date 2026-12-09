import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
const ctx = { self: {}, crypto: webcrypto, TextEncoder }; vm.createContext(ctx);
for (const f of ['pdv-med.js', 'pdv-evidence.js']) vm.runInContext(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'), ctx);
const E = ctx.self.PdvEvidence, M = ctx.self.PdvMed;
const NOW = Date.parse('2026-12-10T12:00:00+09:00'), D = 86400000;

async function party(name, role) {
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const pub = await webcrypto.subtle.exportKey('jwk', kp.publicKey), priv = await webcrypto.subtle.exportKey('jwk', kp.privateKey);
  const { org } = await M.makeOrg({ name, publicKey: pub }); org.role = role;
  return { org, priv };
}
async function envelope(p, rec, withAnchor = true) {
  const env = { org: p.org.id, rec, sig: await M.signWith(p.priv, { org: p.org.id, rec }) };
  if (withAnchor) env.anchor = { contentHash: await E.envHash(env), entryHash: 'e'.repeat(64), blockHeight: 7, timestamp: rec.at + 1000 };
  return env;
}
async function courtReq(c, q) {
  const r = { org: c.org.id, case: 'KL-2026-1', side: 'plaintiff', scope: { keywords: ['임대'] }, ts: NOW, nonce: 'n-' + Math.random().toString(36).slice(2, 12), ...q };
  r.sig = await M.signWith(c.priv, { org: r.org, case: r.case, side: r.side, scope: r.scope, ts: r.ts, nonce: r.nonce }); return r;
}
const rec = (title, daysAgo = 5) => ({ at: NOW - daysAgo * D, mtype: 'ev', title });

test('checkRecord: 제공 기관 서명과 앵커 해시를 검증한다', async () => {
  const bank = await party('은행', 'provider');
  const e = await envelope(bank, rec('임대료 이체 확인'));
  const ok = await E.checkRecord(e, [bank.org], async () => true);
  assert.equal(ok.ok, true); assert.equal(ok.openhash, 'confirmed');
  assert.equal((await E.checkRecord(e, [bank.org], null)).openhash, 'unconfirmed');          // 네트워크 확인 훅 없음 → 확인 못함으로 표시
  assert.equal((await E.checkRecord({ ...e, rec: { ...e.rec, title: '변조' } }, [bank.org])).error, 'BAD_SIGNATURE');
  const moved = { ...e, anchor: { ...e.anchor, contentHash: 'f'.repeat(64) } };
  assert.equal((await E.checkRecord(moved, [bank.org])).error, 'ANCHOR_MISMATCH');
  const early = { ...e, anchor: { ...e.anchor, timestamp: e.rec.at - 1 } };
  early.anchor.contentHash = await E.envHash(early);
  assert.equal((await E.checkRecord(early, [bank.org])).error, 'ANCHOR_BEFORE_RECORD');
  assert.equal((await E.checkRecord(e, [bank.org], async () => false)).error, 'ANCHOR_REJECTED');
  assert.equal((await E.checkRecord(e, [])).error, 'ORG_NOT_APPROVED');
});

test('exportCase: 재판부 요청을 매번 검증하고 사건 범위의 검증된 기록만 담는다', async () => {
  const bank = await party('은행', 'provider'), court = await party('K-Law 재판부', 'court');
  const orgs = [bank.org, court.org];
  const a = await envelope(bank, rec('임대료 이체 확인'));
  const b = await envelope(bank, rec('커피 결제'));                     // 사건과 무관
  const forged = { ...(await envelope(bank, rec('임대 보증금 입금'))), rec: rec('임대 보증금 0원') };
  const req = await courtReq(court, {});
  const r = await E.exportCase([a, b, forged], req, orgs, [], async () => true, NOW);
  assert.equal(r.bundle.count, 1); assert.equal(r.bundle.excluded, 1); assert.equal(r.bundle.excludedWhy[0], 'BAD_SIGNATURE');
  assert.equal(r.bundle.items[0].openhash, 'confirmed'); assert.equal(r.bundle.side, 'plaintiff');
  assert.equal((await E.exportCase([a], req, orgs, [req.nonce], null, NOW)).error, 'REPLAY');
  assert.equal((await E.exportCase([a], await courtReq(court, { ts: NOW - 9 * 60000 }), orgs, [], null, NOW)).error, 'EXPIRED');
  assert.equal((await E.exportCase([a], { ...req, case: 'KL-OTHER' }, orgs, [], null, NOW)).error, 'BAD_SIGNATURE');
  assert.equal((await E.exportCase([a], await courtReq(bank, {}), orgs, [], null, NOW)).error, 'ORG_NOT_APPROVED');   // 제공 기관은 재판부가 아니다
  assert.equal((await E.exportCase([a], req, [bank.org, { ...court.org, revokedAt: NOW }], [], null, NOW)).error, 'ORG_NOT_APPROVED');
  const bad = await courtReq(court, { side: 'judge' });
  assert.equal((await E.exportCase([a], bad, orgs, [], null, NOW)).error, 'BAD_SIDE');
});

test('inScope: 기간·낱말·종류', () => {
  const r = { at: NOW - D, mtype: 'ev', title: 'A 임대' };
  assert.equal(E.inScope(r, { keywords: ['임대'] }), true);
  assert.equal(E.inScope(r, { keywords: ['대출'] }), false);
  assert.equal(E.inScope(r, { from: NOW }), false);
  assert.equal(E.inScope(r, {}), true);
});
