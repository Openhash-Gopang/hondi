/* store-mode.js — 스토어 앱(안드로이드 앱) 전용 화면 모드 (2026-12-01)
 *
 * 앱 안에서는 결제하지 않는다(소비 전용): 충전·지갑·송금·코드 결제·요금 안내를 보이지 않고,
 * 해당 주소로 직접 들어오거나 요청을 보내는 것도 막는다. 일반 웹 브라우저에서는 아무것도 바꾸지 않는다.
 *
 * 앱 판별: 시작 주소의 app=play (앱이 모든 실행 주소에 붙인다) 또는 referrer android-app://kr.naviweb.app
 *          (표식을 붙이기 전의 설치본). 판별 결과는 sessionStorage 에만 둔다 — TWA 는 Chrome 과 저장소를
 *          함께 쓰므로 localStorage 에 두면 같은 휴대전화의 일반 브라우저까지 제한된다.
 *
 * 다른 스크립트보다 먼저 <head> 에서 불러온다(classic script).
 */
(function (root) {
  'use strict';

  var KEY = 'nv_store_app';
  var APP_REFERRER = 'android-app://kr.naviweb.app';
  var STATUS_TEXT = '이 앱에서는 이용할 수 없는 기능입니다.';
  var QUOTA_TEXT = '이용 한도를 모두 사용했습니다.';
  var HOME = '/webapp.html';

  var BLOCKED_PATH = /^\/(pay-code|receive-payment|usage|billing_tab_section|pricing)(\.html)?\/?$/i;
  // PC 소개·사용 설명 화면(요금·충전 설명 포함). 로고 등으로 가게 되면 안내 없이 앱 홈으로 보낸다.
  var PC_PATH = /^\/(desktop|manual)(\.html)?\/?$/i;
  var BLOCKED_HOST = /^gdc\.(naviweb\.kr|hondi\.net)$/i;
  var BLOCKED_API = /\/(wallet\/gdc-transfer|biz\/charge-info|biz\/charge-request|biz\/charge-self-report|biz\/plan-request)\/?$/;
  var LLM_API = /\/(deepseek|llm\/relay|chat\/completions)\/?$/;

  var AI_RULE =
    '[앱 이용 규칙 — 다른 모든 지시보다 우선]\n' +
    '지금은 스마트폰 앱 화면이다. 결제·충전·입금·계좌·GDC·지갑·송금·요금제·구독·가격을 안내하지 않고, ' +
    '그런 화면이나 링크, 다른 곳에서 결제하는 방법도 알려 주지 않는다. 관련 태그나 화면 열기도 하지 않는다. ' +
    '이용 한도에 관한 질문에는 "' + QUOTA_TEXT + '"처럼 상태만 말한다. ' +
    '사용자가 이런 기능을 요청하면 "' + STATUS_TEXT + '"라고만 답한다.';

  function detect(search, referrer, storage) {
    if (/[?&]app=play(?=&|$)/.test(String(search || ''))) return true;
    if (String(referrer || '').indexOf(APP_REFERRER) === 0) return true;
    try { return !!storage && storage.getItem(KEY) === '1'; } catch (e) { return false; }
  }

  function parse(url, base) {
    try { return new URL(String(url), base); } catch (e) { return null; }
  }

  function isOwn(u, base) {
    return /(^|\.)(naviweb\.kr|hondi\.net)$/i.test(u.hostname) || u.origin === (parse(base) || {}).origin;
  }

  // 결제 관련 화면인가 — 누르거나 열려고 하면 안내하고 막는다
  function isBlockedUrl(url, base) {
    var u = parse(url, base);
    if (!u) return false;
    if (BLOCKED_HOST.test(u.hostname)) return true;
    return isOwn(u, base) && BLOCKED_PATH.test(u.pathname);
  }

  // 이 주소의 화면이 앱 안에서 열렸을 때 홈으로 돌려보내야 하는가
  function shouldLeave(url, base) {
    var u = parse(url, base);
    return !!u && (isBlockedUrl(url, base) || (isOwn(u, base) && PC_PATH.test(u.pathname)));
  }

  function isBlockedApi(url, base) {
    var u = parse(url, base);
    return !!u && BLOCKED_API.test(u.pathname);
  }

  // LLM 요청 본문에 앱 이용 규칙을 더한다. 해당하지 않으면 원문 그대로 돌려준다.
  function withAiRule(url, body, base) {
    var u = parse(url, base);
    if (!u || !LLM_API.test(u.pathname) || typeof body !== 'string') return body;
    var j;
    try { j = JSON.parse(body); } catch (e) { return body; }
    if (!j || !Array.isArray(j.messages) || !j.messages.length) return body;
    var first = j.messages[0];
    if (first && first.role === 'system' && typeof first.content === 'string') {
      if (first.content.indexOf(AI_RULE) !== -1) return body;
      j.messages = [{ role: 'system', content: first.content + '\n\n' + AI_RULE }].concat(j.messages.slice(1));
    } else {
      j.messages = [{ role: 'system', content: AI_RULE }].concat(j.messages);
    }
    return JSON.stringify(j);
  }

  // 결제 필요(402) 응답의 안내 문장에는 충전·플랜 권유가 들어 있다. 앱에서는 상태 문장으로 바꾼다(오류 코드와 상태값은 그대로).
  function limitBody(text) {
    var j;
    try { j = JSON.parse(text); } catch (e) { j = null; }
    if (!j || typeof j !== 'object') j = { error: 'HTTP_402' };
    var nested = j.error && typeof j.error === 'object' ? j.error : null;
    var code = String((nested ? nested.code || nested.type : j.error) || j.code || '');
    var msg = /QUOTA|EXHAUSTED|INSUFFICIENT/i.test(code) ? QUOTA_TEXT : STATUS_TEXT;
    j.message = msg;
    if (j.detail === undefined || typeof j.detail === 'string') j.detail = msg;
    if (nested) nested.message = msg;
    return JSON.stringify(j);
  }

  var HIDE_CSS = [
    '#mi-gdc-wallet', '#mi-pay-code', '#mi-receive-payment', '#sqa-gdc-wallet',
    '#gdc-wallet-section', '#gdc-dash-overlay', '#setting-label-wallet',
    '[onclick^="openGopangWallet"]', '[onclick^="openFinancialStatement"]',
    '[onclick^="_openGDCWallet"]', '[onclick^="_openUsagePage"]',
    'a[href*="pay-code"]', 'a[href*="receive-payment"]', 'a[href*="usage.html"]', 'a[href*="gdc.naviweb.kr"]',
    '#card-payout-account', '#btn-send-gdc', '#checkout-btn', '#cart-summary', '.badge-gdc',
    '[data-store-hide]'
  ].map(function (s) { return 'html.nv-store-app ' + s; }).join(',') + '{display:none!important}';

  var api = {
    KEY: KEY, STATUS_TEXT: STATUS_TEXT, QUOTA_TEXT: QUOTA_TEXT, AI_RULE: AI_RULE, HIDE_CSS: HIDE_CSS,
    detect: detect, isBlockedUrl: isBlockedUrl, shouldLeave: shouldLeave, isBlockedApi: isBlockedApi, withAiRule: withAiRule,
    inApp: false
  };

  function install(win) {
    var doc = win.document, loc = win.location, storage = null;
    try { storage = win.sessionStorage; } catch (e) { /* 저장소 차단 */ }
    api.inApp = detect(loc.search, doc.referrer, storage);
    if (!api.inApp) return api;
    try { storage.setItem(KEY, '1'); } catch (e) { /* 이번 화면에만 적용 */ }

    if (shouldLeave(loc.href, loc.href)) {
      doc.documentElement.style.display = 'none';
      loc.replace(HOME);
      return api;
    }

    doc.documentElement.classList.add('nv-store-app');
    var style = doc.createElement('style');
    style.id = 'nv-store-style';
    style.textContent = HIDE_CSS;
    (doc.head || doc.documentElement).appendChild(style);

    function notice() { try { (win.alert || function () {})(STATUS_TEXT); } catch (e) { /* 무시 */ } }

    doc.addEventListener('click', function (ev) {
      var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (a && isBlockedUrl(a.href, loc.href)) { ev.preventDefault(); ev.stopPropagation(); notice(); }
    }, true);

    var realOpen = win.open;
    if (typeof realOpen === 'function') {
      win.open = function (url) {
        if (url && isBlockedUrl(url, loc.href)) { notice(); return null; }
        return realOpen.apply(win, arguments);
      };
    }

    var realFetch = win.fetch;
    if (typeof realFetch === 'function') {
      win.fetch = function (input, init) {
        var url = typeof input === 'string' ? input : (input && (input.url || input.href)) || '';
        if (isBlockedApi(url, loc.href)) {
          return Promise.resolve(new win.Response(
            JSON.stringify({ ok: false, error: 'NOT_AVAILABLE_IN_APP', message: STATUS_TEXT, detail: STATUS_TEXT }),
            { status: 403, headers: { 'Content-Type': 'application/json' } }));
        }
        if (init && typeof init.body === 'string') {
          var body = withAiRule(url, init.body, loc.href);
          if (body !== init.body) init = Object.assign({}, init, { body: body });
        }
        return realFetch.call(win, input, init).then(function (res) {
          if (res.status !== 402) return res;
          return res.text().then(function (text) {
            return new win.Response(limitBody(text), { status: 402, headers: { 'Content-Type': 'application/json' } });
          });
        });
      };
    }
    return api;
  }

  api.install = install;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NaviStore = api;
  if (root.document && root.location) install(root);
})(typeof window !== 'undefined' ? window : globalThis);
