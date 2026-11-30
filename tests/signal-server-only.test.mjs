// 대화 신호 받기가 서버 경유인지, 조회 순서와 상태 확인 응답이 맞는지 확인한다(모의 L1, 네트워크 없음).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('화면 코드는 신호 저장소를 직접 읽거나 구독하지 않는다', () => {
  for (const f of ['src/gopang/ui/p2p-chat.js', 'src/gopang/p2p/webrtc.js', 'src/gopang/p2p/signal-auth.js']) {
    const s = read(f);
    assert.ok(!s.includes('collections/webrtc_signals'), f);
    assert.ok(!s.includes('/api/realtime'), f);
  }
  assert.ok(read('src/gopang/ui/p2p-chat.js').includes("signalPost('/signal/poll'"));
  assert.ok(!read('src/gopang/ui/p2p-chat.js').includes('L1_SIGNAL_BASE'));
});

test('조회는 오래된 신호부터 돌려주고, 상태 확인은 내용을 돌려주지 않는다', async () => {
  const SECRET = 'sec';
  const id = `tid-ceo:${Date.now() + 3600000}`;
  const pvt = id + '.' + crypto.createHmac('sha256', SECRET).update(id).digest('hex');
  const real = globalThis.fetch;
  const seen = [];
  let adminOk = true, profileReads = 0;
  globalThis.fetch = async (url, opts = {}) => {
    url = String(url);
    const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
    if (url.includes('auth-with-password')) return adminOk ? J({ token: 'adm' }) : J({}, 400);
    if (url.includes('/collections/profiles/')) { profileReads++; return J({ items: [{ id: 'p1', guid: 'g-ceo', handle: 'tid-ceo' }] }); }
    if (url.includes('/collections/webrtc_signals/records')) {
      seen.push({ url, auth: (opts.headers || {}).Authorization });
      // L1 은 최신 것부터 돌려준다
      return J({ items: [{ id: 'new', to_guid: 'g-ceo', type: 'ice', payload: 'secret-2' }, { id: 'old', to_guid: 'g-ceo', type: 'answer', payload: 'secret-1' }] });
    }
    return J({ items: [] });
  };
  try {
    const w = (await import('../worker.js?signal-server-only')).default;
    const env = { PHONE_VERIFY_SECRET: SECRET, SIMPLE_AUTH_TEST: '1', L1_ADMIN_EMAIL: 'a', L1_ADMIN_PASSWORD: 'b' };
    const call = async (path, body, method = 'POST', e = env) => {
      const r = await w.fetch(new Request('https://x.test' + path, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) }), e, { waitUntil() {} });
      return { s: r.status, text: await r.text() };
    };
    let r = await call('/signal/poll', { phone_verify_token: pvt });
    assert.equal(r.s, 200, r.text);
    assert.deepEqual(JSON.parse(r.text).signals.map(x => x.id), ['old', 'new']);
    assert.equal(seen.at(-1).auth, 'Bearer adm');
    const before = profileReads;
    r = await call('/signal/poll', { phone_verify_token: pvt });
    assert.equal(r.s, 200);
    assert.equal(profileReads, before, '60초 안의 같은 증명은 다시 확인하지 않는다');
    r = await call('/signal/poll', { phone_verify_token: pvt + 'x' });
    assert.equal(r.s, 401);

    r = await call('/signal/health', null, 'GET');
    const h = JSON.parse(r.text);
    assert.deepEqual([h.ok, h.admin_token, h.store_read, h.receive], [true, true, true, 'server']);
    assert.ok(!r.text.includes('secret') && !r.text.includes('g-ceo'));
    assert.ok(seen.at(-1).url.includes('fields=id') && seen.at(-1).url.includes('perPage=1'));
  } finally { globalThis.fetch = real; }
});
