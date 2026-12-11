import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { callTaskFromReply, stripTags, assistNote } from '../../src/worker/kmail-assist.js';
import { resolveTarget, approvalCard, toAuthorization } from '../../src/ai-secretary/callTask.js';
import { runCall } from '../../src/ai-secretary/callAgent.js';
import { mockProvider, mockStt, createTelephony } from '../../src/ai-secretary/telephony.js';
import { transcribeRecording } from '../../src/ai-secretary/transcribe.js';
import { userSpLines, rollbackUserLearning } from '../../src/ai-secretary/userLearning.js';
import { validateReport, planDiffusion } from '../../src/worker/sp-diffusion-core.js';

const codes = JSON.parse(fs.readFileSync('assets/agency-codes.json', 'utf8'));
const index = JSON.parse(fs.readFileSync('assets/agency-similar.json', 'utf8'));
const TAG = '[CALL_TASK: agency=제주시청; dept=건축과; ask=건축허가 신청 절차; ask=필요한 서류; purpose=건축 인허가 문의] 전화 준비를 하겠습니다. 승인해 주세요.';
const STAFF = [
  { staff: '네, 건축과입니다.' },
  { staff: '건축허가는 건축법 제11조에 따라 설계도서와 토지 소유 확인 서류를 내시고, 접수 뒤 관계 부서 협의를 거칩니다.' },
  { staff: '필요한 서류는 건축허가 신청서, 설계도서, 토지 소유 확인 서류입니다.' },
];
const mkStore = () => { let v = null; return { async read() { return v; }, async write(x) { v = x; }, get v() { return v; } }; };
const card = () => approvalCard(callTaskFromReply(TAG), resolveTarget(callTaskFromReply(TAG), codes));

async function run({ script = STAFF, extractUser, extract, approval = { by: 'human' }, sttFn } = {}) {
  const pdv = { user: [], agency: [] }, store = mkStore(), reports = [];
  const prov = mockProvider(script);
  const c = card();
  const auth = toAuthorization(c, { userName: '김제주' });
  const out = await runCall({ approval, target: null, codes, auth }, {
    telephony: createTelephony(prov), stt: sttFn || mockStt(), recordPdv: (s, r) => pdv[s].push(r), saveRecording: async () => {}, userSpStore: store,
    extractUser: extractUser || (async () => ({ items: [
      { ask: '건축허가 신청 절차', answer: '설계도서와 토지 소유 확인 서류를 내고 접수 뒤 관계 부서 협의를 거친다', quote: '설계도서와 토지 소유 확인 서류를 내시고, 접수 뒤 관계 부서 협의를 거칩니다' },
      { ask: '필요한 서류', answer: '건축허가 신청서, 설계도서, 토지 소유 확인 서류', quote: '건축허가 신청서, 설계도서, 토지 소유 확인 서류입니다' },
      { ask: '수수료', answer: '10만 원', quote: '수수료는 10만 원입니다' },   // 직원이 하지 않은 말 — 버려져야 한다
    ], nextSteps: ['설계도서를 준비해 방문 접수'], contactPath: '제주시청 건축과 직통 064-728-3650' })),
    extract: extract || (async () => [{ kind: 'procedure', topic: '건축허가 신청 절차', summary: '건축허가는 설계도서와 토지 소유 확인 서류를 제출해 접수하고, 접수 뒤 관계 부서 협의를 거친다', legal_basis_ids: ['건축법 제11조'], scope_hint: 'general_same_type', risk_hint: 'medium' }]),
    reportToAuthor: async (r) => { reports.push(r); return { queued: true }; },
  });
  return { out, pdv, store, reports, prov };
}

test('SP v2.4 와 서버 route: [CALL_TASK] 를 해석하고 민감 값은 지운다, 화면이 알린 때만', () => {
  const sp = fs.readFileSync('prompts/AC-PRO-CORE_v2_4.txt', 'utf8');
  assert.ok(sp.includes('[CALL_TASK:') && sp.includes('§9.') && /승인/.test(sp));
  assert.match(fs.readFileSync('prompts/sp-catalog.json', 'utf8'), /"AC-PRO-CORE": "AC-PRO-CORE_v2_4\.txt"/);
  const t = callTaskFromReply(TAG);
  assert.deepEqual([t.type, t.agency, t.dept, t.ask.length], ['call', '제주시청', '건축과', 2]);
  assert.ok(!stripTags(TAG).includes('CALL_TASK'));
  const r = callTaskFromReply('[CALL_TASK: agency=제주시청; ask=제 번호 010-1234-5678 로 연락 주세요]');
  assert.ok(r.redacted && !JSON.stringify(r).includes('1234'));
  assert.equal(callTaskFromReply('[CALL_TASK: dept=건축과; ask=x]'), null);   // 기관이 없으면 무효
  const w = fs.readFileSync('worker.js', 'utf8');
  assert.ok(/body\.callable === true \? _assistCallTask\(reply\)/.test(w));
});

test('전화를 명시한 지시는 도우미보다 전화가 우선 — 안내문에 명시, 전화 기능이 없을 때는 붙지 않는다', () => {
  const on = assistNote(0, true, true), off = assistNote(0, true, false);
  assert.ok(on.includes('[CALL_TASK:') && /\[AGENT_TASK\]\)?\s*보다 이 규칙이 우선/.test(on));
  assert.ok(!off.includes('CALL_TASK'));
});

test('대상 해석·승인 카드: 하나로 정해질 때만, 번호는 표에서만', () => {
  const r = resolveTarget({ agency: '제주시청', dept: '건축과' }, codes);
  assert.equal(r.ok, true); assert.equal(r.phone, '064-728-3650');
  assert.equal(resolveTarget({ agency: '없는기관청' }, codes).ok, false);
  const amb = resolveTarget({ agency: '시청' }, codes); assert.equal(amb.ok, false); assert.ok(amb.candidates.length > 1);
  const c = card(); assert.equal(c.ok, true); assert.ok(Object.isFrozen(c)); assert.equal(c.maxMinutes, 5);
  assert.equal(approvalCard({ ask: ['x'] }, { ok: true, code: '0111111111', name: 'X', phone: null }).ok, false);   // 번호 없으면 걸지 않는다
});

test('전체 흐름: 승인→통화→녹음→문자→이용자 SP·부서 SP 갱신', async () => {
  const { out, pdv, store, reports, prov } = await run();
  assert.equal(out.ok, true);
  assert.ok(prov.state.spoken[0].includes('AI 비서') && prov.state.spoken[0].includes('기록'));   // 첫마디 고지
  assert.equal(prov.state.dialed.opts.record, 'dual'); assert.ok(prov.state.hung);
  // 양쪽 PDV 기록(기관 의무 녹음 — 동의 절차 없음)
  assert.ok(pdv.user.some((r) => r.type === 'transcript') && pdv.agency.some((r) => r.type === 'transcript'));
  assert.equal(out.transcript.meta.diarization, 'channel');
  assert.ok(out.transcript.turns.some((t) => t.who === 'staff' && t.text.includes('건축법 제11조')));
  // 이용자 쪽: 근거 인용이 직원 발화에 있는 것만 반영, 지어낸 수수료는 버림
  const u = out.user.learning;
  assert.equal(u.items.length, 2); assert.ok(u.dropped.some((d) => d.ask === '수수료'));
  assert.ok(!JSON.stringify(store.v).includes('10만'));
  assert.equal(out.user.applied.ver, 'v0.2');
  const lines = userSpLines(store.v, card().callCode);
  assert.ok(lines.some((l) => l.includes('설계도서') && l.includes('통화 기반')));
  // 부서 쪽: 직원 발화에서 뽑은 보고가 검증을 통과해 SP Author 로
  assert.equal(reports.length, 1); assert.equal(reports[0].agency_code, '0647283650');
  assert.equal(validateReport(reports[0]).items.length, 1);
  const plan = planDiffusion(reports[0], { index, codes });
  assert.equal(plan.batches[0].tier, 'T0');   // 1건 — 자동으로는 이 부서에만. 전국은 서로 다른 부서 3곳이 쌓일 때
  assert.ok(pdv.agency.some((r) => r.type === 'self_learning'));
  // 되돌리기
  assert.equal(await rollbackUserLearning(store, out.user.applied.noteId), true); assert.equal(store.v.notes.length, 0);
});

test('관문: 사람 승인 없이는 걸지 않는다 / 인식 신뢰도가 낮으면 학습하지 않는다', async () => {
  await assert.rejects(() => run({ approval: { by: 'ai' } }), (e) => e.code === 'HUMAN_ONLY');
  const lowAll = await run({ script: STAFF.map((s) => ({ ...s, confidence: 0.45 })) });   // 구간은 남지만 평균이 낮다
  assert.equal(lowAll.out.transcript.meta.lowConfidence, true);
  assert.equal(lowAll.reports.length, 0); assert.equal(lowAll.out.dept.skipped, '음성 인식 신뢰도 낮음');
  assert.equal(lowAll.out.user.learning.items.length, 0); assert.ok(lowAll.out.user.learning.notice);
});

test('녹음→문자: 2채널은 채널이 화자, 같은 화자 연속 조각은 한 발화', async () => {
  const rec = { channels: 2, tracks: { navi: JSON.stringify([{ start: 0, end: 2, text: '안녕하세요', confidence: 0.9 }]), staff: JSON.stringify([{ start: 3, end: 4, text: '네', confidence: 0.9 }, { start: 4, end: 6, text: '말씀하세요', confidence: 0.9 }, { start: 7, end: 8, text: '잡음', confidence: 0.1 }]) } };
  const r = await transcribeRecording(rec, mockStt());
  assert.deepEqual(r.turns.map((t) => [t.who, t.text]), [['navi', '안녕하세요'], ['staff', '네 말씀하세요']]);
  assert.equal(r.meta.droppedSegments, 1);
});
