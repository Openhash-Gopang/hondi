import test from 'node:test';
import assert from 'node:assert/strict';
import { handleCallRecordingUpload, toPieces, labelPieces, MAX_AUDIO_B64 } from '../../src/worker/call-recording.js';

const req = (body) => new Request('https://x.test/call/recording-upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const PIECES = ['안녕하세요, 저는 사용자 님의 AI 비서입니다. 이 통화는 기록됩니다.', '건축허가 신청 절차를 알려 주세요.', '건축허가는 건축과에서 접수하고 설계도서를 제출하셔야 합니다.', '고맙습니다.'];
const stt = async () => ({ text: PIECES.join(' '), segments: PIECES.map((text) => ({ text })) });
const llm = async () => [{ i: 0, who: 'navi' }, { i: 1, who: 'navi' }, { i: 2, who: 'staff' }, { i: 3, who: 'navi' }];
const task = { agency: '제주시청', dept: '건축과', ask: ['건축허가 신청 절차를 알려 주세요'] };

test('toPieces: segments 우선, 없으면 문장부호로 쪼갠다', () => {
  assert.deepEqual(toPieces({ segments: [{ text: ' 가 ' }, { text: '' }, { text: '나' }] }), ['가', '나']);
  assert.deepEqual(toPieces({ text: '첫째입니다. 둘째인가요? 셋째' }), ['첫째입니다.', '둘째인가요?', '셋째']);
});

test('화자 나누기: 모델 응답만 반영하고 잘못된 값·범위 밖은 무시', async () => {
  const out = await labelPieces(['a', 'b'], { llm: async () => [{ i: 0, who: 'staff' }, { i: 1, who: 'x' }, { i: 9, who: 'navi' }] });
  assert.deepEqual(out.map((x) => x.who), ['staff', 'unknown']);
});

test('업로드: 전사 → 화자 나누기 → 직원 발화 인용이 있는 항목만 학습안에 남는다', async () => {
  const extractUser = async () => ({ items: [{ ask: task.ask[0], answer: '건축과에서 접수, 설계도서 제출', quote: '건축과에서 접수하고 설계도서를 제출하셔야 합니다' }, { ask: '지어낸 질문', answer: '없던 말', quote: '직원이 하지 않은 말' }], nextSteps: ['설계도서 준비'] });
  const r = await handleCallRecordingUpload(req({ audio: 'QUJD', task }), {}, {}, { stt, llm, extractUser });
  const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.ok, true); assert.equal(j.needsReview, true);
  assert.equal(j.transcript.length, 4);
  assert.equal(j.user.items.length, 1); assert.equal(j.user.dropped.length, 1);   // 지어낸 인용은 버린다
  assert.match(j.user.items[0].label, /통화 기반/);
});

test('업로드: 직원 발화를 구분하지 못하면 학습안을 만들지 않는다', async () => {
  const j = await (await handleCallRecordingUpload(req({ audio: 'QUJD', task }), {}, {}, { stt, llm: async () => [] })).json();
  assert.equal(j.user, null); assert.match(j.notice, /구분하지 못해/);
});

test('업로드: 인증 실패·빈 오디오·너무 큰 파일·STT 없음·STT 오류·무음', async () => {
  assert.equal((await handleCallRecordingUpload(req({ audio: 'QUJD' }), {}, {}, { stt, resolveAuth: async () => ({ ok: false, status: 401, code: 'BAD_SIG' }) })).status, 401);
  assert.equal((await handleCallRecordingUpload(req({}), {}, {}, { stt })).status, 400);
  assert.equal((await handleCallRecordingUpload(req({ audio: 'A'.repeat(MAX_AUDIO_B64 + 1) }), {}, {}, { stt })).status, 413);
  assert.equal((await handleCallRecordingUpload(req({ audio: 'QUJD' }), {}, {}, {})).status, 503);
  assert.equal((await handleCallRecordingUpload(req({ audio: 'QUJD' }), {}, {}, { stt: async () => { throw new Error('boom'); } })).status, 502);
  const j = await (await handleCallRecordingUpload(req({ audio: 'QUJD', task }), {}, {}, { stt: async () => ({ text: '' }) })).json();
  assert.deepEqual(j.transcript, []); assert.match(j.notice, /말소리를 찾지 못/);
});

test('업로드: 모델에 보내기 전 민감 값을 가린다(mask 주입)', async () => {
  let seen;
  const maskedStt = async () => ({ segments: [{ text: '전화는 010-1234-5678 입니다' }] });
  await handleCallRecordingUpload(req({ audio: 'QUJD', task }), {}, {}, { stt: maskedStt, mask: (s) => ({ text: s.replace(/01\d-\d{3,4}-\d{4}/, '(가림)') }), llm: async (_sys, user) => { seen = user; return []; } });
  assert.ok(seen.includes('(가림)') && !seen.includes('1234-5678'));
});
