/*! navi-home.js — 모든 나비웹 페이지의 나비 로고는 메인 탭(나만의 AI 비서)을 맨 앞으로 부른다. (2026-11-16, 주피터 지시)
 *  - 일반 스크립트(모듈 아님): 어느 저장소·도메인의 페이지에서나 <script src="https://app.naviweb.kr/navi-home.js" defer></script> 한 줄로 쓴다.

 *  - 예외(2026-11-16, 주피터 지시): PC 화면(/desktop, /desktop.html)의 로고는 메인 채팅창이 아니라 **desktop 홈**으로 간다.
 *    같은 나비 로고라도 폰은 "나만의 AI 비서(메인 채팅창)", PC는 "desktop 홈"이다. PC 페이지가 'navi-home-desktop' 이벤트를 받아
 *    preventDefault() 하면 그 페이지가 직접 홈 화면으로 되돌리고, 아니면 주소의 ?·# 를 지우고 다시 연다.
 *  - 메인 주소(2026-11-23, 주피터 지시): 이 로고는 폰에는 나타나지 않으므로 메인 탭은 항상 PC 화면 https://naviweb.kr/desktop.html 이다(예전 webapp.html 로 열려 PC 에서 폰 화면이 뜨던 문제 수정).
 *  - 메인 탭 = 창 이름이 'naviweb-main'인 탭. 로고를 누르면:
 *      ① window.open('', 'naviweb-main') — 이미 열린 메인 탭이 있으면 주소를 바꾸지 않고(새로고침 없이) 그 창을 돌려받아 focus() 한다.
 *      ② 없으면 빈 창이 새로 열리므로 메인 주소로 이동시킨다. 새 창은 정의상 맨 앞에 뜬다.
 *      ③ 두 메인이 생기면(서로 연결되지 않은 창) 나중에 열린 쪽이 BroadcastChannel 로 알려, 먼저 열린 쪽은 "다른 창에서 열렸습니다" 상태가 된다.
 *         → 사용자가 로고를 누르면 항상 "방금 맨 앞에 뜬 창"이 유일한 활성 메인이다.
 */
(function (g) {
  'use strict';
  var MAIN_WINDOW = 'naviweb-main', MAIN_URL = 'https://naviweb.kr/desktop.html', CH = 'naviweb-main-channel';
  var uid = Math.random().toString(36).slice(2), bc = null;
  function channel() { if (bc || typeof g.BroadcastChannel !== 'function') return bc; try { bc = new g.BroadcastChannel(CH); } catch (e) { bc = null; } return bc; }
  function isMainTab() { try { return g.name === MAIN_WINDOW; } catch (e) { return false; } }
  function markMainTab() { try { g.name = MAIN_WINDOW; } catch (e) {} }
  function markCallTab() { try { g.name = 'naviweb-call-' + uid; } catch (e) {} }

  // PC 화면인가: /desktop 또는 /desktop.html (호스트 무관 — app.naviweb.kr, naviweb.kr, market.naviweb.kr 등)
  function isDesktopPage() { try { return /^\/desktop(\.html)?\/?$/.test((g.location && g.location.pathname) || ''); } catch (e) { return false; } }
  // PC 로고: desktop 홈으로. 페이지가 이벤트를 처리하지 않으면 ?·# 를 지운 주소로 이동하고, 이미 홈 주소면 다시 연다.
  function goDesktopHome() {
    try {
      var handled = false;
      if (typeof g.CustomEvent === 'function' && g.dispatchEvent) { var ev = new g.CustomEvent('navi-home-desktop', { cancelable: true }); g.dispatchEvent(ev); handled = ev.defaultPrevented; }
      if (handled) return true;
      var l = g.location, clean = l.pathname;
      if (l.search || l.hash) l.assign(clean); else l.reload();
      return true;
    } catch (e) { return false; }
  }
  function logoClick() { return isDesktopPage() ? goDesktopHome() : openMain(); }

  // 사용자 동작(클릭) 안에서 동기로 호출해야 팝업 차단을 피한다.
  function openMain() {
    try { var c = channel(); if (c) c.postMessage({ t: 'summon', id: uid }); } catch (e) {}
    var w = null, blank = false;
    try { w = g.open('', MAIN_WINDOW); } catch (e) { w = null; }
    if (w) {
      try { blank = (w.location.href === 'about:blank'); } catch (e) { blank = false; }   // 다른 출처의 기존 메인 창이면 읽을 수 없다 = 이미 열려 있음
      if (blank) { try { w.location.replace(MAIN_URL); } catch (e) {} }
      try { w.focus(); } catch (e) {}
      return w;
    }
    try { g.location.href = MAIN_URL; } catch (e) {}   // 팝업이 막히면 이 탭에서 이동
    return null;
  }

  // 메인 탭이 부른다: 다른 메인 창이 나중에 열리면 onPassive(), 누가 부르면 focus.
  function watchMain(onPassive) {
    var c = channel(); if (!c) return;
    c.onmessage = function (ev) {
      var d = ev && ev.data; if (!d || d.id === uid) return;
      if (d.t === 'main-up' && typeof onPassive === 'function') onPassive();
      else if (d.t === 'summon') { try { g.focus(); } catch (e) {} }
    };
    try { c.postMessage({ t: 'main-up', id: uid }); } catch (e) {}
  }


  // ── 열린 나비웹 탭 목록 (2026-11-16) ─────────────────────────────────
  // 메인 탭 밖의 탭(전문가·기관·친구 대화창)이 4초마다 자기 정보를 알리고, 메인 탭이 모아 목록으로 보여 준다.
  // BroadcastChannel 은 같은 출처(app.naviweb.kr)·같은 브라우저에서만 닿는다 — 다른 도메인 페이지는 목록에 나오지 않는다.
  var TABS_CH = 'naviweb-tabs', BEAT_MS = 4000, STALE_MS = 11000;
  var tbc = null, tabInfo = { kind: '', label: '' }, tabMap = {}, tabListener = null, beatTimer = null;
  function tabsChannel() { if (tbc || typeof g.BroadcastChannel !== 'function') return tbc; try { tbc = new g.BroadcastChannel(TABS_CH); } catch (e) { tbc = null; } return tbc; }
  function guessKind() {
    var p = (g.location && g.location.pathname) || '';
    if (/expert-chat/.test(p)) return 'expert';
    if (/regional-gov/.test(p)) return 'institution';
    if (/^naviweb-call/.test(g.name || '')) return 'friend';
    return 'service';
  }
  function setTabInfo(o) { if (!o) return; if (o.kind) tabInfo.kind = o.kind; if (o.label) tabInfo.label = String(o.label).slice(0, 40); }
  function selfTab() {
    var t = (g.document && g.document.title) || '';
    return { id: uid, name: g.name, kind: tabInfo.kind || guessKind(), label: tabInfo.label || t.replace(/\s*[|·-]\s*나비웹.*$/, '') || '나비웹', ts: Date.now() };
  }
  function beat() { var c = tabsChannel(); if (c) try { c.postMessage({ t: 'hello', tab: selfTab() }); } catch (e) {} }
  // 메인 탭이 아닌 탭은 자신을 알린다.
  function registerTab(opts) {
    setTabInfo(opts);
    try { if (g.self !== g.top) return; } catch (e) { return; }
    if (isMainTab()) return;
    try { if (!g.name) g.name = 'naviweb-tab-' + uid; } catch (e) {}   // 이름이 있어야 메인이 window.open('', 이름)으로 다시 찾는다
    var c = tabsChannel(); if (!c || beatTimer) return;
    c.addEventListener('message', function (ev) {
      var d = ev && ev.data; if (!d) return;
      if (d.t === 'ping') beat();
      else if (d.t === 'goto' && d.to === uid) { try { g.focus(); } catch (e) {} }
    });
    beat(); beatTimer = setInterval(beat, BEAT_MS);
    g.addEventListener('pagehide', function () { try { c.postMessage({ t: 'bye', id: uid }); } catch (e) {} });
    g.document.addEventListener('visibilitychange', function () { if (!g.document.hidden) beat(); });
  }
  function pruneTabs() { var now = Date.now(); Object.keys(tabMap).forEach(function (k) { if (now - tabMap[k].seen > STALE_MS) delete tabMap[k]; }); }
  function listTabs() { pruneTabs(); return Object.keys(tabMap).map(function (k) { return tabMap[k]; }).sort(function (a, b) { return b.seen - a.seen; }); }
  // 메인 탭이 부른다: 탭 목록이 바뀔 때마다 fn(목록)을 호출한다. 해제 함수를 돌려준다.
  function watchTabs(fn) {
    var c = tabsChannel(); if (!c) return function () {};
    tabListener = fn;
    c.addEventListener('message', function (ev) {
      var d = ev && ev.data; if (!d) return;
      if (d.t === 'hello' && d.tab && d.tab.id !== uid) { var t = d.tab; t.seen = Date.now(); tabMap[t.id] = t; fn(listTabs()); }
      else if (d.t === 'bye' && tabMap[d.id]) { delete tabMap[d.id]; fn(listTabs()); }
    });
    try { c.postMessage({ t: 'ping' }); } catch (e) {}
    setInterval(function () { var n = Object.keys(tabMap).length; pruneTabs(); if (Object.keys(tabMap).length !== n) fn(listTabs()); }, BEAT_MS);
    return function () { tabListener = null; };
  }
  // 사용자 동작(클릭) 안에서 동기로 호출한다. 돌려주는 값: true = 이동을 시도함.
  function gotoTab(tab) {
    if (!tab) return false;
    var c = tabsChannel(); try { if (c) c.postMessage({ t: 'goto', to: tab.id }); } catch (e) {}
    try { var w = g.open('', tab.name); if (w) { try { if (w.location.href === 'about:blank') { w.close(); return false; } } catch (e) {} w.focus(); } } catch (e) {}
    return true;
  }

  function flutter(el) { try { el.classList.remove('navi-flutter'); void el.offsetWidth; el.classList.add('navi-flutter'); setTimeout(function () { el.classList.remove('navi-flutter'); }, 900); } catch (e) {} }

  var CSS = '#navi-home-logo{position:fixed;top:8px;left:8px;z-index:2147483000;width:40px;height:40px;padding:0;border:0;border-radius:50%;background:rgba(255,255,255,.92);box-shadow:0 1px 6px rgba(0,0,0,.25);cursor:pointer;display:flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent}' +
    '#navi-home-logo img{width:30px;height:30px;pointer-events:none}#navi-home-logo.navi-flutter img{animation:navi-home-flutter .8s ease-in-out}' +
    '@keyframes navi-home-flutter{0%{transform:scaleX(1) rotate(0)}15%{transform:scaleX(.45) rotate(-12deg)}30%{transform:scaleX(1.1) rotate(10deg)}45%{transform:scaleX(.5) rotate(-8deg)}60%{transform:scaleX(1.08) rotate(6deg)}80%{transform:scaleX(.8) rotate(-3deg)}100%{transform:scaleX(1) rotate(0)}}' +
    'html.embed #navi-home-logo{display:none}' +
    // PC 사이드바(.side-logo)의 로고 <img>는 이 떠 있는 원형 로고보다 아래(y 21~53)에 있어, 원 밖으로 아래쪽이 비쳐 보인다(2026-11-18).
    // 원형 로고가 떠 있는 동안에는 사이드바 쪽 <img>를 숨긴다. 버튼 자체(.side-logo)는 그대로 둔다.
    'html.navi-home-badge:not(.embed) .side-logo img{visibility:hidden}';
  function mountLogo() {
    var d = g.document; if (!d || d.getElementById('navi-home-logo') || d.getElementById('ai-panel-logo')) return;
    // 2026-12-07: 메뉴 맨 위에 자기 홈 단추(#side-logo-home — 접이식 아이콘 레일의 로고/홈 단추)가 있는 화면은 떠 있는 로고를 달지 않는다.
    // 예전에는 떠 있는 로고가 사이드바 <img> 를 숨겼는데, 앱 안내 막대 아래로 내려온 메뉴에서는 떠 있는 로고가 엉뚱한 자리(막대 위)에 놓여
    // 메뉴를 접었을 때 맨 위 원 안의 나비·홈 아이콘이 사라진 빈 원만 남았다.
    if (d.getElementById('side-logo-home')) return;
    var st = d.createElement('style'); st.textContent = CSS; d.head.appendChild(st);
    var b = d.createElement('button'); b.id = 'navi-home-logo'; b.type = 'button'; var desk = isDesktopPage(); b.title = desk ? '나비웹 홈으로 가기' : '나만의 AI 비서(메인)로 가기'; b.setAttribute('aria-label', desk ? '나비웹 홈으로 가기' : '나만의 AI 비서로 가기');
    /* 2026-12-06: 다른 주소(app.naviweb.kr)에서 그림을 받으면 데스크톱 앱 등에서 깨져 보이는 일이 있어, 로고를 코드 안에 넣었다(받을 것이 없다). */
    b.innerHTML = '<img src="data:image/png;base64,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" alt="" width="30" height="30">';
    b.onclick = function () { flutter(b); logoClick(); };
    d.body.appendChild(b);
    try { d.documentElement.classList.add('navi-home-badge'); } catch (e) {}
  }
  function init() {
    try { if (g.self !== g.top) return; } catch (e) { return; }   // 다른 페이지 안에 끼워 넣은 화면(iframe)은 탭이 아니다 — 로고도 탭 등록도 하지 않는다
    var d = g.document; if (!d || (d.documentElement && d.documentElement.hasAttribute('data-navi-home-off'))) return;
    if (d.readyState !== 'loading' && d.body) mountLogo(); else d.addEventListener('DOMContentLoaded', mountLogo);
    if (!isMainTab() && !d.getElementById('ai-panel-logo')) registerTab();
  }

  var api = { MAIN_WINDOW: MAIN_WINDOW, MAIN_URL: MAIN_URL, isMainTab: isMainTab, markMainTab: markMainTab, markCallTab: markCallTab, openMain: openMain, isDesktopPage: isDesktopPage, goDesktopHome: goDesktopHome, logoClick: logoClick, registerTab: registerTab, setTabInfo: setTabInfo, watchTabs: watchTabs, listTabs: listTabs, gotoTab: gotoTab, watchMain: watchMain, flutter: flutter, mountLogo: mountLogo, init: init };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  g.NaviHome = api; init();
})(typeof window !== 'undefined' ? window : globalThis);
