import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneIssueNotice, PHONE_ISSUE_TEXT } from '../src/gopang/ai/phone-issue-notice.js';
import { agentTaskFromReply, stripTags, assistNote } from '../src/worker/kmail-assist.js';
const phone = { ua: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36' };

test('폰의 발급 지시만 안내한다', () => {
  for (const t of ['등본 발급해 줘', '주민등록초본 떼 줘', '가족관계증명서 발급 부탁해']) assert.equal(phoneIssueNotice(t, phone), PHONE_ISSUE_TEXT, t);
  for (const t of ['등본이 뭐야?', '등본 발급 방법 알려줘', '등본 발급하지 마', '안녕']) assert.equal(phoneIssueNotice(t, phone), null, t);
  assert.equal(phoneIssueNotice('등본 발급해 줘', { ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130' }), null);
  assert.equal(phoneIssueNotice('등본 발급해 줘', { ...phone, search: '?embed=1' }), null);
});
test('AGENT_TASK 해석 — 형식이 갖춰져야 하고, 민감 값은 지우고 진행한다(2026-12-06: 일을 버리지 않고 값만 지운다)', () => {
  const r = agentTaskFromReply('[AGENT_TASK: slot=여권 발급 신청; goal=정부24에서 신청 화면까지 진행]\n진행합니다.');
  assert.deepEqual([r.type, r.slot], ['agent', '여권 발급 신청']);
  assert.equal(stripTags('[AGENT_TASK: slot=a; goal=b]\n진행합니다.'), '진행합니다.');
  assert.equal(agentTaskFromReply('[AGENT_TASK: slot=등본]'), null);
  { const t = agentTaskFromReply('[AGENT_TASK: slot=등본; goal=900101-1234567 로 발급]'); assert.ok(t && !/1234567/.test(t.goal) && t.redacted.includes('rrn')); }
  assert.ok(assistNote(0, true).includes('나비웹 도우미: 호출 가능')); assert.ok(!assistNote(0).includes('AGENT_TASK'));
});
