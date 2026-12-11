import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCallFlow, AI_DISCLOSURE } from '../../src/ai-secretary/phoneCallFlow.js';
import { planDiffusion, unitType } from '../../src/worker/sp-diffusion-core.js';

const codes = JSON.parse(fs.readFileSync('assets/agency-codes.json', 'utf8'));
const index = JSON.parse(fs.readFileSync('assets/agency-similar.json', 'utf8'));
const DEPT = '0647283650';   // 제주시청 도시건설국 건축과
const human = { by: 'human' };
const auth = { agencyCode: '0647401000', deptCode: DEPT, purpose: '건축 인허가 절차 문의', questions: ['건축허가 신청 절차와 필요 서류'], maxMinutes: 5, userName: '김제주' };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
const ph = { ...codes, '0647401000': { ...codes['0647401000'], t: '064-728-2114' } };   // 시험용 번호(실제 번호 아님)

async function runCall({ consent = true } = {}) {
  const pdv = { user: [], agency: [] };
  const c = createCallFlow({ recordPdv: (s, r) => pdv[s].push(r), dial: async () => {} });
  c.authorize(human, auth); await c.dial(ph);
  c.say(AI_DISCLOSURE.replace('{user}', '김제주'));
  c.transferred('건축과'); c.staffConsent(consent);
  c.say('건축허가 신청 절차와 필요한 서류를 알려 주세요.');
  c.staffSays('건축허가는 건축법 제11조에 따라 설계도서와 토지 소유 확인 서류를 내고, 접수 뒤 관계 부서 협의를 거칩니다. 수수료는 시 조례로 정해져 있습니다.');
  c.end(); return { c, pdv };
}

test('통화: 승인·번호·AI 고지·기록 동의 관문', async () => {
  const c = createCallFlow({});
  assert.equal(codeOf(() => c.authorize({ by: 'ai' }, auth)), 'HUMAN_ONLY');
  c.authorize(human, auth);
  await assert.rejects(() => c.dial({ '0647401000': { n: 'x' } }), (e) => e.code === 'NO_PHONE');   // 번호가 없으면 추측하지 않는다
  await c.dial(ph);
  assert.equal(codeOf(() => c.say('건축 허가 절차 알려주세요')), 'NO_DISCLOSURE');
  c.say(AI_DISCLOSURE.replace('{user}', '김제주'));
  assert.equal(codeOf(() => c.say('제 번호는 010-1234-5678 입니다')), 'PII_BLOCKED');
  assert.equal(codeOf(() => c.staffSays('x')), 'BAD_STATE');   // 연결 전
  c.transferred('건축과'); c.staffSays('확인 전 말'); assert.ok(c.turns.at(-1).text.includes('저장하지 않음'));
});

test('통화 후: 사용자 PDV·부서 PDV 기록, 직원 거부면 부서 PDV·학습 없음', async () => {
  const { c, pdv } = await runCall();
  assert.ok(pdv.user.some((r) => r.type === 'transcript') && pdv.agency.some((r) => r.type === 'transcript'));
  const n = await runCall({ consent: false });
  assert.ok(n.pdv.user.some((r) => r.type === 'transcript') && !n.pdv.agency.length);
  assert.ok(!n.c.turns.some((t) => t.who === 'staff' && t.text.includes('건축법')));
  const out = await n.c.learn(DEPT, async () => { throw new Error('호출되면 안 됨'); });
  assert.equal(out.report, null);
});

test('학습→SP Author 보고→전국 시청 건축과 일괄 갱신(원장·승인·결과 보고)', async () => {
  const { c } = await runCall();
  let seen;
  const out = await c.learn(DEPT, async (inp) => { seen = inp; return [
    { kind: 'procedure', summary: '건축허가는 설계도서와 토지 소유 확인 서류를 제출해 접수하고, 접수 뒤 관계 부서 협의를 거친다', legal_basis_ids: ['건축법 제11조'], scope_hint: 'general_same_type', risk_hint: 'medium' },
    { kind: 'faq', summary: '수수료는 시 조례로 정해져 있다', legal_basis_ids: ['제주시 건축 조례'], scope_hint: 'jurisdiction_specific', risk_hint: 'low' },
  ]; });
  assert.deepEqual(seen.staff_turns.length, 1); assert.ok(!JSON.stringify(seen).includes('navi'));   // 직원 발화만 추출기에 간다
  assert.equal(out.validation.items.length, 2);
  // 1건뿐인 표본: 자동으로는 T0(제주시 건축과만). 사람이 T2 로 지정하면 전국 시청 건축과로 확산 초안.
  const auto = planDiffusion(out.report, { index, codes });
  assert.equal(auto.batches[0].tier, 'T0');
  const plan = planDiffusion(out.report, { index, codes, force: { tier: 'T2', by: '주피터', reason: '시나리오 검증', audience: undefined } });
  const [gen, jur] = plan.batches;
  assert.equal(gen.tier, 'T2'); assert.equal(jur.tier, 'T0');                      // 관할 고유(수수료·조례)는 지정해도 퍼지지 않는다
  assert.equal(jur.drafts.length, 1);
  const targets = gen.drafts.filter((d) => d.code !== DEPT).map((d) => d.code);
  assert.ok(targets.length > 40);
  assert.ok(targets.every((t) => unitType(codes[t].n) === 'city' && /건축/.test(codes[t].n)));   // 시청 건축과만(구청·군청 제외)
  assert.ok(targets.includes('0647283650') === false);
  assert.ok(targets.some((t) => /서귀포/.test(codes[t].n)) && targets.some((t) => /수원시/.test(codes[t].n)));
  for (const d of gen.drafts) assert.equal(d.status, 'pending_review');

  // CLI: 계획(자기 갱신 즉시) → 승인 → 대상 AI 결과 보고
  const L = 'assets/sp-diffusion-ledger.json', A = 'assets/agency-learned.json';
  const bak = [L, A].map((x) => [x, fs.readFileSync(x)]);
  const tmp = path.join(os.tmpdir(), 'call-rep.json');
  try {
    fs.writeFileSync(tmp, JSON.stringify(out.report));
    const run = (...a) => execFileSync('node', ['tools/sp-diffusion.mjs', ...a], { encoding: 'utf8' });
    assert.throws(() => run('plan', tmp, '--write', '--force-tier', 'T2'), /--by/);
    run('plan', tmp, '--write', '--self-apply', '--force-tier', 'T2', '--by', '주피터', '--reason', '시나리오 검증');
    let learned = JSON.parse(fs.readFileSync(A, 'utf8')).byCode;
    assert.deepEqual(Object.keys(learned), [DEPT, ...[]].slice(0, Object.keys(learned).length));   // 승인 전: 출처 부서만 갱신
    assert.equal(Object.keys(learned).length, 1); assert.equal(learned[DEPT].items.length, 2);
    const led = JSON.parse(fs.readFileSync(L, 'utf8')).entries;
    const e = led.find((x) => x.tier === 'T2'); assert.equal(e.forced.by, '주피터'); assert.equal(e.status, 'pending_review');
    run('approve', e.id, '--by', '검토자');
    learned = JSON.parse(fs.readFileSync(A, 'utf8')).byCode;
    assert.equal(Object.keys(learned).length, targets.length + 1);
    const t0 = targets[0]; assert.equal(learned[t0].items[0].confirmed, false); assert.ok(learned[t0].items[0].label.includes('유사 부서 사례 기반(미확인)'));
    run('report', e.id, t0, 'updated');
    run('report', e.id, targets[1], 'failed', '--note', '시험');
    const sum = JSON.parse(run('summary', e.id));
    assert.equal(sum.결과보고.updated, 1); assert.equal(sum.결과보고.failed, 1); assert.equal(sum.결과보고.commanded, targets.length - 2);
    run('rollback', e.id, '--by', '검토자');
    learned = JSON.parse(fs.readFileSync(A, 'utf8')).byCode;
    assert.equal(Object.keys(learned).length, 1);   // 대상 전부 되돌림, 자기 갱신만 남음 — 별도로 정정 시 처리
  } finally { for (const [x, b] of bak) fs.writeFileSync(x, b); }
});
