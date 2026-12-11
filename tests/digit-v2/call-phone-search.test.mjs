import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { phonesIn, candidatesFromSearch, handleFindPhone, recordVerifiedPhone, verifiedPhones, validAgencyPhone } from '../../src/worker/call-phone-search.js';

const res = {
  answer_box: null, knowledge_graph: null,
  organic: [
    { title: '건축과 - 제주시청', link: 'https://www.jejusi.go.kr/dept/building', snippet: '제주시청 도시건설국 건축과 건축허가 문의 전화 064-728-3650 팩스 064-728-3659' },
    { title: '블로그: 제주 건축 후기', link: 'https://blog.example.com/a', snippet: '제주시청 건축과에 물어보니 064-111-2222 라고 하더라구요' },
    { title: '다른 기관', link: 'https://x.go.kr/', snippet: '서귀포시 민원실 064-760-2000' },
    { title: '휴대전화', link: 'https://y.example.com', snippet: '제주시청 건축과 담당 010-1234-5678' },
  ],
};
test('번호 추출: 지역번호만, 휴대전화·긴 숫자열은 제외', () => {
  assert.deepEqual(phonesIn('전화 064-728-3650, 02-120, 010-1234-5678, 1234064-728-36501').map((x) => x.phone), ['064-728-3650']);
  assert.deepEqual(phonesIn('(064) 728 3650').map((x) => x.phone), ['064-728-3650']);
});
test('후보: 기관·부서가 글에 있는 것만, 공식 사이트·부서 근처 번호가 앞', () => {
  const c = candidatesFromSearch(res, '제주시청', '건축과');
  assert.equal(c[0].phone, '064-728-3650'); assert.equal(c[0].official, true);
  assert.ok(c.some((x) => x.phone === '064-111-2222' && !x.official));
  assert.ok(!c.some((x) => x.phone === '064-760-2000'));   // 다른 기관
  assert.ok(!c.some((x) => /^010/.test(x.phone)));
  assert.deepEqual(candidatesFromSearch(null, '제주시청', '건축과'), []);
});
const cors = {};
const req = (b) => ({ json: async () => b });
test('엔드포인트: 인증 필요, 기관 필수, 검색 오류 전달, 정상 응답에는 점수를 빼고 돌려준다', async () => {
  const ok = async () => ({ ok: true, guid: 'g' });
  const r1 = await handleFindPhone(req({ agency: '제주시청' }), {}, cors, { resolveAuth: async () => ({ ok: false, status: 401, code: 'TOKEN_EXPIRED', message: 'x' }), search: async () => res });
  assert.equal(r1.status, 401);
  const r2 = await handleFindPhone(req({ dept: '건축과' }), {}, cors, { resolveAuth: ok, search: async () => res }); assert.equal(r2.status, 400);
  const r3 = await handleFindPhone(req({ agency: '제주시청' }), {}, cors, { resolveAuth: ok, search: async () => ({ ok: false, status: 429, error: 'DAILY_BUDGET_EXCEEDED', message: '한도' }) });
  assert.equal(r3.status, 429);
  let q = ''; const r4 = await handleFindPhone(req({ agency: '제주시청', dept: '건축과' }), {}, cors, { resolveAuth: ok, search: async (e, s) => { q = s; return res; } });
  const j = await r4.json(); assert.equal(q, '제주시청 건축과 전화번호'); assert.equal(j.ok, true); assert.equal(j.candidates[0].phone, '064-728-3650'); assert.ok(!('score' in j.candidates[0]));
});
test('worker.js 배선', () => {
  const w = readFileSync(new URL('../../worker.js', import.meta.url), 'utf8');
  assert.match(w, /pathname === '\/call\/find-phone'/); assert.match(w, /_performWebSearchCore\(e, ctx, q\)/);
});

const memKv = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? JSON.parse(m.get(k)) : null), put: async (k, v) => { m.set(k, v); }, _m: m }; };
test('통화 확인 기록: 번호 형식 검사, 확인 횟수 누적, 많은 쪽이 앞', async () => {
  const kv = memKv();
  assert.equal(validAgencyPhone('010-1234-5678'), false); assert.equal(validAgencyPhone('064-728-3650'), true);
  assert.equal(await recordVerifiedPhone(kv, { agency: '제주시청', dept: '건축과', phone: '010-1234-5678' }), false);
  assert.equal(await recordVerifiedPhone(kv, { agency: '제주시청', dept: '건축과', phone: '064-728-3650', title: '건축과', link: 'https://www.jejusi.go.kr/x' }), true);
  await recordVerifiedPhone(kv, { agency: '제주시 청', dept: '건축과', phone: '064-728-3650' });   // 공백이 달라도 같은 키
  await recordVerifiedPhone(kv, { agency: '제주시청', dept: '건축과', phone: '064-111-2222' });
  const v = await verifiedPhones(kv, '제주시청', '건축과');
  assert.equal(v[0].phone, '064-728-3650'); assert.equal(v[0].n, 2); assert.equal(v[1].n, 1);
  assert.deepEqual(await verifiedPhones(kv, '서귀포시청', '건축과'), []);
});
test('조회: 확인된 번호가 있으면 웹 검색 없이 돌려준다', async () => {
  const kv = memKv(); await recordVerifiedPhone(kv, { agency: '제주시청', dept: '건축과', phone: '064-728-3650' });
  let searched = 0;
  const r = await handleFindPhone({ json: async () => ({ agency: '제주시청', dept: '건축과' }) }, {}, {}, { resolveAuth: async () => ({ ok: true }), search: async () => { searched++; return res; }, kv });
  const j = await r.json(); assert.equal(searched, 0); assert.equal(j.via, 'verified'); assert.equal(j.candidates[0].verified, true);
});
test('녹음 업로드: 웹에서 찾은 번호 + 직원 목소리 확인 → 기록, 직원 없음·웹 아님 → 기록 안 함', async () => {
  const { handleCallRecordingUpload } = await import('../../src/worker/call-recording.js');
  const mk = (extra, who) => ({ json: async () => Object.assign({ audio: 'QUJD', task: { agency: '제주시청', dept: '건축과', ask: ['절차'] } }, extra) });
  const base = (labels) => ({ resolveAuth: async () => ({ ok: true }), stt: async () => ({ text: 'a b', segments: [{ text: '여보세요' }, { text: '건축과입니다' }] }), llm: async () => labels, extractUser: async () => ({ items: [], unanswered: [] }), mask: (s) => ({ text: s }) });
  const rec = []; const dep = (labels) => Object.assign(base(labels), { recordPhone: async (r) => { rec.push(r); return true; } });
  const staff = [{ i: 0, who: 'navi' }, { i: 1, who: 'staff' }];
  let r = await handleCallRecordingUpload(mk({ phone: '064-728-3650', phoneSource: 'web' }), {}, {}, dep(staff)); let j = await r.json();
  assert.equal(rec.length, 1); assert.equal(rec[0].phone, '064-728-3650'); assert.equal(j.phoneRecorded, true);
  await handleCallRecordingUpload(mk({ phone: '064-728-3650', phoneSource: 'user' }), {}, {}, dep(staff)); assert.equal(rec.length, 1);
  await handleCallRecordingUpload(mk({ phone: '064-728-3650', phoneSource: 'web' }), {}, {}, dep([{ i: 0, who: 'navi' }])); assert.equal(rec.length, 1);
});
