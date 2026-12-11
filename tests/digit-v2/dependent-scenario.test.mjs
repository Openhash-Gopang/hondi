import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { assessDependent, RULES } from '../../src/ai-secretary/dependentEligibility.js';
import { createDependentFlow, NHIS_GUIDANCE, FlowError } from '../../src/ai-secretary/dependentFlow.js';
import { classify } from '../../ops/naviweb-desktop/helper/policy.js';
import { PLAYBOOKS } from '../../ops/naviweb-desktop/helper/playbooks.js';
import { validateReport, planDiffusion } from '../../src/worker/sp-diffusion-core.js';

const codes = JSON.parse(fs.readFileSync('assets/agency-codes.json', 'utf8'));
const index = JSON.parse(fs.readFileSync('assets/agency-similar.json', 'utf8'));
const M = 1_000_000;

test('판정: 소득·사업소득·재산 경계값', () => {
  const v = (d) => assessDependent({ propertyTaxBase: 100 * M, ...d }).verdict;
  assert.equal(v({ incomeTotal: 20 * M }), 'maintain');
  assert.equal(v({ incomeTotal: 20 * M + 1 }), 'lose');
  assert.equal(v({ incomeTotal: 0, businessIncome: { amount: 1, registered: true } }), 'lose');
  assert.equal(v({ incomeTotal: 5 * M, businessIncome: { amount: 5 * M, registered: false } }), 'maintain');
  assert.equal(v({ incomeTotal: 5 * M + 1, businessIncome: { amount: 5 * M + 1, registered: false } }), 'lose');
  assert.equal(assessDependent({ incomeTotal: 10 * M, propertyTaxBase: 540 * M }).verdict, 'maintain');
  assert.equal(assessDependent({ incomeTotal: 10 * M, propertyTaxBase: 540 * M + 1 }).verdict, 'maintain');   // 5.4억 초과여도 소득 1천만 이하면 유지
  assert.equal(assessDependent({ incomeTotal: 10 * M + 1, propertyTaxBase: 540 * M + 1 }).verdict, 'lose');
  assert.equal(assessDependent({ incomeTotal: 0, propertyTaxBase: 900 * M }).verdict, 'maintain');
  assert.equal(assessDependent({ incomeTotal: 0, propertyTaxBase: 900 * M + 1 }).verdict, 'lose');
  assert.equal(assessDependent({ incomeTotal: 0, propertyTaxBase: 180 * M + 1, relationship: 'sibling' }).verdict, 'lose');
  assert.equal(assessDependent({ incomeTotal: 21 * M, interestDividend: 5 * M, propertyTaxBase: 0 }).verdict, 'maintain');   // 이자·배당 1천만 이하 제외
  assert.equal(assessDependent({ incomeTotal: 21 * M, interestDividend: 11 * M, propertyTaxBase: 0 }).verdict, 'lose');      // 넘으면 전액 합산
  const miss = assessDependent({ incomeTotal: 1 }); assert.equal(miss.verdict, 'needs_info'); assert.deepEqual(miss.missing, ['propertyTaxBase']);
  assert.ok(assessDependent({ incomeTotal: 1, propertyTaxBase: 1 }).disclaimer.includes('공식 서비스가 아니며'));
  assert.equal(RULES.incomeMax, 20 * M);
});

const human = { by: 'human' };
const consent = { by: 'human', purpose: 'dependent_eligibility', fields: ['incomeTotal', 'propertyTaxBase'] };
const mk = (helperRun) => { const pdv = { user: [], agency: [] }; const f = createDependentFlow({ recordPdv: (s, r) => pdv[s].push(r), helperRun }); return { f, pdv }; };

test('시나리오 1~7: 안내 → 사람 승인 → 판단 → 도우미 → 사람 로그인 → 입력 → 사람 제출', async () => {
  const { f, pdv } = mk(async () => ({ filled: true, observed: [] }));
  f.ask(); const g = f.guide();
  assert.equal(g.guidance, NHIS_GUIDANCE);
  assert.ok(g.guidance.includes('소득·재산 기준을 초과하면 피부양자 자격을 상실할 수 있습니다'));
  f.shareWithApproval(consent, { incomeTotal: 25 * M, propertyTaxBase: 100 * M });
  const j = f.judge(); assert.equal(j.verdict.verdict, 'lose'); assert.equal(f.filing.kind, 'dependent_loss_report'); assert.equal(f.state, 'helper_called');
  f.helperStarted(); assert.equal(f.state, 'awaiting_login');
  f.userLoggedIn(human); assert.equal(f.state, 'filling');
  const r = await f.fill(); assert.equal(r.stopBeforeSubmit, true); assert.equal(f.state, 'awaiting_final_submit');
  f.humanFinalSubmit(human); assert.equal(f.state, 'submitted');
  assert.ok(pdv.user.length >= 6 && pdv.agency.length >= 6);                      // 양쪽 PDV 기록
  assert.ok(!JSON.stringify(pdv).includes('25000000'));                           // 값은 PDV 로그에 남기지 않는다
  assert.ok(f.filing.task.forbidden.includes('사람의 승인 없는 제출'));
});

test('관문: 사람이 아니거나 승인 범위 밖이면 거부, 순서를 건너뛰지 못한다', async () => {
  const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
  const { f } = mk(async () => ({ filled: true }));
  assert.equal(code(() => f.guide()), 'BAD_STATE');
  f.ask(); f.guide();
  assert.equal(code(() => f.shareWithApproval({ by: 'ai', purpose: 'dependent_eligibility', fields: ['incomeTotal'] }, { incomeTotal: 1 })), 'HUMAN_ONLY');
  assert.equal(code(() => f.shareWithApproval({ by: 'human', fields: ['incomeTotal'] }, { incomeTotal: 1 })), 'NO_CONSENT');
  assert.equal(code(() => f.shareWithApproval(consent, { incomeTotal: 1, propertyTaxBase: 1, businessIncome: { amount: 1, registered: false } })), 'NOT_APPROVED');
  assert.equal(code(() => f.shareWithApproval({ ...consent, fields: ['incomeTotal', 'propertyTaxBase', 'rrn'] }, { incomeTotal: 1, rrn: '900101-1234567' })), 'FIELD_FORBIDDEN');
  f.shareWithApproval(consent, { incomeTotal: 30 * M, propertyTaxBase: 1 }); f.judge(); f.helperStarted();
  assert.equal(code(() => f.userLoggedIn({ by: 'ai' })), 'HUMAN_ONLY');
  f.userLoggedIn(human); await f.fill();
  assert.equal(code(() => f.humanFinalSubmit({ by: 'ai' })), 'HUMAN_ONLY');
  assert.equal(code(() => f.humanFinalSubmit(undefined)), 'HUMAN_ONLY');
  const { f: g } = mk(async () => ({ submitted: true }));
  g.ask(); g.guide(); g.shareWithApproval(consent, { incomeTotal: 30 * M, propertyTaxBase: 1 }); g.judge(); g.helperStarted(); g.userLoggedIn(human);
  await assert.rejects(() => g.fill(), (e) => e instanceof FlowError && e.code === 'AI_SUBMITTED');   // 도우미가 제출하면 위반
});

test('유지면 신고 없이 끝나고, 정보가 모자라면 다시 묻고, 취득 질의는 취득 신고로 이어진다', async () => {
  const a = mk().f; a.ask(); a.guide(); a.shareWithApproval(consent, { incomeTotal: 1 * M, propertyTaxBase: 100 * M });
  a.judge(); assert.equal(a.state, 'done_no_filing'); assert.equal(a.filing, null);
  const b = mk().f; b.ask(); b.guide(); b.shareWithApproval({ ...consent, fields: ['incomeTotal'] }, { incomeTotal: 1 });
  assert.deepEqual(b.judge().needMore, ['propertyTaxBase']); assert.equal(b.state, 'guided');
  const c = mk().f; c.ask('acquire_check'); c.guide(); c.shareWithApproval(consent, { incomeTotal: 1 * M, propertyTaxBase: 100 * M });
  assert.equal(c.judge().filing.kind, 'dependent_acquire_report');
});

test('도우미 정책과 맞물림: 로그인=사람, 제출 단추=확인, 주민번호=금지, 플레이북 등록', () => {
  assert.equal(classify('click', {}, { tag: 'button', text: '로그인' }).act, 'handoff');
  assert.equal(classify('click', {}, { tag: 'button', text: '신고서 제출' }).act, 'confirm');
  assert.equal(classify('type', { text: '900101-1234567' }, { type: 'text', name: 'x' }).act, 'deny');
  assert.equal(classify('type', { text: 'x' }, { type: 'password' }).act, 'handoff');
  const pb = PLAYBOOKS['nhis-dependent-report'];
  assert.ok(pb && pb.allowedHosts.includes('nhis.or.kr') && pb.guide.includes('최종') === false && pb.guide.includes('제출'));
});

test('건보 SP: 안내 문구·사람 제출 원칙이 중앙 SP 에 있고, 지사는 중앙으로 이어진다', () => {
  const sp = fs.readFileSync(codes['0990000077'].sp, 'utf8');
  assert.ok(sp.includes(NHIS_GUIDANCE) && sp.includes('최종 제출은 사람이 한다'));
  const cen = JSON.parse(fs.readFileSync('assets/agency-central.json', 'utf8')).central;
  for (const [br, ct] of Object.entries(cen)) { assert.ok(codes[br] && codes[ct]); assert.ok(fs.existsSync(codes[ct].sp)); }
  assert.equal(cen['0647401000'], '0990000077');
});

test('학습 보고: 관찰한 것만 담고, 중앙 SP 에만 반영(다른 기관으로 확산하지 않음), 즉시 자기 갱신 + 결과 보고 명령', async () => {
  const { f } = mk(async () => ({ filled: true, observed: [{ kind: 'procedure', summary: '민원신고 메뉴에서 피부양자 자격 상실 신고를 고르고 대상자를 선택한다', source_urls: ['https://www.nhis.or.kr/'] }, { summary: '출처 없는 추측' }] }));
  f.ask(); f.guide(); f.shareWithApproval(consent, { incomeTotal: 30 * M, propertyTaxBase: 1 }); f.judge(); f.helperStarted(); f.userLoggedIn(human); await f.fill(); f.humanFinalSubmit(human);
  const rep = f.learningReport('0990000077');
  assert.equal(rep.learned.length, 2);                                   // 판단 규칙 1 + 관찰 1(출처 없는 것은 버림)
  const v = validateReport(rep); assert.equal(v.ok, true);
  const plan = planDiffusion(rep, { index, codes });
  for (const b of plan.batches) { assert.equal(b.tier, 'T0'); assert.equal(b.drafts.length, 1); }   // 건보 SP 하나뿐 — 확산 대상 없음
  // 공식 근거 없는 보고는 거절
  assert.equal(validateReport({ ...rep, learned: [{ ...rep.learned[0], source_urls: ['http://evil.example.com'] }] }).items.length, 0);
  assert.throws(() => mk().f.learningReport('0990000077'), /끝난 뒤/);

  const L = 'assets/sp-diffusion-ledger.json', A = 'assets/agency-learned.json';
  const bak = [L, A].map((x) => [x, fs.readFileSync(x)]);
  const tmp = path.join(os.tmpdir(), 'dep-rep.json');
  try {
    fs.writeFileSync(tmp, JSON.stringify(rep));
    const run = (...a) => execFileSync('node', ['tools/sp-diffusion.mjs', ...a], { encoding: 'utf8' });
    run('plan', tmp, '--write', '--self-apply');
    const learned = JSON.parse(fs.readFileSync(A, 'utf8')).byCode['0990000077'];
    assert.equal(learned.items.length, 2); assert.equal(learned.items[0].confirmed, true); assert.ok(learned.items[0].label.includes('공식 근거'));
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(A, 'utf8')).byCode).length, 1);   // 다른 SP 는 바뀌지 않는다
  } finally { for (const [x, b] of bak) fs.writeFileSync(x, b); }
});
