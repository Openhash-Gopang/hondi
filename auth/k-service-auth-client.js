/* ══════════════════════════════════════════════════════════════════
   k-service-auth-client.js — K-서비스 공용 전화번호 인증 모듈 (v2.0)

   배포 위치: https://app.naviweb.kr/auth/k-service-auth-client.js

   v2.0(2026-09-06 저녁, 주피터 지시로 긴급 수정): v1.0은 SMS 인증번호를
   직접 입력받는 UI(받기→인증번호 입력→확인)를 기본/대체 경로로
   제공했으나, 이는 잘못된 이해였다. plan.hondi.net의 실제 최종 설계
   (git 커밋 17acc3d "로그인 팝업에서 문자 인증 대체 버튼 삭제 -
   device-link 단일 경로로 정리")를 확인한 결과, SMS 인증번호 직접
   입력은 가입 시점에만(다른 채널에서) 쓰이고, 이 로그인 팝업에서는
   device-link(웹푸시 승인) 단 하나의 경로만 제공해야 한다 — 전화번호를
   입력하고 이 버튼을 누르면 폰에 알림이 가고, 폰에서 "본인 확인"
   버튼을 탭하는 것으로 끝난다. 이 페이지에는 인증번호를 손으로
   입력하는 UI 자체가 없다(가입 안 된/기기 연결 안 된 번호는 서버가
   /auth/device-link/init 응답의 hasMobileDevice 여부로 판단해 별도
   채널로 처리한다 — 클라이언트는 그저 폴링만 한다). v1.0의 SMS 입력
   UI는 완전히 제거했다.

   대상: plan.naviweb.kr(webapp.html) · klaw.naviweb.kr(webapp.html) ·
   mail.naviweb.kr(webapp.html) · hondi.net(desktop.html GDC 대시보드).
   ※ /assets/site-header.js(다른 19개 페이지가 쓰는 기존 공용 모듈)와는
     별개의 모듈이다.

   사용법 — 각 페이지의 <body> 시작 부분에 한 줄:

     <script>
       window.K_AUTH_CONFIG = {
         serviceLabel: 'K-Law',   // 로그인 UI에 표시될 서비스명(선택)
       };
     </script>
     <script src="https://app.naviweb.kr/auth/k-service-auth-client.js"></script>

   공개 API (window.KAuth):
     await KAuth.ensureLogin()        — 로그인 안 돼 있으면 오버레이를 띄우고 완료까지 대기, 토큰 문자열 반환
     KAuth.getToken()                 — 현재 유효한 토큰(없으면 null), 오버레이 없음
     KAuth.hasValidLogin()            — boolean
     KAuth.logout()                   — 로그아웃(쿠키 삭제)
     await KAuth.fetchWithAuth(url, opts) — phone_verify_token을 자동 첨부해 fetch,
                                             일시적 인증 오류는 조용히 재시도, 진짜
                                             만료/무효일 때만 재로그인 오버레이 표시
                                             (GET/HEAD는 쿼리스트링에, 그 외는 JSON
                                             body에 phone_verify_token 필드로 첨부).
                                             만료가 7.5일 이내로 남았으면 요청 전에
                                             /auth/refresh-token으로 조용히 30일 창을
                                             새로 연다(2026-09-12 신설 — Gmail처럼
                                             활동 중엔 재인증 없이 유지, 주피터 지시).
   ══════════════════════════════════════════════════════════════════ */

(function (global) {
  if (global.KAuth) return; // 중복 로드 방지

  var PROXY         = 'https://hondi-proxy.tensor-city.workers.dev';
  var COOKIE_DOMAIN = (global.K_AUTH_CONFIG && global.K_AUTH_CONFIG.cookieDomain) || (/(^|\.)naviweb\.kr$/.test(location.hostname) ? '.naviweb.kr' : location.hostname);
  var COOKIE_TOKEN  = 'hondi_pvt';
  var COOKIE_EXP    = 'hondi_pvt_exp';
  // 2026-09-12 신설 — 슬라이딩 세션 갱신 임계값(주피터 지시: Gmail처럼
  // 활동 중엔 재인증 없이 유지). 만료까지 이 시간 이하로 남으면
  // fetchWithAuth가 요청 직전에 조용히 /auth/refresh-token을 불러 30일
  // 창을 새로 연다. 30일 TTL의 1/4 지점(7.5일 전)부터 갱신을 시도해
  // 두면, 그 사이 한 번이라도 접속이 있으면 절대 만료되지 않는다.
  var REFRESH_WINDOW_MS = 7.5 * 24 * 60 * 60 * 1000;

  var cfg = Object.assign({
    serviceLabel: document.title || 'K-서비스',
    icon: '🧭',
  }, global.K_AUTH_CONFIG || {});

  // ── 쿠키 유틸 (.hondi.net 도메인 — 모든 서브도메인이 공유) ──────
  function readCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function writeCookie(name, value, maxAgeSec) {
    document.cookie = name + '=' + encodeURIComponent(value) +
      '; domain=' + COOKIE_DOMAIN + '; path=/; max-age=' + maxAgeSec + '; secure; samesite=lax';
  }
  function clearCookie(name) {
    document.cookie = name + '=; domain=' + COOKIE_DOMAIN + '; path=/; max-age=0; secure; samesite=lax';
  }

  // ── 토큰 상태 ────────────────────────────────────────────────
  var token = null, tokenExp = 0;
  var cookieBlocked = false;   // persist 직후 쿠키를 읽을 수 없으면 true — 메모리 토큰을 신뢰한다
  var waiters = [];

  function loadFromCookie() {
    var t = readCookie(COOKIE_TOKEN);
    var e = Number(readCookie(COOKIE_EXP) || 0);
    if (t && e && Date.now() < e - 30000) { token = t; tokenExp = e; return true; }
    return false;
  }
  // 2026-10-27 신설 — 로그인 상태가 바뀌면 같은 페이지의 /auth/user-badge.js(우측 상단 아이디 표시)가
  // 바로 다시 그리도록 알린다. 이벤트를 듣는 쪽이 없어도 아무 영향이 없다.
  function notifyAuthChange() {
    try { global.dispatchEvent(new CustomEvent('hondi-auth-change')); } catch (e) { /* 구형 브라우저 */ }
  }
  function persist(t, exp) {
    token = t; tokenExp = exp;
    var maxAge = Math.max(1, Math.floor((exp - Date.now()) / 1000));
    writeCookie(COOKIE_TOKEN, t, maxAge);
    writeCookie(COOKIE_EXP, String(exp), maxAge);
    // 쿠키가 실제로 저장됐는지 확인한다. 저장이 막히는 환경(앱 안의 쿠키 정책 등)에서는 메모리 토큰을 지우지 않는다 —
    // 그러지 않으면 폰 승인 직후 syncFromCookie 가 방금 받은 토큰을 지워 로그인 창이 또 뜬다(2026-12-07).
    cookieBlocked = readCookie(COOKIE_TOKEN) !== t;
    try { writeCookie('hondi_act', String(Date.now()), 86400); } catch (e) {}   // 로그인 직후 곧바로 "오래 사용 안 함"으로 로그아웃되지 않게
    notifyAuthChange();
  }
  // keepPc=true: 내부 정리(만료·오류)에서는 "내 PC" 선택을 지우지 않는다. 사용자가 직접 로그아웃할 때만 지운다.
  function clear(keepPc) {
    token = null; tokenExp = 0; cookieBlocked = false;
    clearCookie(COOKIE_TOKEN);
    clearCookie(COOKIE_EXP);
    if (!keepPc) clearCookie('hondi_pc');   // 로그아웃하면 "내 PC" 선택도 잊는다 — 다음 로그인 때 다시 묻는다(2026-11-23)
    notifyAuthChange();
  }
  // 2026-11-23 — 메모리의 토큰을 쿠키와 맞춘다. 같은 PC의 다른 탭에서 로그인·갱신·로그아웃해도 이 탭이 바로 따라가게 한다.
  // (예전에는 탭 메모리만 봐서, 쿠키가 유효한데도 이 탭은 "로그인하지 않음"으로 보고 로그인 창을 띄웠다.)
  function syncFromCookie() {
    var t = readCookie(COOKIE_TOKEN), e = Number(readCookie(COOKIE_EXP) || 0);
    if (t && e && Date.now() < e - 30000) {
      if (t !== token || e !== tokenExp) { token = t; tokenExp = e; }
    } else if (token) {
      if (cookieBlocked && Date.now() < tokenExp - 30000) return;   // 쿠키를 못 쓰는 환경 — 메모리 토큰 유지
      token = null; tokenExp = 0;
    }
  }
  function hasValidLogin() { syncFromCookie(); return !!token && Date.now() < tokenExp - 30000; }

  // ── 슬라이딩 세션 갱신 (2026-09-12 신설) ─────────────────────
  // in-flight 갱신 요청을 하나로 합친다 — 같은 페이지에서 여러
  // fetchWithAuth 호출이 동시에 임계값을 넘기면(예: 탭을 여러 개 열어둔
  // 상태로 복귀), 갱신 요청이 N번 중복 발사되는 대신 하나만 나가고
  // 나머지는 그 결과를 같이 기다린다.
  var refreshing = null;
  function maybeRefresh() {
    syncFromCookie();
    if (!token || !tokenExp) return Promise.resolve();
    if (tokenExp - Date.now() > REFRESH_WINDOW_MS) return Promise.resolve(); // 아직 여유 있음
    if (refreshing) return refreshing;
    refreshing = fetch(PROXY + '/auth/refresh-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone_verify_token: token }),
    }).then(function (res) {
      return res.json().catch(function () { return {}; });
    }).then(function (data) {
      if (data.ok && data.phone_verify_token) {
        persist(data.phone_verify_token, new Date(data.expires_at).getTime());
      }
      // 실패해도 조용히 무시한다 — 기존 토큰이 아직 유효하니(임계값을
      // 막 넘긴 시점일 뿐 만료된 건 아님) 지금 이 요청은 그대로 진행되고,
      // 다음 fetchWithAuth 호출 때 다시 시도된다. 일시적 네트워크 오류로
      // 세션이 끊기는 걸 막기 위해 실패를 사용자에게 노출하지 않는다.
    }).catch(function () { /* 네트워크 오류 — 다음 호출 때 재시도 */ })
      .finally(function () { refreshing = null; });
    return refreshing;
  }

  // ── 오버레이 UI (자체 주입 — 페이지에 마크업 불필요) ────────────
  // device-link(웹푸시 승인) 단일 경로만 제공한다 — SMS 인증번호를
  // 손으로 입력하는 화면은 없다(v2.0, 위 헤더 주석 참고).
  var els = {};
  function injectStyle() {
    if (document.getElementById('ksa-style')) return;
    var style = document.createElement('style');
    style.id = 'ksa-style';
    style.textContent =
      // Material Design 스타일(2026-11-14, 주피터 승인 시안): 밑줄 입력칸 · 전체 폭 버튼 · 문자(텍스트) 버튼 · 고도 그림자. 강조색은 --ksa-accent 한 곳에서 바꾼다.
      '#ksa-overlay{--ksa-accent:#00796B;--ksa-err:#D32F2F;position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);display:none;align-items:center;justify-content:center;padding:24px;font-family:"Noto Sans KR",Roboto,Pretendard,-apple-system,BlinkMacSystemFont,"Malgun Gothic",sans-serif}' +
      '#ksa-overlay.show{display:flex}' +
      '.ksa-box{background:#fff;border-radius:4px;padding:32px 32px 12px;width:100%;max-width:360px;box-sizing:border-box;box-shadow:0 11px 15px -7px rgba(0,0,0,.2),0 24px 38px 3px rgba(0,0,0,.14),0 9px 46px 8px rgba(0,0,0,.12)}' +
      '.ksa-icon-row{display:block;margin-bottom:24px}' +
      '.ksa-icon{display:none}' +
      '.ksa-desc{font-size:20px;font-weight:500;color:#212121;line-height:1.3}' +
      '.ksa-field{margin-bottom:0}' +
      '.ksa-field label{display:block;font-size:14px;font-weight:500;color:var(--ksa-accent)}' +
      '.ksa-field input{display:block;width:100%;box-sizing:border-box;border:0;border-bottom:2px solid var(--ksa-accent);border-radius:0;padding:6px 0 8px;background:transparent;outline:none;font-size:20px;letter-spacing:2px;color:#212121;font-family:inherit}' +
      '.ksa-field input.ksa-invalid{border-bottom-color:var(--ksa-err)}' +
      '.ksa-field:has(.ksa-invalid) label{color:var(--ksa-err)}' +
      '.ksa-hint{margin-top:6px;font-size:14px;color:#616161}' +
      '.ksa-cta{display:block;width:100%;height:48px;margin-top:24px;border:0;border-radius:4px;background:var(--ksa-accent);color:#fff;font-size:17px;font-weight:500;letter-spacing:.5px;font-family:inherit;cursor:pointer;box-shadow:0 2px 2px 0 rgba(0,0,0,.14),0 3px 1px -2px rgba(0,0,0,.12),0 1px 5px 0 rgba(0,0,0,.2);transition:box-shadow .15s}' +
      '.ksa-cta:disabled{opacity:.5;cursor:not-allowed}' +
      '.ksa-cta:not(:disabled):hover{box-shadow:0 4px 5px 0 rgba(0,0,0,.14),0 1px 10px 0 rgba(0,0,0,.12),0 2px 4px -1px rgba(0,0,0,.2)}' +
      '.ksa-input-wrap{display:flex;gap:8px;align-items:flex-end}' +
      '.ksa-input-wrap input{flex:1;min-width:0;border:0;border-bottom:2px solid var(--ksa-accent);border-radius:0;padding:6px 0 8px;background:transparent;outline:none;font-size:18px;letter-spacing:1px;font-family:inherit}' +
      '.ksa-input-icon-btn{border:none;background:var(--ksa-accent);color:#fff;border-radius:4px;width:44px;height:44px;flex-shrink:0;font-size:17px;cursor:pointer}' +
      '.ksa-input-icon-btn:disabled{opacity:.5;cursor:not-allowed}' +
      '.ksa-devlink-wait{padding:0;text-align:center}' +
      '.ksa-spinner{position:relative;height:4px;margin:0 -32px 24px;background:#B2DFDB;overflow:hidden}' +
      '.ksa-spinner::before{content:"";position:absolute;top:0;bottom:0;width:40%;background:var(--ksa-accent);animation:ksa-ind 1.6s linear infinite}' +
      '@keyframes ksa-ind{0%{left:-40%}100%{left:100%}}' +
      '.ksa-match-sub{font-size:17px;color:#424242}' +
      '.ksa-match-num{display:inline-flex;align-items:center;justify-content:center;min-width:128px;height:88px;margin-top:14px;border-radius:12px;background:#E0F2F1;color:var(--ksa-accent);font-size:56px;font-weight:700;letter-spacing:2px;font-family:Roboto,inherit}' +
      '.ksa-sms{display:block;margin:12px auto 0;border:0;background:transparent;color:var(--ksa-accent);border-radius:4px;height:48px;padding:0 12px;font-size:16px;font-weight:500;font-family:inherit;cursor:pointer}' +
      '.ksa-sms:disabled{opacity:.5;cursor:not-allowed}' +
      '.ksa-resend{display:inline-block;margin-top:8px;padding:12px;font-size:16px;font-weight:500;color:var(--ksa-accent);cursor:pointer}' +
      '.ksa-msg{font-size:15px;margin-top:8px;text-align:left;min-height:16px}' +
      '.ksa-msg.err{color:var(--ksa-err)}' +
      '.ksa-msg.ok{color:#1b6b3a}' +
      '.ksa-cancel{display:block;margin:4px -8px 0 auto;border:0;background:transparent;color:#616161;border-radius:4px;height:48px;padding:0 12px;font-size:16px;font-weight:500;font-family:inherit;cursor:pointer}' +
      '.ksa-cancel:hover{background:rgba(0,0,0,.05)}' +
      '.ksa-su-row{margin-top:8px;font-size:16px;color:#616161}' +
      '.ksa-su-row a{color:var(--ksa-accent);font-weight:500;cursor:pointer;padding:8px 4px}' +
      '.ksa-su-title{font-size:19px;font-weight:500;color:#212121;margin-bottom:4px}' +
      '.ksa-su-sub{font-size:15px;color:#616161;margin-bottom:12px}' +
      '.ksa-su-tabs{display:flex;gap:0;margin-bottom:12px;border-bottom:1px solid #E0E0E0}' +
      '.ksa-su-tabs button{flex:1;height:48px;border:0;border-bottom:2px solid transparent;background:transparent;color:#616161;font-size:16px;font-weight:500;font-family:inherit;cursor:pointer}' +
      '.ksa-su-tabs button.on{border-bottom-color:var(--ksa-accent);color:var(--ksa-accent)}' +
      '#ksa-su-qrbox{display:flex;justify-content:center;margin:4px 0 8px}#ksa-su-qrbox svg{width:168px;height:168px}';
    document.head.appendChild(style);
  }

  function ensureOverlay() {
    if (els.overlay) return;
    injectStyle();
    var wrap = document.createElement('div');
    wrap.id = 'ksa-overlay';
    wrap.innerHTML =
      '<div class="ksa-box">' +
        '<div class="ksa-icon-row"><span class="ksa-icon">' + cfg.icon + '</span>' +
          '<div class="ksa-desc" id="ksa-desc">naviweb 로그인</div></div>' +
        '<div id="ksa-step-phone">' +
          '<div class="ksa-field"><label for="ksa-phone">폰 번호 뒷 8자리</label>' +
            '<input type="tel" id="ksa-phone" inputmode="numeric" maxlength="8" autocomplete="tel" aria-describedby="ksa-phone-hint">' +
            '<div class="ksa-hint" id="ksa-phone-hint">010을 제외한 8자리</div></div>' +
          '<button type="button" class="ksa-cta" id="ksa-devlink-btn">로그인</button>' +
          '<div class="ksa-su-row">처음이세요? <a id="ksa-signup-link" role="button" tabindex="0">회원 가입</a></div>' +
        '</div>' +
        '<div id="ksa-step-signup" style="display:none">' +
          '<div class="ksa-su-title">회원 가입</div>' +
          '<div class="ksa-su-sub">가입은 스마트폰에서 이어집니다.</div>' +
          '<div class="ksa-su-tabs"><button type="button" id="ksa-su-qr-tab" class="on">QR로 가입</button><button type="button" id="ksa-su-sms-tab">문자로 링크 받기</button></div>' +
          '<div id="ksa-su-sms" style="display:none;margin-bottom:10px"><div class="ksa-input-wrap">' +
            '<input type="tel" id="ksa-su-phone" placeholder="전화번호 뒷 8자리" inputmode="numeric" maxlength="8" autocomplete="tel">' +
            '<button type="button" class="ksa-input-icon-btn" id="ksa-su-send" aria-label="가입 링크 문자 받기" title="가입 링크 문자 받기"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>' +
          '</div></div>' +
          '<div id="ksa-su-wait" style="display:none;text-align:center">' +
            '<div id="ksa-su-qrbox"></div>' +
            '<div style="font-size:12.5px;color:#374151">폰에서 이 숫자를 고르세요</div>' +
            '<div id="ksa-su-num" style="font-size:40px;font-weight:800;letter-spacing:2px;color:#4338CA;margin-top:2px"></div>' +
            '<div id="ksa-su-status" style="font-size:16px;color:#4A5568;margin-top:4px"></div>' +
            '<div id="ksa-su-timer" style="font-size:14px;color:#718096;margin-top:4px"></div>' +
          '</div>' +
          '<div class="ksa-resend" id="ksa-su-back">로그인으로 돌아가기</div>' +
        '</div>' +
        '<div id="ksa-step-devlink" style="display:none">' +
          '<div class="ksa-devlink-wait">' +
            '<div class="ksa-spinner"></div>' +
                        '<div id="ksa-match" style="display:none"><div class="ksa-match-sub">폰에서 이 숫자를 선택하세요</div><div id="ksa-match-num" class="ksa-match-num"></div></div>' +
            '<div id="ksa-devlink-status" style="font-size:17px;color:#4A5568;text-align:center"></div>' +
            '<div id="ksa-devlink-timer" style="font-size:15px;color:#718096;text-align:center;margin-top:4px"></div>' +
          '</div>' +
          '<button type="button" class="ksa-sms" id="ksa-push-btn" style="display:none">알림 다시 보내기</button>' +
          '<button type="button" class="ksa-sms" id="ksa-sms-btn" style="display:none">문자로 받기</button>' +
          '<div class="ksa-resend" id="ksa-resend-phone">다시 입력</div>' +
        '</div>' +
        '<div class="ksa-msg" id="ksa-msg"></div>' +
        '<button type="button" class="ksa-cancel" id="ksa-cancel">취소</button>' +
      '</div>';
    document.body.appendChild(wrap);
    els.overlay      = wrap;
    els.desc         = wrap.querySelector('#ksa-desc');
    els.stepPhone    = wrap.querySelector('#ksa-step-phone');
    els.stepDevlink  = wrap.querySelector('#ksa-step-devlink');
    els.phone        = wrap.querySelector('#ksa-phone');
    els.msg          = wrap.querySelector('#ksa-msg');
    els.devlinkBtn   = wrap.querySelector('#ksa-devlink-btn');
    els.devlinkStatus= wrap.querySelector('#ksa-devlink-status');
    els.matchBox     = wrap.querySelector('#ksa-match');
    els.matchNum     = wrap.querySelector('#ksa-match-num');
    els.devlinkTimer = wrap.querySelector('#ksa-devlink-timer');
    els.resendPhone  = wrap.querySelector('#ksa-resend-phone');
    els.smsBtn       = wrap.querySelector('#ksa-sms-btn');
    els.smsBtn.onclick = sendSmsLink;
    els.pushBtn      = wrap.querySelector('#ksa-push-btn');
    els.pushBtn.onclick = function () { pushAgain(false); };
    els.stepSignup = wrap.querySelector('#ksa-step-signup');
    wrap.querySelector('#ksa-signup-link').onclick = openSignup;
    wrap.querySelector('#ksa-signup-link').onkeydown = function (e) { if (e.key === 'Enter') openSignup(); };
    wrap.querySelector('#ksa-su-qr-tab').onclick = function () { signupTab('qr'); };
    wrap.querySelector('#ksa-su-sms-tab').onclick = function () { signupTab('sms'); };
    wrap.querySelector('#ksa-su-send').onclick = function () { startSignup('sms'); };
    wrap.querySelector('#ksa-su-phone').addEventListener('keydown', function (e) { if (e.key === 'Enter') startSignup('sms'); });
    wrap.querySelector('#ksa-su-back').onclick = closeSignup;

    els.desc.textContent = PHONE_TITLE();
    wrap.querySelector('#ksa-cancel').onclick = cancelOverlay;
    els.devlinkBtn.onclick = startLogin;
    els.resendPhone.onclick = resetToPhoneStep;
    els.phone.addEventListener('keydown', function (e) { if (e.key === 'Enter') startLogin(); });
  }

  // 문자로 승인 링크 받기 — 폰 구독이 없을 때만 보인다. 문자는 비용이 들어 자동 발송하지 않고 사용자가 누를 때 한 번 보낸다(서버가 횟수·시간당 제한).
  function showSmsButton(on) {
    if (!els.smsBtn) return;
    els.smsBtn.style.display = on ? '' : 'none';
    if (on) { els.smsBtn.disabled = false; els.smsBtn.textContent = '문자로 받기'; }
  }
  async function sendSmsLink() {
    var sid = devlinkSessionIds[devlinkSessionIds.length - 1];
    if (!sid || els.smsBtn.disabled) return;
    els.smsBtn.disabled = true; els.smsBtn.textContent = '문자 발송 중…';
    try {
      var res = await fetch(PROXY + '/auth/device-link/resend-sms', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sid }) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.ok) throw new Error(data.detail || data.message || '문자 발송에 실패했습니다.');
      els.smsBtn.textContent = '문자를 보냈습니다';
      els.devlinkStatus.textContent = '문자로 받은 링크를 폰에서 열어 승인해 주세요.';
    } catch (e) {
      els.smsBtn.disabled = false; els.smsBtn.textContent = '문자로 받기';
      els.devlinkStatus.textContent = e.message || '문자 발송에 실패했습니다.';
    }
  }
  function PHONE_TITLE() { return (cfg.serviceLabel && cfg.serviceLabel !== 'K-Mail' ? cfg.serviceLabel : 'naviweb') + ' 로그인'; }
  function setMsg(text, kind) {
    if (els.phone) els.phone.classList.toggle('ksa-invalid', kind === 'err');
    els.msg.textContent = text || '';
    els.msg.className = 'ksa-msg' + (kind ? ' ' + kind : '');
    els.msg.setAttribute('role', 'alert');
  }
  // 승인 대기 화면에서는 제목을 "폰에서 승인하세요" 한 줄로 바꾼다(번호 입력 안내가 남아 있으면 불필요하고 중복된다).
  function setDescWait(on) {
    els.desc.textContent = on ? '폰에서 승인하세요' : PHONE_TITLE();
  }
  function resetToPhoneStep() {
    stopDevlinkPolling();
    if (smsAbort) { try { smsAbort.abort(); } catch (e) {} smsAbort = null; }
    { var _b = els.overlay && els.overlay.querySelector('#ksa-sms-code'); if (_b) _b.style.display = 'none'; }
    setDescWait(false);
    if (els.stepSignup) els.stepSignup.style.display = 'none';
    els.stepDevlink.style.display = 'none';
    els.stepPhone.style.display = '';
    showSmsButton(false);
    setMsg('', '');
  }
  function showOverlay() { ensureOverlay(); els.overlay.classList.add('show'); }
  // 취소·Esc: 진행 중인 승인 대기를 멈추고 팝업을 닫는다. 기다리던 호출에는 지금 토큰(없으면 빈 값)을 돌려준다.
  function cancelOverlay() { stopSignupPolling(); stopDevlinkPolling(); resetToPhoneStep(); hideOverlay(); resolveWaiters(); }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && els.overlay && els.overlay.classList.contains('show')) { e.preventDefault(); cancelOverlay(); } });
  function hideOverlay() { if (els.overlay) els.overlay.classList.remove('show'); }

  // ── 공용 PC 확인 → 자동 로그인 (2026-11-23, 주피터 지시) ───────────────
  // 로그인(문자·폰 승인)에 성공하면 "공용 PC입니까?"를 묻는다.
  //   · 내 PC → 쿠키 hondi_pc=own(.naviweb.kr, 30일). 비활동 자동 로그아웃을 하지 않고, 토큰이 만료에 가까우면 조용히 갱신해 계속 로그인 상태로 둔다.
  //   · 공용 PC(또는 창을 그냥 닫음) → 쿠키를 남기지 않는다. 기존대로 30분 동안 입력이 없으면 로그아웃한다.
  //   · 로그아웃하면 선택을 지우므로 다음 로그인 때 다시 묻는다.
  function isOwnPc() { return readCookie('hondi_pc') === 'own'; }
  function askPcKind(next) {
    if (IS_MOBILE_UA || (global.K_AUTH_CONFIG && global.K_AUTH_CONFIG.askPc === false) || readCookie('hondi_pc') || !document.body) { next(); return; }
    var box = document.createElement('div'), finished = false;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', '공용 PC 확인');
    box.style.cssText = 'position:fixed;inset:0;background:rgba(32,33,36,.5);display:flex;align-items:center;justify-content:center;z-index:2147483100;font-family:inherit';
    box.innerHTML = '<div style="background:#fff;color:#202124;border-radius:28px;max-width:360px;width:calc(100% - 32px);padding:24px;box-shadow:0 8px 24px rgba(0,0,0,.25)">'
      + '<div style="font-size:22px;line-height:28px;margin-bottom:8px">공용 PC입니까?</div>'
      + '<div style="font-size:14px;line-height:20px;color:#5f6368;margin-bottom:20px">내 PC라면 자동 로그인을 켜서, 오래 쓰지 않아도 로그아웃되지 않게 합니다. 공용 PC라면 30분 동안 쓰지 않을 때 안전을 위해 로그아웃합니다.</div>'
      + '<div style="display:flex;flex-direction:column;gap:8px">'
      + '<button type="button" data-pc="own" style="height:40px;border:0;border-radius:20px;background:#1a73e8;color:#fff;font:inherit;font-size:14px;font-weight:500;cursor:pointer">아니요, 내 PC입니다 (자동 로그인)</button>'
      + '<button type="button" data-pc="public" style="height:40px;border:1px solid #dadce0;border-radius:20px;background:#fff;color:#1a73e8;font:inherit;font-size:14px;font-weight:500;cursor:pointer">예, 공용 PC입니다</button></div></div>';
    function finish(kind) {
      if (finished) return; finished = true;
      if (kind === 'own') { try { writeCookie('hondi_pc', 'own', 30 * 86400); touchActivity(true); } catch (e) {} }
      if (box.parentNode) box.parentNode.removeChild(box);
      document.removeEventListener('keydown', onKey, true);
      next();
    }
    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish('public'); } }
    box.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button[data-pc]'); if (b) finish(b.getAttribute('data-pc')); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(box);
    var f = box.querySelector('button[data-pc="own"]'); if (f) f.focus();
  }
  var IS_MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  function resolveWaiters() {
    var w = waiters; waiters = [];
    w.forEach(function (resolve) { resolve(token); });
  }

  // ── device-link(웹푸시 승인) 흐름 — 유일한 인증 경로 ────────────
  //
  // ★ 2026-09-08 근본 수정 (레이스 컨디션) — 예전엔 devlinkAutoResend()가
  // 10초마다 완전히 새 세션을 만들면서 옛 sessionId 폴링을 그냥 버렸다.
  // 그런데 서버는 옛 세션을 무효화하지 않으므로, 폰이 옛 세션에 대해
  // (예: 지문/Face ID 인증에 10초 넘게 걸려서) 늦게 승인을 완료해도
  // 서버는 정상 처리하지만 PC는 이미 그 세션을 버린 뒤라 영원히 못
  // 받는 사고가 있었다 — 지문 인증 강제화(2026-09-07)로 폰 쪽 승인
  // 소요시간이 늘면서 이 레이스가 훨씬 자주 발생하게 됨(주피터 실사로
  // 재현). 수정: sessionId를 교체하지 않고 배열에 누적해 전부 병행
  // 폴링한다 — 어느 세션이든 먼저 승인되는 쪽을 채택하고 나머지는
  // 그때 정리한다. 개별 세션이 만료되면 그 세션만 배열에서 제거하고
  // (전체 폴링을 멈추지 않음), verification_failed(서명 위조/불일치)는
  // 실제 보안 실패 신호이므로 그 즉시 전체를 중단한다.
  var devlinkPollTimer = null, devlinkCountdownTimer = null;
  var devlinkAutoResendTimer = null, devlinkAutoResendCount = 0;
  var devlinkSessionIds = []; // 동시에 유효할 수 있는 모든 pending 세션
  var pendingE164 = '';
  // 폰 알림은 1회만 보낸다(2026-11-12, 주피터 지시). 예전에는 전달 여부와 상관없이 10초마다 최대 3번 더 보내 폰에 같은 알림이 4건까지 쌓였다.
  // 이제는 첫 발송이 실패했을 때(푸시 서비스가 받지 않음)에만 1회 다시 보낸다. 전달됐는데 폰에서 안 보이면 "문자로 받기"를 쓴다.
  var DEVLINK_AUTORESEND_DELAY_MS = 3000, DEVLINK_AUTORESEND_MAX = 1;
  // 2026-11-14 — 푸시는 푸시 서비스(FCM)가 받아도(201) 폰이 절전·Doze·죽은 구독 때문에 알림을 못 띄우는 경우가 있다(서버는 그 사실을 알 수 없다).
  // 문자(SMS)가 아니라 같은 푸시 경로로 다시 보낸다(주피터 지시: 와이파이 전송). 6초 뒤에도 승인이 없으면 자동으로 1회 다시 보내고 "알림 다시 보내기" 버튼을 보인다. 다시 보낸 알림은 폰에 새로 쌓이고, 승인 화면의 숫자는 최신으로 바뀐다.
  var DEVLINK_PUSH_AGAIN_DELAY_MS = 6000, DEVLINK_PUSH_AGAIN_MAX = 5;
  var devlinkPushAgainTimer = null, devlinkPushAgainCount = 0;

  function stopDevlinkPolling() {
    if (devlinkPollTimer) { clearInterval(devlinkPollTimer); devlinkPollTimer = null; }
    if (devlinkCountdownTimer) { clearInterval(devlinkCountdownTimer); devlinkCountdownTimer = null; }
    if (devlinkPushAgainTimer) { clearTimeout(devlinkPushAgainTimer); devlinkPushAgainTimer = null; }
    if (els.pushBtn) els.pushBtn.style.display = 'none';
    if (devlinkAutoResendTimer) { clearTimeout(devlinkAutoResendTimer); devlinkAutoResendTimer = null; }
    devlinkAutoResendCount = 0;
    devlinkSessionIds = [];
    document.removeEventListener('visibilitychange', onVisibilityPoll);
  }
  function onVisibilityPoll() { if (!document.hidden && devlinkSessionIds.length) devlinkPollOnce(); }

  function startDevlinkCountdown(seconds) {
    var remain = seconds;
    var tick = function () {
      els.devlinkTimer.textContent = remain > 0 ? (remain + '초 남음') : '만료됨';
      if (remain <= 0 && devlinkCountdownTimer) { clearInterval(devlinkCountdownTimer); devlinkCountdownTimer = null; }
      remain -= 1;
    };
    tick();
    devlinkCountdownTimer = setInterval(tick, 1000);
  }

  // ── PC 회원 가입(2026-11-12, 주피터 지시) ────────────────────────────────
  // 신규 사용자는 폰에 계정이 없어 알림 승인을 쓸 수 없고, 암호키(GDC Wallet)는 폰에서만 만든다. 그래서 PC 는 "가입 세션"만 만들고
  // (QR 또는 문자 링크) 폰이 숫자 대조 뒤 기존 가입 절차를 진행한다. 가입이 끝나면 일반 로그인(폰 승인)으로 이어 가고,
  // 모든 가입은 무료 플랜으로 시작한다(유료 서비스가 필요해질 때 그 지점에서 전환을 요청한다).
  var QR_LIB_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
  var QR_LIB_SRI = 'sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k';
  var signupSessionId = null, signupPollTimer = null, signupTimer = null, signupFreePlan = false, signupMethod = 'qr';
  function sq(id) { return els.overlay.querySelector('#' + id); }
  function stopSignupPolling() {
    if (signupPollTimer) { clearInterval(signupPollTimer); signupPollTimer = null; }
    if (signupTimer) { clearInterval(signupTimer); signupTimer = null; }
    signupSessionId = null;
  }
  function loadQrLib() {
    if (global.qrcode) return Promise.resolve(global.qrcode);
    return new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = QR_LIB_URL; sc.integrity = QR_LIB_SRI; sc.crossOrigin = 'anonymous';
      sc.onload = function () { global.qrcode ? resolve(global.qrcode) : reject(new Error('qr')); };
      sc.onerror = function () { reject(new Error('qr')); };
      document.head.appendChild(sc);
    });
  }
  function openSignup() {
    stopDevlinkPolling();
    setDescWait(false);
    els.stepPhone.style.display = 'none';
    els.stepDevlink.style.display = 'none';
    els.stepSignup.style.display = '';
    setMsg('', '');
    signupTab('qr');
  }
  function closeSignup() {
    stopSignupPolling();
    els.stepSignup.style.display = 'none';
    els.stepPhone.style.display = '';
    setMsg('', '');
  }
  function signupTab(method) {
    stopSignupPolling();
    signupMethod = method;
    sq('ksa-su-qr-tab').className = method === 'qr' ? 'on' : '';
    sq('ksa-su-sms-tab').className = method === 'sms' ? 'on' : '';
    sq('ksa-su-sms').style.display = method === 'sms' ? '' : 'none';
    sq('ksa-su-wait').style.display = 'none';
    setMsg('', '');
    if (method === 'qr') startSignup('qr');
  }
  async function startSignup(method) {
    stopSignupPolling();
    var body = { pcLabel: cfg.serviceLabel || 'PC', method: method };
    var match = String(10 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90));
    body.pcMatch = match;
    if (method === 'sms') {
      var raw = sq('ksa-su-phone').value.replace(/\D/g, '');
      if (raw.length !== 8) { setMsg('전화번호 뒷 8자리를 입력해 주세요.', 'err'); return; }
      body.e164 = '+8210' + raw;
    }
    setMsg('', '');
    try {
      var res = await fetch(PROXY + '/auth/signup-link/init', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.ok) {
        if (data.error === 'ALREADY_REGISTERED') { setMsg('이미 가입된 번호입니다. 로그인해 주세요.', 'err'); return; }
        throw new Error(data.message || '요청에 실패했습니다.');
      }
      signupSessionId = data.sessionId;
      sq('ksa-su-num').textContent = match;
      sq('ksa-su-wait').style.display = '';
      var qrBox = sq('ksa-su-qrbox'); qrBox.innerHTML = '';
      if (method === 'qr') {
        sq('ksa-su-status').textContent = '스마트폰 카메라로 QR을 비추어 주세요.';
        try {
          var qrcodeFn = await loadQrLib();
          var qr = qrcodeFn(0, 'M'); qr.addData(data.approveUrl); qr.make();
          qrBox.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
        } catch (e) {
          sq('ksa-su-status').textContent = '폰의 브라우저에서 이 주소를 열어 주세요: ' + data.approveUrl;
        }
      } else {
        sq('ksa-su-status').textContent = '문자로 보낸 링크를 폰에서 열어 주세요.';
      }
      var remain = data.expires_in || 600;
      var tick = function () { sq('ksa-su-timer').textContent = remain > 0 ? (Math.floor(remain / 60) + '분 ' + (remain % 60) + '초 후 만료') : '만료됨'; remain -= 1; };
      tick(); signupTimer = setInterval(tick, 1000);
      var sid = signupSessionId;
      signupPollTimer = setInterval(function () { signupPollOnce(sid); }, 2000);
    } catch (e) {
      setMsg(e.message || '요청에 실패했습니다.', 'err');
    }
  }
  async function signupPollOnce(sid) {
    if (sid !== signupSessionId) return;
    try {
      var res = await fetch(PROXY + '/auth/signup-link/poll?sessionId=' + encodeURIComponent(sid));
      var d = await res.json().catch(function () { return {}; });
      if (sid !== signupSessionId || !d.ok) return;
      if (d.state === 'verified') sq('ksa-su-status').textContent = '확인되었습니다. 폰에서 가입을 마쳐 주세요.';
      if (d.state === 'denied') { stopSignupPolling(); sq('ksa-su-wait').style.display = 'none'; setMsg('폰에서 숫자를 여러 번 잘못 골라 취소됐습니다. 다시 시작해 주세요.', 'err'); return; }
      if (d.state === 'expired') { stopSignupPolling(); sq('ksa-su-wait').style.display = 'none'; setMsg('요청이 만료됐습니다. 다시 시작해 주세요.', 'err'); return; }
      if (d.state === 'registered' && d.e164) {
        stopSignupPolling();
        // 가입이 끝났다 — 이어서 일반 로그인(폰 승인)으로 넘어간다. 로그인에 성공하면 무료 플랜을 명시해 둔다.
        signupFreePlan = true;
        els.phone.value = String(d.e164).slice(-8);
        els.stepSignup.style.display = 'none';
        els.stepPhone.style.display = '';
        setMsg('가입이 완료되었습니다. 이어서 폰으로 로그인합니다.', 'ok');
        startDeviceLink();
      }
    } catch (e) { /* 일시적 오류 무시, 다음 polling에서 재시도 */ }
  }

  // ── 폰에서 로그인: 입력한 번호로 인증번호(문자)를 보내고, 폰이 자동으로 읽어 입력한다 (2026-11-13, 주피터 지시) ──
  // 사용자는 번호를 넣고 "로그인"만 누르면 된다. 안드로이드 Chrome 은 문자 끝의 "@도메인 #코드"를 보고 코드를 자동으로 넘겨 준다(WebOTP).
  // 자동 입력이 안 되는 폰(iOS 등)은 키보드 위 제안이나 직접 입력 칸을 쓴다. PC 는 문자를 받을 수 없으므로 기존 폰 승인 방식을 그대로 쓴다.
  // 이 로그인으로는 전화번호 인증 토큰만 얻는다 — 지갑 개인키는 기기에 있어 문자로 옮겨지지 않으므로 서명·송금에는 쓸 수 없다.
  var IS_PHONE = /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent || '');
  function startLogin() { return IS_PHONE ? startSmsLogin() : startDeviceLink(); }
  var smsAbort = null;
  async function startSmsLogin() {
    var rawPhone = els.phone.value.trim();
    if (!rawPhone) { setMsg('전화번호를 입력해 주세요.', 'err'); return; }
    var phone = rawPhone;
    try {
      var authMod = await import('https://app.naviweb.kr/src/gopang/core/auth.js');
      phone = authMod.buildE164(rawPhone, 'KR');
    } catch (e) { console.warn('[KAuth] buildE164 공유 모듈 로드 실패, 원본 입력값 사용:', e.message); }
    setMsg('', '');
    els.devlinkBtn.disabled = true;
    try {
      var res = await fetch(PROXY + '/biz/phone-otp-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ e164: phone }) });
      var d = await res.json().catch(function () { return {}; });
      if (!res.ok || !d.ok) throw new Error(d.detail || d.message || '인증번호를 보내지 못했습니다.');
    } catch (e) { els.devlinkBtn.disabled = false; setMsg(e.message, 'err'); return; }
    els.devlinkBtn.disabled = false;

    pendingE164 = phone;
    els.stepPhone.style.display = 'none';
    els.stepDevlink.style.display = '';
    els.desc.textContent = '문자 인증번호';
    els.devlinkStatus.textContent = '인증번호 확인 중…';
    els.devlinkTimer.textContent = '';
    var matchBox = els.overlay.querySelector('#ksa-match'); if (matchBox) matchBox.style.display = 'none';
    showSmsButton(false);

    var done = false;
    var verify = async function (code) {
      if (done) return;
      try {
        var r = await fetch(PROXY + '/biz/phone-otp-verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ e164: phone, code: String(code).trim() }) });
        var v = await r.json().catch(function () { return {}; });
        if (!r.ok || !v.ok) throw new Error(v.detail || v.message || '인증번호가 맞지 않습니다.');
        done = true;
        if (smsAbort) { try { smsAbort.abort(); } catch (e) {} smsAbort = null; }
        persist(v.phone_verify_token, new Date(v.expires_at).getTime());
        hideOverlay(); setMsg('', ''); resetToPhoneStep(); askPcKind(resolveWaiters);
      } catch (e) { els.devlinkStatus.textContent = e.message; }
    };
    // 자동 입력(WebOTP) — 안드로이드 Chrome
    if ('OTPCredential' in window && navigator.credentials && navigator.credentials.get) {
      smsAbort = new AbortController();
      navigator.credentials.get({ otp: { transport: ['sms'] }, signal: smsAbort.signal })
        .then(function (c) { if (c && c.code) verify(c.code); })
        .catch(function () { /* 취소·미지원 — 아래 직접 입력 칸이 남아 있다 */ });
    }
    // 자동 입력이 안 될 때를 위한 직접 입력 칸(키보드 위 문자 제안도 여기에 들어간다)
    var box = els.overlay.querySelector('#ksa-sms-code');
    if (!box) {
      box = document.createElement('input');
      box.id = 'ksa-sms-code'; box.type = 'tel'; box.inputMode = 'numeric'; box.maxLength = 6; box.autocomplete = 'one-time-code'; box.placeholder = '인증번호 6자리';
      box.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:10px 0 0;padding:10px;border:1px solid #d1d5db;border-radius:8px;text-align:center;font-size:16px;letter-spacing:4px;font-family:inherit';
      els.devlinkStatus.parentNode.appendChild(box);
      box.addEventListener('input', function () { if (/^\d{6}$/.test(box.value)) verify(box.value); });
    }
    box.value = ''; box.style.display = '';
  }
  async function startDeviceLink() {
    var rawPhone = els.phone.value.trim();
    if (!rawPhone) { setMsg('전화번호를 입력해 주세요.', 'err'); return; }
    // ★ 2026-09-17 신설 — 이 스크립트는 여러 도메인(klaw/plan/mail.hondi.net,
    // hondi.net desktop.html)에 그대로 로드되는 classic script라
    // core/auth.js를 정적으로 import할 수 없었고, 그래서 지금까지 입력창의
    // "뒷 8자리" 원문을 그대로 서버에 보냈다 — 서버(handleDeviceLinkInit)가
    // 정규화를 해줘서 우연히 문제없이 동작했을 뿐이다. handlePhoneOtpVerify가
    // 이 가정(호출자가 뭘 보내든 서버가 항상 정규화해준다)이 깨지는 걸
    // 실사로 보여줬으므로, 원칙대로 클라이언트도 "물리적으로 하나뿐인"
    // 정규화 함수(core/auth.js의 buildE164)를 직접 써서 보낸다. klaw
    // 저장소 webapp.html이 이미 같은 방식(동적 cross-origin import)으로
    // https://app.naviweb.kr/src/gopang/gwp/gwp-report-client.js를 성공적으로
    // 쓰고 있어 이 패턴 자체는 검증된 것이다.
    var phone = rawPhone;
    try {
      var authMod = await import('https://app.naviweb.kr/src/gopang/core/auth.js');
      phone = authMod.buildE164(rawPhone, 'KR');
    } catch (e) {
      // 공유 모듈 로드 실패 시(네트워크 문제 등) 원본 입력값으로 그대로
      // 진행 — 서버 쪽 정규화가 최후 방어선이므로 완전히 막지는 않는다.
      console.warn('[KAuth] buildE164 공유 모듈 로드 실패, 원본 입력값 사용:', e.message);
    }
    els.devlinkBtn.disabled = true;
    setMsg('', '');
    var sigMsg = 'kauth-login:' + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)) + ':' + Date.now();
    try {
      var res = await fetch(PROXY + '/auth/device-link/init', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ e164: phone, pcLabel: cfg.serviceLabel, purpose: 'sign_request', sigMsg: sigMsg, pcMatch: (devlinkMatch = String(10 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90))) }),
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.ok) throw new Error(data.message || data.detail || '요청에 실패했습니다.');

      pendingE164 = phone;
      var _mEl = wrapMatchEl(); if (_mEl) { _mEl.num.textContent = devlinkMatch; _mEl.box.style.display = ''; }
      devlinkSessionIds = [data.sessionId];
      devlinkAutoResendCount = 0;
      els.stepPhone.style.display = 'none';
      els.stepDevlink.style.display = '';
      setDescWait(true);
      els.devlinkStatus.textContent = data.hasMobileDevice === false
        ? '알림 받을 폰이 없어 문자로 보냅니다.'
        : '';
      showSmsButton(data.hasMobileDevice === false);

      startDevlinkCountdown(data.expires_in || 90);
      document.addEventListener('visibilitychange', onVisibilityPoll);
      devlinkPollTimer = setInterval(devlinkPollOnce, 2000);
      // 첫 발송이 성공했으면 다시 보내지 않는다. 폰이 등록돼 있는데 발송이 실패했을 때만 1회 재시도한다.
      // 2026-11-14 — 알림 받을 폰(푸시 구독)이 없으면 사용자가 "문자로 받기"를 누를 때까지 기다리지 않고 바로 문자를 보낸다(도착이 30초 이상 늦던 원인). 서버가 횟수·시간당 제한을 한다.
      devlinkPushAgainCount = 0;
      if (data.hasMobileDevice === false) sendSmsLink();
      else devlinkPushAgainTimer = setTimeout(function () { pushAgain(true); }, DEVLINK_PUSH_AGAIN_DELAY_MS);
      if (data.pushSentToMobile === false && data.hasMobileDevice !== false) scheduleDevlinkAutoResend();
    } catch (e) {
      setMsg(e.message || '요청에 실패했습니다.', 'err');
    } finally {
      els.devlinkBtn.disabled = false;
    }
  }

  // 숫자 대조(2026-11-10) — 이번 로그인 시도에서 PC가 보여 주는 두 자리 숫자(자동 재전송 세션도 같은 숫자)
  var devlinkMatch = null;
  function wrapMatchEl() { return (els.matchBox && els.matchNum) ? { box: els.matchBox, num: els.matchNum } : null; }

  // 폰 알림이 안 보일 때 같은 푸시 경로로 다시 보낸다(문자 아님). 새 세션을 추가하고 기존 세션 폴링은 유지 — 먼저 승인되는 쪽을 채택한다.
  async function pushAgain(auto) {
    devlinkPushAgainTimer = null;
    if (!devlinkSessionIds.length || !pendingE164 || devlinkPushAgainCount >= DEVLINK_PUSH_AGAIN_MAX) return;
    if (els.pushBtn.disabled) return;
    devlinkPushAgainCount += 1;
    els.pushBtn.style.display = ''; els.pushBtn.disabled = true; els.pushBtn.textContent = '알림 보내는 중…';
    var firstSid = devlinkSessionIds[0];
    var sigMsg = 'kauth-login:' + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)) + ':' + Date.now();
    try {
      var res = await fetch(PROXY + '/auth/device-link/init', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ e164: pendingE164, pcLabel: cfg.serviceLabel, purpose: 'sign_request', sigMsg: sigMsg, pcMatch: devlinkMatch, retryOf: firstSid }),
      });
      var data = await res.json().catch(function () { return {}; });
      if (res.ok && data.ok) {
        if (devlinkSessionIds.indexOf(data.sessionId) === -1) devlinkSessionIds.push(data.sessionId); // 같은 세션이면 그대로(서버가 숫자만 새로 섞는다)
        els.devlinkStatus.textContent = '알림을 다시 보냈습니다. 폰 화면을 켜 주세요.';
      } else {
        els.devlinkStatus.textContent = data.message || '알림을 다시 보내지 못했습니다.';
      }
    } catch (e) {
      els.devlinkStatus.textContent = '알림을 다시 보내지 못했습니다.';
    }
    if (devlinkSessionIds.length) {
      els.pushBtn.textContent = '알림 다시 보내기';
      setTimeout(function () { if (els.pushBtn) els.pushBtn.disabled = false; }, 4000);
    }
  }

  function scheduleDevlinkAutoResend() {
    if (devlinkAutoResendTimer) clearTimeout(devlinkAutoResendTimer);
    if (devlinkAutoResendCount >= DEVLINK_AUTORESEND_MAX) return;
    devlinkAutoResendTimer = setTimeout(devlinkAutoResend, DEVLINK_AUTORESEND_DELAY_MS);
  }

  // 새 세션을 추가로 만들어 푸시를 다시 보내되, 기존 세션(들)의 폴링은
  // 계속 유지한다 — 먼저 승인되는 쪽이 이긴다. 배열이 무한히 자라지
  // 않도록 DEVLINK_AUTORESEND_MAX + 1개로 자연히 상한(재전송 횟수 제한).
  async function devlinkAutoResend() {
    devlinkAutoResendTimer = null;
    if (!devlinkSessionIds.length || !pendingE164) return;
    if (devlinkAutoResendCount >= DEVLINK_AUTORESEND_MAX) return;
    devlinkAutoResendCount += 1;
    var sigMsg = 'kauth-login:' + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)) + ':' + Date.now();
    try {
      var res = await fetch(PROXY + '/auth/device-link/init', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ e164: pendingE164, pcLabel: cfg.serviceLabel, purpose: 'sign_request', sigMsg: sigMsg, pcMatch: devlinkMatch }), // 자동 재전송 세션도 같은 숫자를 쓴다
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok || !data.ok) return;   // 재시도는 1회뿐이다(문자로 받기가 남아 있다)
      // 옛 세션(들) 폴링은 그대로 두고 새 세션을 추가만 한다 — 폴링
      // 타이머·카운트다운은 이미 돌고 있으므로 다시 만들지 않는다.
      devlinkSessionIds.push(data.sessionId);
      els.devlinkStatus.textContent = data.hasMobileDevice === false
        ? '알림 받을 폰이 없어 문자로 보냅니다.'
        : '';
      showSmsButton(data.hasMobileDevice === false);
    } catch (e) { /* 재시도는 1회뿐이다 */ }
  }

  async function devlinkPollOnce() {
    if (!devlinkSessionIds.length) return;
    // 현재 배열의 스냅샷을 병행 폴링 — 콜백 중 배열이 바뀌어도(성공/만료
    // 처리) 안전하도록 id 값 자체로 다음 tick에 반영한다.
    var ids = devlinkSessionIds.slice();
    await Promise.all(ids.map(async function (sessionId) {
      if (devlinkSessionIds.indexOf(sessionId) === -1) return; // 이미 정리됨(다른 세션이 먼저 성공 등)
      try {
        var res = await fetch(PROXY + '/auth/device-link/poll?sessionId=' + encodeURIComponent(sessionId));
        var data = await res.json().catch(function () { return {}; });
        if (!data.ok) return;

        if (data.state === 'expired') {
          // 이 세션만 목록에서 제거 — 다른 세션이 아직 pending이면 계속 기다린다.
          var idx = devlinkSessionIds.indexOf(sessionId);
          if (idx !== -1) devlinkSessionIds.splice(idx, 1);
          if (devlinkSessionIds.length === 0) {
            stopDevlinkPolling();
            els.devlinkStatus.textContent = '요청이 만료됐습니다.';
          }
          return;
        }
        if (data.state === 'verification_failed') {
          // 서명 위조/불일치 — 실제 보안 실패이므로 다른 세션 대기 없이 즉시 중단.
          stopDevlinkPolling();
          els.devlinkStatus.textContent = '승인을 확인하지 못했습니다 — 번호를 다시 확인해 주세요.';
          return;
        }
        if (data.state === 'delivered' && data.verified && data.phone_verify_token) {
          stopDevlinkPolling();
          persist(data.phone_verify_token, new Date(data.expires_at).getTime());
          hideOverlay();
          setMsg('', '');
          askPcKind(resolveWaiters);
        }
      } catch (e) { /* 일시적 오류 무시, 다음 polling에서 재시도 */ }
    }));
  }

  // 테스트 기간 아이디(tid-…) 입장은 2026-11-15 폐지했다(주피터 지시). 남아 있는 옛 테스트 토큰은 정식 로그인으로 쓰지 않고 지운다.
  function isTestToken(t) { return !!t && String(t).indexOf('tid-') === 0; }

  // ── 공개 API ─────────────────────────────────────────────────
  function legacyEnsureLogin() {
    return new Promise(function (resolve) {
      waiters.push(resolve);
      showOverlay();
    });
  }
  function ensureLogin() {
    if (hasValidLogin() && !isTestToken(token)) return Promise.resolve(token);
    if (isTestToken(token)) clear(true); // 폐지된 테스트 아이디 토큰 정리
    return legacyEnsureLogin();
  }
  function getToken() { return hasValidLogin() ? token : null; }
  function logout() { clear(); }

  function isRecoverableAuthError(message) {
    return /로그인이 필요합니다|인증 토큰이 만료|토큰 서명이 유효하지 않습니다/.test(message || '');
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function fetchWithAuth(url, options) {
    options = options || {};
    await ensureLogin();
    await maybeRefresh(); // 만료 임박이면 실제 요청 전에 조용히 30일 창을 새로 연다

    function build() {
      var method = (options.method || 'GET').toUpperCase();
      if (method === 'GET' || method === 'HEAD') {
        var u = new URL(url, location.href);
        u.searchParams.set('phone_verify_token', token);
        return [u.toString(), options];
      }
      var body = {};
      try { body = options.body ? JSON.parse(options.body) : {}; } catch (e) {}
      body.phone_verify_token = token;
      var opts = Object.assign({}, options, {
        body: JSON.stringify(body),
        headers: Object.assign({ 'Content-Type': 'application/json' }, options.headers || {}),
      });
      return [url, opts];
    }

    var built = build();
    var resp = await fetch(built[0], built[1]);
    if (resp.status === 401 || resp.status === 400) {
      var data = {};
      try { data = await resp.clone().json(); } catch (e) {}
      if (isRecoverableAuthError(data.message)) {
        if (hasValidLogin()) {
          // 클라이언트는 여전히 유효하다고 믿는 로그인 — 서버 쪽 일시적
          // 문제일 가능성이 높으므로 재로그인 없이 같은 토큰으로 재시도
          for (var i = 0; i < [700, 1500, 3000].length; i++) {
            await sleep([700, 1500, 3000][i]);
            resp = await fetch(built[0], built[1]);
            if (resp.ok) return resp;
          }
          return resp;
        }
        clear(true);
        await ensureLogin();
        built = build();
        resp = await fetch(built[0], built[1]);
      }
    }
    // 2026-10-27: 테스트 한도 초과로 차단됐거나 이미 정식 계정으로 이동한 테스트 아이디라는 응답이면 배지(user-badge.js)에 알린다
    if (resp.status === 402 || resp.status === 403) {
      try {
        resp.clone().json().then(function (d) {
          var c = d && (d.error || d.code);
          if (c === 'TEST_QUOTA_BLOCKED' || c === 'TEST_ACCOUNT_MIGRATED') {
            global.dispatchEvent(new CustomEvent('hondi-test-quota', { detail: { code: c } }));
          }
        }).catch(function () { /* 본문이 JSON이 아니면 무시 */ });
      } catch (e) { /* 구형 브라우저 */ }
    }
    return resp;
  }

  // ── 초기화 ───────────────────────────────────────────────────
  // ── PC 비활동 자동 로그아웃 (2026-11-10 신설, 주피터 지시) ─────────────────────
  // 공용·남의 PC에서 로그인한 채 자리를 뜨는 경우를 막는다. 폰(앱)은 본인 기기이므로 적용하지 않는다.
  //   · 마지막 사용(마우스·키보드·터치·스크롤) 시각을 쿠키 hondi_act(.hondi.net 공유)에 남겨, 같은 계정으로 열린 모든 서브도메인 탭이 함께 판단한다.
  //   · 기본 30분(K_AUTH_CONFIG.idleLogoutMinutes로 바꿈, 0이면 끔) 동안 아무 입력이 없으면 로그아웃한다.
  //     AI 요청이 진행 중이면(fetchWithAuth) 사용 중으로 본다 — 긴 판결 생성이 중간에 끊기지 않게.
  //   · 탭·브라우저를 닫았다가 30분이 지나서 다시 열어도 같은 규칙으로 로그아웃된다(탭을 닫는 순간의 로그아웃은 브라우저가 신뢰성 있게 알려 주지 않아 시간으로 대신한다).
  //   · 테스트 아이디(tid-) 자동 입장에는 적용하지 않는다.
  var COOKIE_ACT = 'hondi_act';
  var IDLE_MS = (function () {
    var m = global.K_AUTH_CONFIG && global.K_AUTH_CONFIG.idleLogoutMinutes;
    m = (m === undefined || m === null) ? 30 : Number(m);
    return m > 0 ? m * 60000 : 0;
  })();
  var IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  var inflight = 0, lastTouchWrite = 0;
  function touchActivity(force) {
    var now = Date.now();
    if (!force && now - lastTouchWrite < 20000) return;   // 쿠키 쓰기는 20초에 한 번만
    lastTouchWrite = now;
    try { writeCookie(COOKIE_ACT, String(now), 86400); } catch (e) {}
  }
  function idleLogoutApplies() {
    return IDLE_MS > 0 && !IS_MOBILE && hasValidLogin() && !isTestToken(token) && !isOwnPc();
  }
  function checkIdle() {
    if (!idleLogoutApplies() || inflight > 0) return;
    var last = Number(readCookie(COOKIE_ACT) || 0);
    if (!last) { touchActivity(true); return; }
    if (Date.now() - last > IDLE_MS) {
      clear(true);
      try { global.dispatchEvent(new CustomEvent('hondi-idle-logout')); } catch (e) {}
      showIdleNotice();
    }
  }
  function showIdleNotice() {
    try {
      if (!document.body) return;
      var d = document.createElement('div');
      d.setAttribute('role', 'status');
      d.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#1e293b;color:#fff;padding:12px 18px;border-radius:10px;font-size:13px;z-index:2147483000;max-width:90vw;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,.3)';
      d.textContent = '오래 사용하지 않아 안전을 위해 로그아웃되었습니다. 다시 사용하시려면 로그인해 주세요.';
      document.body.appendChild(d);
      setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 15000);
    } catch (e) {}
  }
  if (IDLE_MS > 0 && !IS_MOBILE) {
    ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'].forEach(function (ev) {
      global.addEventListener(ev, function () { touchActivity(false); }, { passive: true, capture: true });
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { checkIdle(); } });
    setInterval(checkIdle, 30000);
  }

  loadFromCookie();
  if (isOwnPc() && token) maybeRefresh();   // 내 PC: 접속할 때마다 만료가 가까우면 조용히 갱신해 자동 로그인을 이어 간다
  if (IDLE_MS > 0 && !IS_MOBILE) checkIdle();   // 닫았다가 오래 뒤에 다시 연 경우: 로그인 상태를 읽자마자 판단
  if (idleLogoutApplies()) touchActivity(true);
  // 테스트 아이디 폐지(2026-11-15): 접속 시 남아 있는 옛 테스트 토큰이 있으면 지운다.
  if (isTestToken(token)) clear(true);

  global.KAuth = {
    ensureLogin: ensureLogin,
    getToken: getToken,
    hasValidLogin: hasValidLogin,
    logout: logout,
    // 2026-11-12 — 로그인 팝오버의 "회원 가입": 로그인 창을 가입 화면으로 바로 연다. 가입·로그인이 끝나면 기다리던 호출에 토큰을 돌려준다.
    openSignup: function () {
      return new Promise(function (resolve) { waiters.push(resolve); showOverlay(); openSignup(); });
    },
    // 2026-11-11 — 나비웹 도우미가 K-Law 창을 열 때, 이미 로그인한 나비웹에서 넘겨 준 토큰으로 재인증 없이 들어온다.
    // 호출하는 쪽(klaw-assist.js)이 부모 창 출처를 직접 확인한 뒤에만 부른다. 형식이 맞지 않거나 이미 만료된 값은 받지 않는다.
    adopt: function (t, exp) {
      exp = Number(exp);
      if (typeof t !== 'string' || t.length < 20 || t.length > 4000 || !(exp > Date.now() + 60000)) return false;
      persist(t, exp);
      return true;
    },
    fetchWithAuth: function () {   // 진행 중인 요청이 있는 동안은 비활동으로 보지 않는다
      inflight++;
      var p = fetchWithAuth.apply(null, arguments);
      var done = function () { inflight = Math.max(0, inflight - 1); touchActivity(true); };
      p.then(done, done);
      return p;
    },
  };
})(window);

// >>> hondi-ai-proof
// ── AI 호출에 로그인 증명 붙이기 (2026-11-26) ─ 원본: auth/ai-proof.js
// 이 블록은 gopang-wallet.js 와 auth/k-service-auth-client.js 에 똑같이 들어 있다(여러 서비스 화면이 이 두 파일을 불러온다).
// 고칠 때는 원본을 고치고 tools/sync_ai_proof.py 를 실행한다.
// 나비 AI 서버로 보내는 AI 요청에만 증명(전화 인증 토큰, 지갑 서명 토큰)을 본문에 더한다.
// 증명을 못 만들면 원래 요청을 그대로 보낸다. (2026-11-30) 화면 방문은 로그인 없이 되지만, 서버를 부르는 서비스가
// LOGIN_REQUIRED 로 거절되면 로그인 요청 팝업을 띄운다. 응답은 바꾸지 않고 그대로 돌려준다.
(function (g) {
  if (!g || typeof g.fetch !== 'function' || g.__hondiAiProof) return;
  g.__hondiAiProof = true;
  var ORIGIN = 'https://hondi-proxy.tensor-city.workers.dev';
  var PATHS = /^\/(chat\/completions|deepseek|llm\/relay|business\/relay|ai\/chat|gemini\/|web-search|gov\/task\/registry\/match|health\/demo-consult|logistics\/demo-match|social\/demo-match)/;
  // 로그인이 필요한 서비스 경로(팝업 대상). 화면을 여는 것만으로 부르는 조회 경로는 넣지 않는다.
  var GATED = /^\/(chat\/completions|deepseek|llm\/relay|[a-z]+\/relay|ai\/chat|gemini\/|web-search|gov\/task\/registry\/match|health\/demo-consult|logistics\/demo-match|social\/demo-match|kmail\/(chat|assist)|kaddress\/chat|kfoi\/chat|procedures\/(plan|draft)|biz\/(ai-chat|marketing-plan|reviews\/reply-draft)|profile\/document-scan)(?=$|[?\/])/;
  var NEED = { LOGIN_REQUIRED: 1, TOKEN_EXPIRED: 1, TOKEN_INVALID: 1 };
  var AUTH_SRC = 'https://naviweb.kr/auth/k-service-auth-client.js?v=20261130a';
  var orig = g.fetch.bind(g);

  function loadAuth() {
    if (g.KAuth) return Promise.resolve(g.KAuth);
    return new Promise(function (resolve) {
      var sc = g.document.createElement('script');
      sc.src = AUTH_SRC;
      sc.onload = function () { resolve(g.KAuth || null); };
      sc.onerror = function () { resolve(null); };
      g.document.head.appendChild(sc);
    });
  }
  function el(tag, css, text) { var e = g.document.createElement(tag); e.style.cssText = css; if (text) e.textContent = text; return e; }
  // code: 서버가 돌려준 거절 사유. 로그인 상태가 살아 있는데 LOGIN_REQUIRED 면(일시 오류) 팝업을 띄우지 않는다.
  function loginPopup(code) {
    var d = g.document;
    if (!d || !d.body || d.getElementById('navi-login-popup')) return false;
    var loggedIn = !!(g.KAuth && g.KAuth.hasValidLogin && g.KAuth.hasValidLogin());
    if (loggedIn && code !== 'TOKEN_EXPIRED' && code !== 'TOKEN_INVALID') return false;
    var back = el('div', 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147482000;display:flex;align-items:center;justify-content:center;padding:24px');
    back.id = 'navi-login-popup';
    var box = el('div', 'background:#fff;color:#1c1b1f;border-radius:28px;max-width:360px;width:100%;padding:24px;box-shadow:0 8px 32px rgba(0,0,0,.28);font:14px/1.6 Roboto,Pretendard,system-ui,sans-serif;text-align:left');
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'navi-login-title');
    var h = el('h2', 'margin:0 0 12px;font-size:22px;font-weight:500;line-height:1.35', '로그인이 필요합니다'); h.id = 'navi-login-title';
    var msg = el('p', 'margin:0;color:#49454f', '이 서비스는 서버를 호출하므로 로그인한 뒤 이용할 수 있습니다. 화면과 사용법은 로그인 없이 둘러볼 수 있습니다.');
    var row = el('div', 'display:flex;justify-content:flex-end;gap:8px;margin-top:24px');
    var btn = 'border:0;border-radius:20px;padding:10px 20px;font:500 14px/20px Roboto,Pretendard,system-ui,sans-serif;cursor:pointer;';
    var no = el('button', btn + 'background:transparent;color:#1A73E8', '닫기'); no.type = 'button';
    var yes = el('button', btn + 'background:#1A73E8;color:#fff', '로그인'); yes.type = 'button';
    function close() { back.remove(); d.removeEventListener('keydown', onKey, true); }
    function onKey(ev) { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } }
    no.onclick = close;
    back.onclick = function (ev) { if (ev.target === back) close(); };
    yes.onclick = function () {
      yes.disabled = true;
      loadAuth().then(function (K) {
        if (!K) { yes.disabled = false; msg.textContent = '로그인 화면을 불러오지 못했습니다. 잠시 뒤 다시 눌러 주세요.'; return; }
        close();
        // 서버가 만료·무효라고 한 로그인은 지우고 다시 로그인한다
        if (loggedIn && K.logout) K.logout();
        K.ensureLogin().catch(function () { /* 사용자가 로그인 창을 닫음 */ });
      });
    };
    d.addEventListener('keydown', onKey, true);
    row.appendChild(no); row.appendChild(yes);
    box.appendChild(h); box.appendChild(msg); box.appendChild(row); back.appendChild(box); d.body.appendChild(back);
    yes.focus();
    return true;
  }
  g.NaviLoginPopup = loginPopup;
  // 거절 응답이면 팝업을 띄운다. 응답 본문은 복사본만 읽는다.
  function watch(p) {
    return p.then(function (r) {
      if (r && (r.status === 400 || r.status === 401) && r.clone) {
        r.clone().json().then(function (d) {
          var c = d && (NEED[d.error] ? d.error : d.code);
          if (NEED[c]) loginPopup(c);
        }).catch(function () { /* JSON 이 아니면 무시 */ });
      }
      return r;
    });
  }
  var tok = '', tokGuid = '', tokUntil = 0, failUntil = 0, pending = null;

  function cookie(name) {
    try { var m = g.document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; } catch (e) { return ''; }
  }
  function alive(t, exp) { return !!t && t.indexOf('tid-') !== 0 && (!exp || Date.now() < exp - 30000); }
  function phoneToken() {
    var t = cookie('hondi_pvt'), e = Number(cookie('hondi_pvt_exp') || 0);
    if (alive(t, e)) return t;
    try { var o = JSON.parse(g.sessionStorage.getItem('hondi_host_pvt') || 'null'); if (o && alive(String(o.token || ''), Number(o.exp))) return o.token; } catch (e2) {}
    return '';
  }
  function walletGuid(w) {
    if (w.guid) return w.guid;
    var stores = ['localStorage', 'sessionStorage'];
    for (var i = 0; i < stores.length; i++) {
      try { var u = JSON.parse(g[stores[i]].getItem('gopang_user_v4') || 'null'); if (u && u.ipv6 && !u.isGuest && !u.isTemp) return u.ipv6; } catch (e) {}
    }
    return '';
  }
  function walletToken() {
    var w = g.gopangWallet;
    // 공용 PC 의 대리 서명(_isSessionProxy)은 서명할 때 팝업이 뜨므로 쓰지 않는다
    if (!w || w._isSessionProxy || !w.publicKeyB64u || typeof w.signPayload !== 'function') return Promise.resolve('');
    var guid = walletGuid(w), now = Date.now();
    if (!guid) return Promise.resolve('');
    if (tok && tokGuid === guid && now < tokUntil) return Promise.resolve(tok);
    if (now < failUntil) return Promise.resolve('');
    if (!pending) {
      var ts = now;
      pending = Promise.resolve(w.signPayload('auth-issue:' + guid + ':' + w.publicKeyB64u + ':ai:' + ts))
        .then(function (signature) {
          return orig(ORIGIN + '/auth/issue', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ guid: guid, pubkey: w.publicKeyB64u, signature: signature, ts: ts, level: 'L0', svc: 'ai' }),
          });
        })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || !d.token) { failUntil = Date.now() + 60000; return ''; }
          tok = d.token; tokGuid = guid; tokUntil = Date.now() + 55 * 60000; return tok;
        })
        .catch(function () { failUntil = Date.now() + 60000; return ''; })
        .then(function (t) { pending = null; return t; });
    }
    // 대화가 늦어지지 않게 오래 기다리지 않는다(늦게 받은 토큰은 다음 요청부터 쓴다)
    return Promise.race([pending, new Promise(function (res) { setTimeout(function () { res(''); }, 2500); })]);
  }

  g.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && typeof input.href === 'string' ? input.href : '');
    if (url.indexOf(ORIGIN + '/') !== 0) return orig(input, init);
    var path = url.slice(ORIGIN.length), gated = GATED.test(path);
    function send(i, o) { return gated ? watch(orig(i, o)) : orig(i, o); }
    if (!PATHS.test(path) || !init || String(init.method || '').toUpperCase() !== 'POST' || typeof init.body !== 'string') {
      return send(input, init);
    }
    var body;
    try { body = JSON.parse(init.body); } catch (e) { return send(input, init); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.gopang_token) return send(input, init);
    return walletToken().catch(function () { return ''; }).then(function (wt) {
      var pt = body.phone_verify_token ? '' : phoneToken();
      if (!pt && !wt) return send(input, init);
      if (pt) body.phone_verify_token = pt;
      if (wt) body.gopang_token = wt;
      var next = {};
      for (var k in init) next[k] = init[k];
      next.body = JSON.stringify(body);
      return send(input, next);
    });
  };
})(typeof window !== 'undefined' ? window : null);
// <<< hondi-ai-proof
