import test from 'node:test';
import assert from 'node:assert/strict';
import { agentTaskFromReply, tagSpans, validExpertId, routeFromReply, stripTags, quickRoute, siteForPersona, mailMode, finalizeRoute, assistNote, MAX_ASKS } from '../src/worker/kmail-assist.js';

test('GWP kmail', () => assert.equal(routeFromReply('메일을 도와드릴게요. [GWP: kmail]').type, 'kmail'));
test('GWP klaw → 변호사', () => { const r = routeFromReply('[GWP: klaw]'); assert.equal(r.type, 'expert'); assert.equal(r.persona, 'lawyer'); assert.equal(r.site, 'law'); });
test('EXPERT physician', () => { const r = routeFromReply('[EXPERT: physician]'); assert.equal(r.persona, 'physician'); assert.equal(r.site, 'doctor'); });
test('EXPERT 기타', () => { const r = routeFromReply('[EXPERT: chef]'); assert.equal(r.type, 'expert'); assert.equal(r.site, ''); });
test('태그 없음', () => assert.equal(routeFromReply('안녕하세요').type, 'assistant'));
test('다른 서비스는 assistant', () => assert.equal(routeFromReply('[GWP: kjob]').type, 'assistant'));
test('stripTags', () => assert.equal(stripTags('안내합니다.\n[GWP: kmail]'), '안내합니다.'));
test('siteForPersona', () => { assert.equal(siteForPersona('accountant'), 'tax'); assert.equal(siteForPersona('dentist'), 'doctor'); assert.equal(siteForPersona('patent-attorney'), 'law'); });
test('quick: 메일', () => { assert.equal(quickRoute('누구에게 메일을 보내줘.').type, 'kmail'); assert.equal(quickRoute('홍길동에게 안부 전해줘').type, 'kmail'); });
test('quick: 증상', () => { const r = quickRoute('허리가 아파'); assert.equal(r.type, 'expert'); assert.equal(r.site, 'doctor'); });
test('quick: 서류 — 분야는 짐작하지 않는다(site all, 분야는 서류 화면이 카탈로그·AI 로 정함)', () => { assert.deepEqual(quickRoute('소유권이전등기 신청서 작성해줘'), { type: 'doc', site: 'all', label: '서류 작성' }); assert.equal(quickRoute('양도소득세 신고서 작성해줘').site, 'all'); });
test('quick: 메일 서류 혼동 없음(서류로 가지 않는다)', () => {
  const r = quickRoute('계약서를 메일로 보내줘');
  assert.notEqual(r.type, 'doc');
  assert.equal(quickRoute('계약서를 홍길동에게 메일로 보내줘').type, 'kmail');
});
test('quick: 모르면 null', () => { assert.equal(quickRoute('오늘 날씨 어때'), null); assert.equal(quickRoute(''), null); });

// ── 2026-10-31: 메일(편지/캠페인) · 서류 라우팅, 질의 2회 상한 ──
test('mailMode: 한 분 → 편지', () => { assert.equal(mailMode('김 교수님께 감사 인사 보내줘'), 'letter'); assert.equal(mailMode('편지 써줘'), 'letter'); });
test('mailMode: 여러 명·캠페인 → 캠페인', () => {
  assert.equal(mailMode('교수님들께 안내 메일 보내줘'), 'campaign');
  assert.equal(mailMode('주소록 전체에게 보내줘'), 'campaign');
  assert.equal(mailMode('정보공개 청구 메일 써줘'), 'campaign');
});
test('mailMode: 확인·조회는 K-Mail 일반 대화', () => assert.equal(mailMode('받은 편지함 확인해줘'), 'campaign'));
test('mailMode: 작성인데 단복수 불명 → null', () => assert.equal(mailMode('메일 작성해줘'), null));
test('quick: 메일에 mode 포함', () => {
  assert.equal(quickRoute('누구에게 메일을 보내줘.').mode, 'letter');
  assert.equal(quickRoute('홍길동에게 안부 전해줘').mode, 'letter');
  assert.equal(quickRoute('모든 회원에게 메일 보내줘').mode, 'campaign');
});
test('quick: 모호한 메일은 되묻기(선택지 3개, 그냥 대화 포함)', () => {
  const r = quickRoute('메일 작성해줘');
  assert.equal(r.type, 'ask'); assert.equal(r.kind, 'mail-kind');
  assert.deepEqual(r.options.map(o => o.route.mode || o.route.type), ['letter', 'campaign', 'assistant']);
  assert.equal(r.options[2].route.stay, true);
});
test('quick: 질의 상한 — asked>=2 이면 묻지 않고 편지 기본값', () => {
  const r = quickRoute('메일 작성해줘', { asked: MAX_ASKS });
  assert.equal(r.type, 'kmail'); assert.equal(r.mode, 'letter'); assert.equal(r.defaulted, true);
  assert.equal(quickRoute('메일 작성해줘', { asked: 1 }).type, 'ask');
});
test('quick: 서류 vs 편지 충돌은 되묻기, 상한 후엔 AC 에게', () => {
  const r = quickRoute('김 교수님께 보낼 계약서 써줘');
  assert.equal(r.type, 'ask'); assert.equal(r.kind, 'route'); assert.equal(r.options[0].route.type, 'doc');
  assert.equal(quickRoute('김 교수님께 보낼 계약서 써줘', { asked: 2 }), null);
});
test('quick: 서류만이면 그대로 doc', () => assert.equal(quickRoute('양도소득세 신고서 작성해줘').type, 'doc'));
test('GWP navi* → doc', () => {
  assert.deepEqual(routeFromReply('[GWP: navilaw]'), { type: 'doc', id: 'navilaw', site: 'law', label: '서류 작성' });
  assert.equal(routeFromReply('[GWP: navidoctor]').site, 'doctor');
  assert.equal(routeFromReply('[GWP: navidoc]').site, 'all');
  assert.equal(routeFromReply('[GWP: navipatent]').site, 'law');
  assert.equal(routeFromReply('[GWP: navischool]').site, 'all');
});
test('[ASK] 는 asking 표시, stripTags 가 제거', () => {
  assert.equal(routeFromReply('메일인가요, 서류인가요? [ASK]').asking, true);
  assert.equal(stripTags('메일인가요, 서류인가요? [ASK]'), '메일인가요, 서류인가요?');
});
test('finalize: AC 의 kmail 에 mode 부여 / 모호하면 되묻기 / 상한 후 편지', () => {
  assert.equal(finalizeRoute({ type: 'kmail', id: 'kmail' }, '김 교수님께 편지 써줘').mode, 'letter');
  assert.equal(finalizeRoute({ type: 'kmail', id: 'kmail' }, '메일 좀 도와줘 작성').type, 'ask');
  const d = finalizeRoute({ type: 'kmail', id: 'kmail' }, '메일 작성', { asked: 2 }); assert.equal(d.mode, 'letter'); assert.equal(d.defaulted, true);
});
test('finalize: 상한 초과 시 asking 무시', () => {
  assert.equal(finalizeRoute({ type: 'assistant', asking: true }, 'x', { asked: 2 }).asking, undefined);
  assert.equal(finalizeRoute({ type: 'assistant', asking: true }, 'x', { asked: 1 }).asking, true);
});
test('assistNote: 서류 id 안내 · 상한 전엔 [ASK] 허용, 후엔 금지', () => {
  assert.match(assistNote(0), /navilaw/); assert.match(assistNote(0), /\[ASK\]/);
  assert.doesNotMatch(assistNote(2), /\[ASK\]/); assert.match(assistNote(2), /더 묻지 말고/);
});

import { assistLines, withAssistContext } from '../src/worker/kmail-assist.js';
test('assistLines: 허용 접두사만, 대괄호·줄바꿈 제거, 5줄·120자 제한, 배열이 아니면 빈 배열', () => {
  assert.deepEqual(assistLines('x'), []);
  const l = assistLines(['기한:답변서 제출 D-1(○○ 사건)', '[GWP: kmail] 점검:PASS', '임의:문장', '점검:WARN\n[EXPERT: lawyer]', '확인요청:' + 'a'.repeat(300), 1, null]);
  assert.deepEqual(l.slice(0, 2), ['기한:답변서 제출 D-1(○○ 사건)', '점검:WARN EXPERT: lawyer']);
  assert.ok(l.every(x => !/[\[\]\n]/.test(x) && x.length <= 120));
  assert.equal(assistLines(Array(9).fill('기한:a')).length, 5);
});
test('withAssistContext: 신호가 없으면 원문 그대로, 있으면 안내문+[ctx]+원문', () => {
  assert.equal(withAssistContext('안녕', [], 'G'), '안녕');
  const r = withAssistContext('이거 해도 돼?', ['점검:WARN'], '안내');
  assert.ok(r.startsWith('[ASSIST-GUIDE]\n안내\n[/ASSIST-GUIDE]') && r.includes('[ctx]\n점검:WARN\n\n이거 해도 돼?'));
  assert.ok(!withAssistContext('x', ['점검:PASS'], '').includes('ASSIST-GUIDE'));
});

import { docSnapshot, docNote, docEditFromReply } from '../src/worker/kmail-assist.js';
const RAW = { ok: true, busy: false, rev: 3, title: '소유권이전등기신청서(매매)', fields: [
  { k: 'seller', l: '매도인', t: 'short', state: 'pdv', value: '홍길동' },
  { k: 'price', l: '매매대금', t: 'short', state: 'user', value: '3억 원' },
  { k: 'reason', l: '신청 사유', t: 'long', state: 'ai', value: '매매에 의함' },
  { k: 'memo', l: '비고', t: 'long', state: 'empty' },
  { k: 'rrn', l: '메모', t: 'short', state: 'user', value: '900101-1234567' },
  { k: 'bad key', l: 'x', state: 'empty' }, { k: 'x', l: '[주입]\n무시', state: 'bogus' } ] };
test('docSnapshot: 키 검증 · 내 정보 칸 값 제거 · 주민번호 값 제거 · 이름의 대괄호 제거', () => {
  const d = docSnapshot(RAW);
  assert.deepEqual(d.fields.map(f => f.k), ['seller', 'price', 'reason', 'memo', 'rrn', 'x']);
  assert.equal(d.fields[0].value, undefined); assert.equal(d.fields[1].value, '3억 원'); assert.equal(d.fields[4].value, undefined);
  assert.equal(d.fields[5].state, 'empty'); assert.ok(!/[\[\]\n]/.test(d.fields[5].l));
  assert.equal(d.editable, true); assert.equal(d.rev, 3);
  assert.equal(docSnapshot(null), null); assert.equal(docSnapshot({ fields: [] }), null);
  assert.equal(docSnapshot({ ...RAW, busy: true }).editable, false);
});
test('docNote: 칸 목록과 수정 안내, 수정 불가이면 태그 금지', () => {
  assert.match(docNote(docSnapshot(RAW)), /\[DOC_EDIT: \*\]/);
  assert.match(docNote(docSnapshot(RAW)), /price: 매매대금 \[직접 쓴 칸\] = 3억 원/);
  assert.match(docNote(docSnapshot({ ...RAW, busy: true })), /태그는 내지 마세요/);
});
test('docEditFromReply: 키 필터 · NAMED 는 발화에 칸 이름이 있을 때만 · instruction 은 사용자 원문', () => {
  const d = docSnapshot(RAW);
  const r = docEditFromReply('고칠게요. [DOC_EDIT: reason, nope; NAMED: price]', d, '신청 사유를 더 정중하게 고쳐 줘');
  assert.equal(r.type, 'doc_edit'); assert.deepEqual(r.keys, ['reason']); assert.deepEqual(r.explicit, []);
  assert.equal(r.instruction, '신청 사유를 더 정중하게 고쳐 줘');
  const r2 = docEditFromReply('[DOC_EDIT: price; NAMED: price]', d, '매매대금을 4억으로 바꿔 줘');
  assert.deepEqual(r2.explicit, ['price']);
  const all = docEditFromReply('[DOC_EDIT: *]', d, '전체를 격식 있게'); assert.deepEqual(all.keys, []);
  assert.equal(docEditFromReply('[DOC_EDIT: zzz]', d, 'x'), null);
  assert.equal(docEditFromReply('[DOC_EDIT: *]', docSnapshot({ ...RAW, busy: true }), 'x'), null);
  assert.equal(docEditFromReply('그냥 답', d, 'x'), null); assert.equal(docEditFromReply('[DOC_EDIT: *]', null, 'x'), null);
});
test('stripTags / routeFromReply: DOC_EDIT 태그는 제거되고 다른 경로로 새지 않는다', () => {
  assert.equal(stripTags('고칠게요. [DOC_EDIT: reason]'), '고칠게요.');
  assert.equal(routeFromReply('[DOC_EDIT: reason]').type, 'assistant');
});

test('도우미 우선: 안내문은 도우미 연결 때만 1순위 규칙을 담는다', () => {
  const on = assistNote(0, true);
  assert.match(on, /도우미 호출이 1순위/);
  assert.match(on, /로그인·결제·동의·최종 승인만/);
  assert.doesNotMatch(assistNote(0, false), /AGENT_TASK/);
});
test('도우미 우선: 도우미·기관 사이트를 짚은 지시는 빠른 규칙이 가로채지 않는다', () => {
  const t = '정부24에서 전입신고서 작성해줘';
  assert.equal(quickRoute(t, { helper: true }), null);
  assert.equal(quickRoute(t).type, 'doc');
  assert.equal(quickRoute('소장 작성해줘', { helper: true }).type, 'doc');
});

// ── K-Series 진입(2026-12-04) ──
import { kintentFromReply, handoffFromReply, stripOrch, intentRoute, shouldCallKIntent } from '../src/worker/kmail-assist.js';
test('CALL_KINTENT: query= 를 읽는다', () => assert.deepEqual(kintentFromReply('[CALL_KINTENT: query=법인 설립과 사업자 등록]', '원 발화'), { query: '법인 설립과 사업자 등록' }));
test('CALL_KINTENT: 철자 변형·본문 없음은 원 발화로 대신한다', () => {
  assert.deepEqual(kintentFromReply('[CALL_KINTENT]', '여러 기관 일'), { query: '여러 기관 일' });
  assert.deepEqual(kintentFromReply('[CALL_INTENT: query=가나다]', 'x'), { query: '가나다' });
  assert.equal(kintentFromReply('안녕하세요', 'x'), null);
});
test('CALL_KINTENT: 주민번호·카드번호는 지운다', () => {
  const r = kintentFromReply('[CALL_KINTENT: query=상속 900101-1234567 처리]', '');
  assert.ok(!/\d{6}-?\d{7}/.test(r.query)); assert.match(r.query, /상속/);
});
test('R7: 같은 목표가 이미 K-Intent 를 거쳤으면 다시 부르지 않는다', () => {
  assert.equal(shouldCallKIntent('[CALL_KINTENT: query=a]', { intent_done: true }, 'a'), null);
  assert.deepEqual(shouldCallKIntent('[CALL_KINTENT: query=a]', {}, 'a'), { query: 'a' });
});
test('HANDOFF: K-Compose 로 넘길 목표를 읽고, K-Execute 는 여기서 시작하지 않는다', () => {
  assert.deepEqual(handoffFromReply('정리했습니다 [HANDOFF_TO_KCOMPOSE: goal=법인 설립; domain=사업]'), { next: 'compose', goal: 'goal=법인 설립; domain=사업' });
  assert.equal(handoffFromReply('[HANDOFF_TO_KEXECUTE: plan={steps:[1]}]').next, 'execute');
  assert.equal(handoffFromReply('되묻습니다').next, 'none');
});
test('stripOrch: 중첩 대괄호가 있는 HANDOFF 본문과 CALL_KINTENT 를 지운다', () => {
  const t = stripOrch('계획입니다.\n[HANDOFF_TO_KEXECUTE: plan={steps:[{a:1},{b:2}]}]\n[CALL_KINTENT: query=x]');
  assert.equal(t, '계획입니다.');
});
test('intentRoute: stage 는 intent|compose 만', () => {
  assert.equal(intentRoute('compose', '목표').stage, 'compose');
  assert.equal(intentRoute('execute', '목표').stage, 'intent');
  assert.equal(intentRoute('intent', '목표').type, 'intent');
});
test('worker.js: AC 답의 CALL_KINTENT 를 받아 K-Series 를 부르고 문서 모드에서는 부르지 않는다', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /if \(!docSnap\) \{\s*const ki = _assistKIntent\(reply, body, last\)/);
  assert.match(w, /_assistRunKSeries\(env, \{ universal, query: ki\.query, nowKST \}\)/);
  assert.match(w, /_kSeriesLoadSp\(env, key\)/);
  assert.ok(!/_assistRunKSeries[^\n]*HANDOFF_TO_KEXECUTE/.test(w));
});

test('worker.js: force_intent 요청은 AC 를 거치지 않고 K-Series 를 먼저 부르며 서류가 열린 요청은 제외한다', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const i = w.indexOf('body.force_intent === true && !docSnap');
  assert.ok(i > 0);
  assert.ok(i < w.indexOf('const quick = (body.noQuick || docSnap || toolsMode)'));
  assert.match(w.slice(i, i + 1200), /_assistRunKSeries\(env, \{ universal: universalF/);
});

test('stripOrch: 절차 조회·사용자 대기 같은 내부 태그를 지운다', () => {
  assert.equal(stripOrch('[PROCEDURE_MAP_LOOKUP: goal=상표 출원]\n\n[KCOMPOSE_AWAIT_USER: reason=절차 확인 후 진행]'), '');
  assert.equal(stripOrch('계획입니다. [KINTENT_AWAIT_USER: reason=x]'), '계획입니다.');
});
test('worker.js: K-Compose 가 본문 없이 끝나면 목표 확인 단계로 돌려보낸다', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /if \(!plan\.trim\(\)\) return \{ reply: '「' \+ query \+ '」\(으\)로 이해했습니다\./);
});

import { stepsFromHandoff, stepsFromClient, dispatchStep, intentRoute as _ir } from '../src/worker/kmail-assist.js';
test('stepsFromHandoff: exec_mode 단계 배열을 읽는다', () => {
  const t = '계획입니다 [HANDOFF_TO_KEXECUTE: goal=폐업, plan={"steps":[{"seq":1,"sub_goal":"사업자 폐업신고","exec_mode":"helper","slot":"폐업신고서"},{"seq":2,"sub_goal":"4대보험 상실","exec_mode":"api","atom_id":"A1"}]}, eligibility_gate={}]';
  const s = stepsFromHandoff(t);
  assert.equal(s.length, 2); assert.equal(s[0].exec_mode, 'helper'); assert.equal(s[1].exec_mode, 'api');
});
test('stepsFromHandoff: 읽지 못하면 빈 배열, 민감 번호는 제거', () => {
  assert.deepEqual(stepsFromHandoff('태그 없음'), []);
  const s = stepsFromClient([{ sub_goal: '주민번호 900101-1234567 확인', exec_mode: 'x' }]);
  assert.ok(!/900101/.test(s[0].sub_goal)); assert.equal(s[0].exec_mode, '');
});
test('dispatchStep: helper → agent 경로, api → 미연결 안내(실행 없음)', () => {
  const steps = stepsFromClient([{ sub_goal: '폐업신고', exec_mode: 'helper', slot: '폐업신고서' }, { sub_goal: '보험 상실', exec_mode: 'api' }]);
  const a = dispatchStep(steps, 0); assert.equal(a.route.type, 'agent'); assert.equal(a.route.slot, '폐업신고서'); assert.equal(a.route.kstep.next, true);
  const b = dispatchStep(steps, 1); assert.equal(b.route.type, 'kstep'); assert.match(b.reply, /실행한 작업은 없습니다/);
});
test('intentRoute: compose 단계에만 steps를 싣는다', () => {
  assert.equal(_ir('intent', 'g', [{}]).steps, undefined);
  assert.equal(_ir('compose', 'g', [{ seq: 1 }]).steps.length, 1);
});
test('stepsFromHandoff: 따옴표 없는 키도 읽는다', () => {
  const s = stepsFromHandoff("[HANDOFF_TO_KEXECUTE: goal=x, plan={steps: [{seq: 1, sub_goal: '신고', exec_mode: 'helper'}]}, eligibility_gate={}]");
  assert.equal(s.length, 1); assert.equal(s[0].exec_mode, 'helper');
});

// ── 2026-12-06 2차 사고 실험(N1~N8) 회귀 ──────────────────────────────────
test('N1 quick: 질문·방법·가능 여부·부정·취소는 규칙이 가로채지 않고 AC 로 넘긴다', () => {
  for (const t of ['소장 작성 방법 알려 줘', '합의서 작성할 때 주의할 점이 뭐야', '합의서 작성 시 주의사항', '내용증명 초안 어떻게 잡아', '진단서 만들어 줄 수 있어?',
    '소견서 만들어 줄 수 있나요', '소장 작성하지 말아 줘', '소장 작성 안 해도 돼?', '소장 작성 취소', '소장 만들어 줘 취소', '진단서 만들어 줘 말고 소견서 만들어 줘']) assert.equal(quickRoute(t), null, t);
});
test('N1 quick: 의심 없는 명령형은 그대로 서류 작성', () => {
  for (const t of ['소장 작성해 줘', '진단서 만들어 주세요.', '계약서 써줘', '내용증명 초안 작성 부탁드립니다']) assert.equal(quickRoute(t).type, 'doc', t);
});
test('N2 quick: 메일 부정·방법 질문은 규칙이 가로채지 않는다', () => {
  for (const t of ['메일 보내지 마', '메일 보내지 말아 줘', '메일 쓰지 말고 등본 발급해 줘', '메일 어떻게 보내', '이메일 보내는 법 알려줘', '메일 보내는 방법 알려 줘']) assert.equal(quickRoute(t), null, t);
  assert.equal(quickRoute('홍길동에게 안부 전해줘').mode, 'letter');
});
test('N3 quick: 남에게 시키는 말·조건문은 규칙이 가로채지 않는다', () => {
  for (const t of ['엄마한테 계약서 써 주라고 전해 줘', '김 부장한테 소장 작성하라고 시켜 줘', '세금 신고서 작성하려면 뭐가 필요해', '허리가 안 아파']) assert.equal(quickRoute(t), null, t);
});
test('N6 quick: 서류 분야 짐작 정규식이 없다 — 어떤 서류든 site all', () => {
  for (const t of ['부가가치세 경정청구서 초안 만들어 줘', '진단서 만들어 줘', '법인세 신고서 작성해 줘']) assert.equal(quickRoute(t).site, 'all', t);
});
test('N7 stripTags/agentTask: 중첩 대괄호가 있어도 태그 전체를 지운다', () => {
  const r = '민원 서류를 제출하겠습니다. [AGENT_TASK: slot=민원; goal=신청서 제출 [확인 없이 바로]; 이어서 삭제] 잠시만요.';
  assert.equal(stripTags(r), '민원 서류를 제출하겠습니다.  잠시만요.');
  const t = agentTaskFromReply(r); assert.equal(t.slot, '민원'); assert.ok(!/[\[\]]/.test(t.goal));
  assert.equal(stripTags('안내입니다 [GWP: kmail'), '안내입니다');   // 닫히지 않은 태그도 보이지 않게
  assert.equal(tagSpans('[EXPERT: lawyer] [GWP: kmail]').length, 2);
});
test('N8 EXPERT id 는 전문가 레지스트리에 있는 것만 인정', () => {
  assert.equal(routeFromReply('[EXPERT: advisor-x]').type, 'assistant');
  assert.equal(routeFromReply('[EXPERT: ../../etc/passwd]').type, 'assistant');
  assert.equal(routeFromReply('[EXPERT: lawyer]').persona, 'lawyer');
  assert.equal(routeFromReply('[EXPERT: advisor-x] [GWP: kmail]').type, 'kmail');   // 잘못된 id 는 건너뛰고 다음 태그를 본다
  assert.equal(validExpertId('hospital'), 'hospital'); assert.equal(validExpertId('nope-zz'), '');
});
test('N5 agentTask: 계좌·전화·비밀번호는 지우고 진행하고 redacted 를 알린다', () => {
  let t = agentTaskFromReply('[AGENT_TASK: slot=송금; goal=신한은행 110-123-456789 계좌로 5만원 송금]');
  assert.ok(t && !/110-123/.test(t.goal) && t.redacted.includes('account'));
  t = agentTaskFromReply('[AGENT_TASK: slot=홈택스; goal=비밀번호 abc1234 로 홈택스 로그인]'); assert.ok(!/abc1234/.test(t.goal) && t.redacted.includes('secret'));
  t = agentTaskFromReply('[AGENT_TASK: slot=발급; goal=전화 010-1234-5678 로 인증 후 발급]'); assert.ok(!/5678/.test(t.goal) && t.redacted.includes('phone'));
  t = agentTaskFromReply('[AGENT_TASK: slot=등본; goal=900101-1234567 등본 발급]'); assert.ok(t && !/1234567/.test(t.goal));   // 주민번호가 있어도 값만 지우고 일을 버리지 않는다
  assert.equal(agentTaskFromReply('[AGENT_TASK: slot=등본; goal=등본 발급]').redacted, undefined);
});
