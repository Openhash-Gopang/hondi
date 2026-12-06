// 안드로이드 앱 소비 전용 모드(store-mode.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../store-mode.js', import.meta.url), 'utf8');
const BASE = 'https://naviweb.kr/webapp.html';

function load(href, { referrer = '', store = {}, reply = () => new Response('{}') } = {}) {
  const calls = { alerts: [], opened: [], fetched: [], replaced: null, classes: [], styles: [], listeners: [] };
  const u = new URL(href);
  const win = {
    URL, Response,
    location: { href, search: u.search, replace: (x) => { calls.replaced = x; } },
    sessionStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    document: {
      referrer,
      documentElement: { style: {}, classList: { add: (c) => calls.classes.push(c) } },
      head: { appendChild: (e) => calls.styles.push(e) },
      createElement: () => ({}),
      addEventListener: (...a) => calls.listeners.push(a),
    },
    alert: (m) => calls.alerts.push(m),
    open: (x) => { calls.opened.push(x); return {}; },
    fetch: async (input, init) => { calls.fetched.push([input, init]); return reply(); },
  };
  const original = { open: win.open, fetch: win.fetch };
  win.window = win; win.globalThis = win;
  vm.runInNewContext(SRC, win);
  return { win, calls, original, store, api: win.NaviStore };
}

test('일반 웹은 아무것도 바꾸지 않는다', () => {
  for (const href of [BASE, BASE + '?pwa=1', 'https://naviweb.kr/pay-code.html', 'https://naviweb.kr/desktop.html', BASE + '?app=playground']) {
    const r = load(href);
    assert.equal(r.api.inApp, false, href);
    assert.equal(r.win.open, r.original.open);
    assert.equal(r.win.fetch, r.original.fetch);
    assert.equal(r.calls.replaced, null);
    assert.deepEqual([r.calls.classes.length, r.calls.styles.length, r.calls.listeners.length], [0, 0, 0]);
    assert.deepEqual(r.store, {});
  }
});

test('앱 표식·referrer·같은 탭의 이전 판별로 앱 모드가 된다', () => {
  assert.equal(load(BASE + '?app=play&fcm=abc').api.inApp, true);
  assert.equal(load(BASE, { referrer: 'android-app://kr.naviweb.app/' }).api.inApp, true);
  assert.equal(load(BASE, { store: { nv_store_app: '1' } }).api.inApp, true);
  assert.equal(load(BASE, { referrer: 'android-app://com.other.app/' }).api.inApp, false);
});

test('결제 화면 직접 주소와 PC 소개 화면은 앱 홈으로 돌려보낸다', () => {
  for (const p of ['/pay-code.html', '/receive-payment', '/usage.html', '/billing_tab_section.html', '/desktop.html#mail', '/desktop', '/pricing.html', '/pricing', '/manual.html', '/manual']) {
    assert.equal(load('https://app.naviweb.kr' + p, { store: { nv_store_app: '1' } }).calls.replaced, '/webapp.html', p);
  }
  assert.equal(load('https://naviweb.kr/profile.html?app=play').calls.replaced, null);
});

test('결제 링크·창·API 를 막고 일반 요청은 그대로 보낸다', async () => {
  const r = load(BASE + '?app=play');
  assert.equal(r.win.open('https://gdc.naviweb.kr/charge.html'), null);
  assert.equal(r.win.open('/pay-code.html'), null);
  assert.equal(r.calls.alerts.length, 2);
  r.win.open('https://example.com/usage.html');
  assert.deepEqual(r.calls.opened, ['https://example.com/usage.html']);

  for (const p of ['/wallet/gdc-transfer', '/biz/charge-info', '/biz/charge-request', '/biz/charge-self-report', '/biz/plan-request']) {
    const res = await r.win.fetch('https://hondi-proxy.tensor-city.workers.dev' + p, { method: 'POST' });
    assert.equal(res.status, 403, p);
    assert.equal((await res.json()).error, 'NOT_AVAILABLE_IN_APP');
  }
  assert.equal(r.calls.fetched.length, 0);
  await r.win.fetch('/profile', { method: 'POST', body: '{"a":1}' });
  assert.equal(r.calls.fetched[0][1].body, '{"a":1}');
});

test('결제 필요(402) 응답의 충전·플랜 권유 문장은 상태 문장으로 바꾼다', async () => {
  const r = load(BASE + '?app=play');
  const cases = [
    [{ error: 'PLAN_USAGE_EXHAUSTED', message: '상위 플랜으로 올려 주세요' }, r.api.QUOTA_TEXT],
    [{ ok: false, error: 'INSUFFICIENT_BALANCE', message: '충전 후 다시', detail: { a: 1 } }, r.api.QUOTA_TEXT],
    [{ ok: false, error: 'DEPOSIT_REQUIRED', message: '입금', detail: '입금' }, r.api.STATUS_TEXT],
  ];
  for (const [body, want] of cases) {
    const s = load(BASE + '?app=play', { reply: () => new Response(JSON.stringify(body), { status: 402 }) });
    const res = await s.win.fetch('/deepseek', { method: 'POST' });
    const j = await res.json();
    assert.equal(res.status, 402);
    assert.equal(j.error, body.error);
    assert.equal(j.message, want);
    assert.doesNotMatch(JSON.stringify(j), /충전|플랜|입금/);
  }
  const plain = load(BASE + '?app=play', { reply: () => new Response('충전하세요', { status: 402 }) });
  assert.equal((await (await plain.win.fetch('/x')).json()).message, r.api.STATUS_TEXT);
});

test('AI 요청에 앱 이용 규칙을 한 번만 더한다', async () => {
  const r = load(BASE + '?app=play');
  const url = 'https://hondi-proxy.tensor-city.workers.dev/deepseek';
  await r.win.fetch(url, { method: 'POST', body: JSON.stringify({ model: 'm', messages: [{ role: 'system', content: 'SP' }, { role: 'user', content: '충전' }] }) });
  const sent = JSON.parse(r.calls.fetched[0][1].body);
  assert.equal(sent.messages.length, 2);
  assert.ok(sent.messages[0].content.startsWith('SP\n\n'));
  assert.ok(sent.messages[0].content.endsWith(r.api.AI_RULE));
  assert.equal(r.api.withAiRule(url, r.calls.fetched[0][1].body, BASE), r.calls.fetched[0][1].body);
  const noSys = JSON.parse(r.api.withAiRule(url, '{"messages":[{"role":"user","content":"x"}]}', BASE));
  assert.equal(noSys.messages[0].role, 'system');
  assert.equal(r.api.withAiRule(url, 'not json', BASE), 'not json');
});

test('폰 화면은 다른 스크립트보다 먼저 store-mode.js 를 불러온다', () => {
  for (const f of ['webapp', 'left-menu', 'right-menu', 'pay-code', 'receive-payment', 'usage', 'profile', 'pdv', 'schedule', 'community', 'citizen-report', 'user-manual', 'desktop']) {
    const html = fs.readFileSync(new URL(`../${f}.html`, import.meta.url), 'utf8');
    const first = html.match(/<script\b[^>]*>/i);
    assert.match(first?.[0] ?? '', /src="\/store-mode\.js\?v=\d+"/, f);
  }
});

test('안드로이드 앱은 모든 실행 주소에 app=play 를 붙이고, 결제 알림은 앱 기기에 보내지 않는다', () => {
  const kt = fs.readFileSync(new URL('../android/app/src/main/java/kr/naviweb/app/MainActivity.kt', import.meta.url), 'utf8');
  assert.match(kt, /appendQueryParameter\("app", "play"\)/);
  assert.match(kt, /webapp\.html\?pwa=1&app=play/);
  const worker = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(worker, /_STORE_HIDDEN_PUSH_TAGS = new Set\(\['gdc-low-balance', 'gdc-charge-confirmed', 'referral-reward'\]\)/);
});

test('앱(FCM) 설치 계정은 같은 폰의 웹 푸시를 건너뛰고, 결제 알림 규칙·PC 웹 푸시는 그대로이며, 앱 안에서는 웹 안내가 뜨지 않는다 (2026-12-07)', () => {
  const w = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  const i = w.indexOf('async function _sendPushToGuid');
  const fn = w.slice(i, i + 3500);
  assert.match(fn, /!_STORE_HIDDEN_PUSH_TAGS\.has\(tag\) && devices\.some\(d => _isFcmSub\(d\.subscription\)\)/);
  assert.match(fn, /_isFcmSub\(d\.subscription\) \|\| d\.deviceType !== 'mobile'/);
  assert.match(fn, /if \(_keep\.length\) devices = _keep/);
  const ng = fs.readFileSync(new URL('../src/gopang/ui/notify-gate.js', import.meta.url), 'utf8');
  assert.match(ng, /window\.NaviStore && window\.NaviStore\.inApp/);
  const ig = fs.readFileSync(new URL('../src/pwa/install-gate.js', import.meta.url), 'utf8');
  assert.match(ig, /inAndroidApp = !!\(window\.NaviStore && window\.NaviStore\.inApp\)/);
  assert.match(ig, /skipped \|\| inAndroidApp\) return/);
});
