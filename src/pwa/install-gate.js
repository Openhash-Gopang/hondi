/**
 * pwa/install-gate.js — 폰 브라우저 탭에서는 앱(PWA) 설치를 먼저 요구한다 (2026-11-18, 주피터 지시).
 * 알림(호출·초대)을 PWA 기준으로 일원화하기 위한 잠정 조치다. 대상은 폰의 브라우저 탭에서 로그인한 뒤의 webapp.html 뿐이다.
 *  - PC, 설치된 PWA 창, 공개 페이지(install·매뉴얼 등), 로그인·가입 전 화면은 영향 없음
 *  - 유예 없음(2026-11-19부터 설치 필수). 개발·시험은 주소 끝에 ?dev=1
 * 설치 여부는 크롬이 알려 주지 않으므로(navi_pwa_last_standalone 기록으로만 추정) "이미 설치했다면 바탕화면 아이콘으로 여세요"를 함께 안내한다.
 */
(function () {
  var ua = navigator.userAgent || '';
  var isMobile = /Android|iPhone|iPad|iPod/i.test(ua);
  var standalone = false;
  try { standalone = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)').matches || navigator.standalone === true; } catch (e) {}
  try { if (/[?&]dev=1\b/.test(location.search)) sessionStorage.setItem('navi_gate_skip', '1'); } catch (e) {}
  var skipped = false;
  try { skipped = sessionStorage.getItem('navi_gate_skip') === '1'; } catch (e) {}
  var inAndroidApp = false;
  try { inAndroidApp = !!(window.NaviStore && window.NaviStore.inApp); } catch (e) {}   // 2026-12-07: 안드로이드 앱(TWA) 안에서는 설치 안내가 필요 없다
  // 2026-12-11: 다른 화면 안에 들어 있는 나비웹(도우미 패널 = naviweb.kr/webapp 을 iframe 으로 넣은 것)에서는 설치 안내를 띄우지 않는다 —
  //  폰에서 패널 안에 안내창이 떠 닫을 수 없었다. 설치 안내는 최상위 화면(탭) 한 곳에서만 한다.
  var embedded = false;
  try { embedded = window.self !== window.top; } catch (e) { embedded = true; }
  if (embedded) return;
  if (!isMobile || standalone || skipped || inAndroidApp) return;

  var isIOS = /iPhone|iPad|iPod/i.test(ua);
  var inApp = /KAKAOTALK|NAVER\(|FBAN|FBAV|Instagram|Line\/|DaumApps|; wv\)/i.test(ua);
  var installedBefore = false;
  try { installedBefore = Number(localStorage.getItem('navi_pwa_last_standalone')) > 0; } catch (e) {}
  // 2026-11-19(주피터 지시): 설치는 필수 — 처음부터 건너뛰기는 주지 않는다. 다만 설치가 실제로 안 되는 폰(삼성 자동 차단·크롬 설치 창 미표시 등)에서
  // 사용자가 이 화면에 갇히지 않도록 "이번만 브라우저로 계속"을 항상 보인다(화면이 작아도 스크롤된다).
  var canSkip = true;

  var st = document.createElement('style');
  // 2026-12-07(주피터 지시): 전체 화면을 덮던 보라색 안내를 Material 3 하단 시트로 바꾼다 — 뒤에 나비웹 폰 화면(메인)이 그대로 보인다.
  //  설치 안내 내용과 "이번만 브라우저로 계속"은 그대로다.
  st.textContent = '#navi-pwa-gate{display:none;position:fixed;inset:0;z-index:2147483000;background:rgba(27,31,42,.4);align-items:flex-end;justify-content:center;font-family:"Noto Sans KR",Pretendard,sans-serif}' +
    'html.navi-need-pwa body.gopang-authed #navi-pwa-gate{display:flex}' +
    '#navi-pwa-gate .g-box{box-sizing:border-box;width:100%;max-width:600px;max-height:90%;overflow-y:auto;-webkit-overflow-scrolling:touch;background:#FAFBFF;color:#1B1F2A;border-radius:28px 28px 0 0;padding:12px 24px calc(24px + env(safe-area-inset-bottom,0px));text-align:left;box-shadow:0 -2px 12px rgba(27,31,42,.18)}' +
    '#navi-pwa-gate .g-grab{width:32px;height:4px;border-radius:2px;background:#C5CAD8;margin:0 auto 20px}' +
    '#navi-pwa-gate h1{font-size:22px;line-height:28px;font-weight:500;margin:0 0 12px}' +
    '#navi-pwa-gate p{font-size:14px;line-height:20px;color:#4A5062;margin:0 0 16px}' +
    '#navi-pwa-gate .g-btn{display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%;height:56px;border:0;border-radius:28px;background:#1A56DB;color:#fff;font:500 16px "Noto Sans KR",sans-serif;margin:0 0 16px;cursor:pointer;text-decoration:none}' +
    '#navi-pwa-gate .g-steps{background:#EEF1F8;border-radius:16px;padding:16px;font-size:14px;line-height:22px;color:#1B1F2A;margin:0 0 16px}' +
    '#navi-pwa-gate .g-hint{font-size:14px;line-height:20px;color:#4A5062}' +
    '#navi-pwa-gate .g-skip{display:flex;align-items:center;justify-content:center;width:100%;min-height:48px;margin-top:4px;padding:8px 16px;border:0;border-radius:24px;background:none;color:#1A56DB;font:500 14px/20px "Noto Sans KR",sans-serif;text-align:center;cursor:pointer}';
  document.head.appendChild(st);
  document.documentElement.classList.add('navi-need-pwa');

  /* ── 2026-12-08(주피터 지시): 설치·알림 팝업은 크롬의 '나비 설치' 창 하나로 통일한다 ──
   * 안드로이드 크롬에서는 우리 안내 시트와 "알림을 받겠습니까?" 카드를 띄우지 않는다. 설치 창은 사용자의 손길이 있어야 열리므로
   * 로그인 뒤 처음 화면을 누르는 순간 바로 크롬 설치 창을 연다. 승인하면 진행 상황(설치→알림→앱 전환)을 간단히 보이고,
   * 알림 허용·푸시 등록까지 마친 뒤 설치된 앱으로 전환을 시도하고 이 브라우저 탭을 닫는다.
   * 크롬이 설치 창을 줄 수 없는 폰(삼성 차단·이미 설치 등)에서는 4초 뒤 예전 안내 시트가 그대로 나온다. */
  var NATIVE = !isIOS && !inApp;
  var flowBusy = false;
  function authed() { return !!(document.body && document.body.classList.contains('gopang-authed')); }
  function canInstall() { return typeof window.naviCanInstall === 'function' && window.naviCanInstall(); }
  function pill(text) {
    var el = document.getElementById('navi-gate-pill');
    if (!text) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'navi-gate-pill'; el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:16px;right:16px;bottom:calc(24px + env(safe-area-inset-bottom,0px));z-index:2147482999;max-width:568px;margin:0 auto;box-sizing:border-box;padding:14px 16px;border-radius:12px;background:#344955;color:#F8FAFB;font:500 14px/20px "Noto Sans KR",Pretendard,sans-serif;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,.35)';
      document.body.appendChild(el);
    }
    el.textContent = text;
  }
  function progress(step, total, text) {
    var el = document.getElementById('navi-gate-progress');
    if (!el) {
      el = document.createElement('div'); el.id = 'navi-gate-progress'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-live', 'polite');
      el.style.cssText = 'position:fixed;inset:0;z-index:2147483001;background:rgba(27,31,42,.55);display:flex;align-items:flex-end;justify-content:center;font-family:"Noto Sans KR",Pretendard,sans-serif';
      el.innerHTML = '<div style="box-sizing:border-box;width:100%;max-width:600px;background:#2A3B46;color:#F8FAFB;border-radius:28px 28px 0 0;padding:24px 24px calc(28px + env(safe-area-inset-bottom,0px))">' +
        '<div style="font:500 20px/28px inherit;font-family:inherit;margin-bottom:6px">나비 앱을 준비하고 있습니다</div>' +
        '<div id="navi-gate-ptxt" style="font-size:14px;line-height:20px;color:#D3DBE0;margin-bottom:16px"></div>' +
        '<div style="height:6px;border-radius:3px;background:#4A6472;overflow:hidden"><div id="navi-gate-pbar" style="height:100%;width:0;background:#FAAB1A;border-radius:3px;transition:width .4s"></div></div>' +
        '<div id="navi-gate-pact" style="margin-top:16px"></div></div>';
      document.body.appendChild(el);
    }
    document.getElementById('navi-gate-ptxt').textContent = text;
    document.getElementById('navi-gate-pbar').style.width = Math.round(step / total * 100) + '%';
  }
  function finishManual(msg) {
    var a = document.getElementById('navi-gate-pact'); if (!a) return;
    document.getElementById('navi-gate-ptxt').textContent = msg;
    a.innerHTML = '<button id="navi-gate-close" style="width:100%;height:48px;border:0;border-radius:24px;background:#FAAB1A;color:#2A1F00;font:700 15px inherit;font-family:inherit;cursor:pointer">이 탭 닫기</button>';
    document.getElementById('navi-gate-close').onclick = function () { try { window.close(); } catch (e) {} };
  }
  function me() { try { return JSON.parse(localStorage.getItem('gopang_user_v4') || 'null'); } catch (e) { return null; } }
  function withTimeout(p, ms) { return Promise.race([p, new Promise(function (r) { setTimeout(function () { r(null); }, ms); })]); }
  async function startFlow() {
    if (flowBusy) return; flowBusy = true; window.__naviInstallFlow = true; pill('');
    var outcome = null;
    try { outcome = await window.naviInstall(); } catch (e) { outcome = null; }
    if (outcome !== 'accepted') {          // 설치 창을 닫았거나 열지 못했다 — 예전 안내 시트(건너뛰기 포함)로
      flowBusy = false; window.__naviInstallFlow = false; fallback(); return;
    }
    progress(1, 3, '앱을 설치했습니다. 알림을 설정하는 중…');
    try {
      if (typeof Notification !== 'undefined') {
        if (Notification.permission === 'default') await withTimeout(Notification.requestPermission().catch(function () {}), 30000);
        var u = me();
        if (Notification.permission === 'granted' && u && u.ipv6) {
          var m = await import('/src/gopang/services/push.js');
          await withTimeout(m.requestPushSubscription(u.ipv6), 10000);
        }
      }
    } catch (e) { /* 알림 설정이 안 돼도 설치는 끝났다 — 앱에서 다시 설정할 수 있다 */ }
    progress(2, 3, '알림을 설정했습니다. 앱으로 전환하는 중…');
    var left = false;
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') left = true; });
    try { location.href = 'intent://naviweb.kr/webapp.html#Intent;scheme=https;action=android.intent.action.VIEW;end'; } catch (e) {}
    setTimeout(function () {
      progress(3, 3, '');
      try { document.documentElement.classList.remove('navi-need-pwa'); } catch (e) {}
      if (left) { try { window.close(); } catch (e) {} }
      // 탭을 스크립트로 닫을 수 있는지는 브라우저가 정한다 — 안 닫히면 닫기 단추와 안내를 보인다
      setTimeout(function () { finishManual('설치가 끝났습니다. 바탕화면의 나비 아이콘으로 열어 주세요. 이 탭은 닫아도 됩니다.'); }, 800);
    }, 2200);
  }
  var armed = false;
  function arm() {
    if (armed || flowBusy) return; armed = true;
    pill('화면을 한 번 누르면 나비 앱 설치 창이 열립니다');
    var go = function () { document.removeEventListener('pointerup', go, true); armed = false; startFlow(); };
    document.addEventListener('pointerup', go, true);
  }
  var fellBack = false;
  function fallback() { if (fellBack) return; fellBack = true; pill(''); build(true); }
  function nativeBoot() {
    var t0 = Date.now();
    (function tick() {
      if (!authed()) { setTimeout(tick, 500); t0 = Date.now(); return; }
      if (canInstall()) { arm(); return; }
      if (Date.now() - t0 > 4000) { fallback(); return; }
      setTimeout(tick, 300);
    })();
    window.addEventListener('navi:install-ready', function () { if (authed() && !fellBack) arm(); });
  }

  function build(force) {
    if (NATIVE && !force) { nativeBoot(); return; }
    if (document.getElementById('navi-pwa-gate')) return;
    var el = document.createElement('div');
    el.id = 'navi-pwa-gate';
    var h = '<div class="g-box" role="dialog" aria-modal="true" aria-label="나비 앱 설치"><div class="g-grab"></div><h1>나비는 앱으로 사용합니다</h1>' +
      '<p>대화 호출과 알림이 화면이 꺼져 있어도 소리와 함께 도착하려면 바탕화면에 나비 앱을 설치해야 합니다.</p>';
    if (inApp) {
      h += '<p>지금은 다른 앱 안의 브라우저입니다. ' + (isIOS ? 'Safari' : 'Chrome') + '에서 열어 설치해 주세요.</p>';
      if (!isIOS) h += '<a class="g-btn" href="intent://naviweb.kr/webapp.html#Intent;scheme=https;package=com.android.chrome;end">Chrome으로 열기</a>';
      else h += '<div class="g-steps">오른쪽 아래(또는 위) 메뉴에서 <b>Safari로 열기</b>를 누르세요.</div>';
    } else if (isIOS) {
      h += '<div class="g-steps">① Safari 아래의 <b>공유</b> 버튼<br>② <b>홈 화면에 추가</b><br>③ 바탕화면의 나비 아이콘으로 열기</div>';
    } else {
      h += '<button class="g-btn" id="navi-gate-install">나비 앱 설치</button>' +
        '<div class="g-steps" id="navi-gate-manual" style="display:none">설치 창이 뜨지 않으면 Chrome 메뉴(⋮) → <b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누르세요.</div>';
    }
    h += '<p class="g-hint" id="navi-gate-hint">' + (installedBefore ? '<b>이미 설치했다면 바탕화면의 나비 아이콘으로 여세요.</b>' : '설치한 뒤에는 바탕화면의 나비 아이콘으로 여세요.') + '</p>';
    var hasInstallBtn = !inApp && !isIOS;
    if (canSkip) h += '<button class="g-skip" id="navi-gate-skip">설치가 안 되면 이번만 브라우저로 계속 (알림이 늦을 수 있습니다)</button>';
    h += '</div>';
    el.innerHTML = h;
    document.body.appendChild(el);

    var ib = document.getElementById('navi-gate-install');
    if (ib) ib.onclick = function () {
      var p = typeof window.installPWAWithPermission === 'function' ? window.installPWAWithPermission() : null;
      var m = document.getElementById('navi-gate-manual'); if (m) m.style.display = 'block';
      return p;
    };
    var sk = document.getElementById('navi-gate-skip');
    if (sk) sk.onclick = function () {
      try { sessionStorage.setItem('navi_gate_skip', '1'); } catch (e) {}
      document.documentElement.classList.remove('navi-need-pwa');
    };
    window.addEventListener('gopang:pwa-install-done', function () {
      var hint = document.getElementById('navi-gate-hint');
      if (hint) hint.innerHTML = '<b>설치됐습니다. 이제 바탕화면의 나비 아이콘으로 열어 주세요.</b>';
      if (ib) ib.style.display = 'none';
    });
  }
  if (document.body) build(); else document.addEventListener('DOMContentLoaded', function () { build(); });
})();
