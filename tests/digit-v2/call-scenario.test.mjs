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

async function runCall() {
  const pdv = { user: [], agency: [] };
  const c = createCallFlow({ recordPdv: (s, r) => pdv[s].push(r), dial: async () => {} });
  c.authorize(human, auth); await c.dial(ph);
  c.say(AI_DISCLOSURE.replace('{user}', '김제주'));
  c.transferred('건축과');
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
  c.transferred('건축과'); c.staffSays('말'); assert.equal(c.turns.at(-1).text, '말');   // 동의 절차 없이 기록
});

test('통화 후: 사용자 PDV·부서 PDV 모두 항상 기록(기관 의무 녹음)', async () => {
  const { pdv } = await runCall();
  assert.ok(pdv.user.some((r) => r.type === 'transcript') && pdv.agency.some((r) => r.type === 'transcript'));
});

const ITEM = (extra = {}) => ({ kind: 'procedure', summary: '건축허가는 설계도서와 토지 소유 확인 서류를 제출해 접수하고, 접수 뒤 관계 부서 협의를 거친다', topic: '건축허가 신청 절차', legal_basis_ids: ['건축법 제11조'], scope_hint: 'general_same_type', risk_hint: 'medium', ...extra });

test('통화 학습: 직원 발화만 추출, 즉시 자기 갱신, 임계(3곳) 도달 시 전국 시청 건축과 자동 일괄 갱신', async () => {
  const { c } = await runCall();
  let seen;
  const out = await c.learn(DEPT, async (inp) => { seen = inp; return [ITEM(), { kind: 'faq', summary: '수수료는 시 조례로 정해져 있다', legal_basis_ids: ['제주시 건축 조례'], scope_hint: 'jurisdiction_specific', risk_hint: 'low' }]; });
  assert.equal(seen.staff_turns.length, 1); assert.ok(!JSON.stringify(seen).includes('navi'));
  assert.equal(out.validation.items.length, 2);

  const grp = index.groups.find((g) => g.id === 'SGG_DEPT:건축');
  const cities = grp.members.filter((m) => unitType(codes[m].n) === 'city');
  const srcs = [DEPT, ...cities.filter((m) => m !== DEPT && !/제주/.test(codes[m].n)).slice(0, 2)];
  assert.equal(srcs.length, 3);
  const L = 'assets/sp-diffusion-ledger.json', A = 'assets/agency-learned.json';
  const bak = [L, A].map((x) => [x, fs.readFileSync(x)]);
  const run = (...a) => execFileSync('node', ['tools/sp-diffusion.mjs', ...a], { encoding: 'utf8' });
  try {
    const rep = (code) => { const f = path.join(os.tmpdir(), `call-${code}.json`); fs.writeFileSync(f, JSON.stringify({ ...out.report, agency_code: code, target_sp_id: code, learned: out.report.learned })); return f; };
    // 1·2곳: 자기 갱신만(즉시), 일괄 갱신 없음
    let o = run('plan', rep(srcs[0]), '--write');
    assert.match(o, /1\/3곳/); assert.ok(!o.includes('★'));
    let learned = JSON.parse(fs.readFileSync(A, 'utf8')).byCode;
    assert.equal(Object.keys(learned).length, 1); assert.equal(learned[srcs[0]].items[0].confirmed, true);   // 즉시 갱신
    o = run('plan', rep(srcs[1]), '--write'); assert.match(o, /2\/3곳/); assert.ok(!o.includes('★'));
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(A, 'utf8')).byCode).length, 2);
    // 3곳째: 임계 도달 → 자동 일괄
    o = run('plan', rep(srcs[2]), '--write'); assert.match(o, /★ 일괄 갱신/);
    learned = JSON.parse(fs.readFileSync(A, 'utf8')).byCode;
    const led = JSON.parse(fs.readFileSync(L, 'utf8')).entries.find((e) => e.auto);
    assert.match(led.approvedBy, /SP-Author/); assert.equal(led.status, 'approved');
    const targets = led.targets.map((t) => t.code);
    assert.ok(targets.length > 40 && targets.every((t) => unitType(codes[t].n) === 'city' && !srcs.includes(t)));   // 시청만, 보고한 3곳 제외
    assert.ok(Object.keys(learned).length >= targets.length + 3);
    assert.ok(learned[targets[0]].items[0].label.includes('유사 부서 사례 기반(미확인)'));
    // 관할 고유(수수료·조례)는 한 곳에서도 퍼지지 않았다
    assert.ok(targets.every((t) => !learned[t].items.some((i) => /수수료/.test(i.summary))));
    // 같은 항목 4번째 보고는 다시 일괄 갱신하지 않는다
    const extra = cities.find((m) => !srcs.includes(m) && !targets.includes(m)) || targets[0];
    o = run('plan', rep(extra), '--write'); assert.ok(!o.includes('★'));
    // 대상 AI 결과 보고 + 되돌리기
    run('report', led.id, targets[0], 'updated'); run('report', led.id, targets[1], 'failed', '--note', '시험');
    const sum = JSON.parse(run('summary', led.id));
    assert.equal(sum.결과보고.updated, 1); assert.equal(sum.결과보고.failed, 1);
    run('rollback', led.id, '--by', '검토자');
    assert.ok(!JSON.parse(fs.readFileSync(A, 'utf8')).byCode[targets[2]]);
  } finally { for (const [x, b] of bak) fs.writeFileSync(x, b); }
});

test('표본이 모자라도 사람이 범위를 지정할 수 있다(--force-tier)', async () => {
  const { c } = await runCall();
  const out = await c.learn(DEPT, async () => [ITEM()]);
  const plan = planDiffusion(out.report, { index, codes, force: { tier: 'T2', by: '주피터', reason: '시험' } });
  assert.equal(plan.batches[0].tier, 'T2'); assert.ok(plan.batches[0].forced);
  assert.equal(planDiffusion(out.report, { index, codes }).batches[0].tier, 'T0');
});
