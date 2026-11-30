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
