import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDestination, reserveCall, handleCallLiveStart, handleCallLiveResult, DAILY_LIMIT } from '../../src/worker/call-live.js';

const memKv = () => { const m = new Map(); return { get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, _m: m }; };
const okAuth = async () => ({ ok: true, guid: 'g-1' });
const env = () => ({ TWILIO_ACCOUNT_SID: 'ACx', TWILIO_AUTH_TOKEN: 't', TWILIO_FROM: '+821000000000', PUBLIC_BASE_URL: 'https://p.example/', CALL_KV: memKv() });
const req = (b) => ({ json: async () => b });
const body = (x = {}) => Object.assign({ agency: '제주시청', dept: '건축과', ask: ['건축허가 절차'], phone: '064-728-3650', confirm: true }, x);

test('발신 대상: 국내 유선·인터넷전화·대표번호만', () => {
  assert.deepEqual(checkDestination('064-728-3650'), { ok: true, e164: '+82647283650' });
  assert.equal(checkDestination('+82 2-120').ok, false);
  assert.equal(checkDestination('02-1234-5678').e164, '+82212345678');
  assert.equal(checkDestination('070-1234-5678').ok, true);
  assert.equal(checkDestination('1588-1234').e164, '+8215881234');
  for (const bad of ['112', '119', '010-1234-5678', '060-700-1234', '080-123-4567', '00-1-212-555-0100', '', '12345', '+1 212 555 0100'])
    assert.equal(checkDestination(bad).ok, false, bad);
});
test('하루 한도: 이용자별·날짜별', async () => {
  const kv = memKv(); const t = new Date('2026-12-11T03:00:00Z');
  for (let i = 1; i <= DAILY_LIMIT; i++) assert.equal((await reserveCall(kv, 'g-1', t)).used, i);
  assert.equal((await reserveCall(kv, 'g-1', t)).ok, false);
  assert.equal((await reserveCall(kv, 'g-2', t)).ok, true);                                  // 다른 이용자
  assert.equal((await reserveCall(kv, 'g-1', new Date('2026-12-12T03:00:00Z'))).ok, true);   // 다음 날
});
test('시작: 로그인·승인·형식·설정 검사, 성공하면 Twilio 에 한 번만 건다', async () => {
  const e = env(); const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, body: new URLSearchParams(init.body) }); return { ok: true, text: async () => '' }; };
  const run = (b, ev = e, ra = okAuth) => handleCallLiveStart(req(b), ev, {}, { resolveAuth: ra, fetchFn });
  assert.equal((await run(body(), e, async () => ({ ok: false, status: 401, code: 'LOGIN_REQUIRED' }))).status, 401);
  assert.equal((await run(body({ confirm: undefined }))).status, 400);
  assert.equal((await run(body({ phone: '010-1234-5678' }))).status, 400);
  assert.equal((await run(body({ ask: [] }))).status, 400);
  assert.equal((await run(body(), { ...e, TWILIO_FROM: '' })).status, 503);
  assert.equal(calls.length, 0);
  const r = await run(body({ ask: ['a<script>', 'b'] })); const j = await r.json();
  assert.equal(r.status, 200); assert.equal(j.remaining, DAILY_LIMIT - 1); assert.equal(calls.length, 1);
  assert.equal(calls[0].body.get('To'), '+82647283650'); assert.equal(calls[0].body.get('From'), '+821000000000'); assert.equal(calls[0].body.get('Record'), 'true');
  const s = JSON.parse(e.CALL_KV._m.get('s:' + j.session)); assert.equal(s.owner, 'g-1'); assert.equal(s.auth.live, true); assert.ok(!/[<>]/.test(s.auth.questions[0]));
});
test('시작: 한도를 넘으면 429, Twilio 가 거절하면 502', async () => {
  const e = env(); const fetchFn = async () => ({ ok: true, text: async () => '' });
  for (let i = 0; i < DAILY_LIMIT; i++) await handleCallLiveStart(req(body()), e, {}, { resolveAuth: okAuth, fetchFn });
  assert.equal((await handleCallLiveStart(req(body()), e, {}, { resolveAuth: okAuth, fetchFn })).status, 429);
  const r = await handleCallLiveStart(req(body()), env(), {}, { resolveAuth: okAuth, fetchFn: async () => ({ ok: false, status: 400, text: async () => 'x' }) });
  assert.equal(r.status, 502);
});
test('결과: 통화를 시작한 이용자만 본다', async () => {
  const e = env(); const fetchFn = async () => ({ ok: true, text: async () => '' });
  const j = await (await handleCallLiveStart(req(body()), e, {}, { resolveAuth: okAuth, fetchFn })).json();
  const get = (guid, session = j.session) => handleCallLiveResult(req({ session }), e, {}, { resolveAuth: async () => ({ ok: true, guid }) });
  assert.equal((await get('g-1')).status, 200);
  assert.equal((await get('g-2')).status, 404);
  assert.equal((await get('g-1', 'zz')).status, 400);
});
test('시험 통화 고지는 시험에만 붙고, 실제 통화에는 붙지 않는다', async () => {
  const { readFileSync } = await import('node:fs');
  const h = readFileSync(new URL('../../src/worker/call-handler.js', import.meta.url), 'utf8');
  assert.match(h, /s\.auth\.live \? '' : ' 시험 통화입니다\.'/);
});
