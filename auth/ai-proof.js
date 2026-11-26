// ── AI 호출에 로그인 증명 붙이기 (2026-11-26) ─ 원본: auth/ai-proof.js
// 이 블록은 gopang-wallet.js 와 auth/k-service-auth-client.js 에 똑같이 들어 있다(여러 서비스 화면이 이 두 파일을 불러온다).
// 고칠 때는 원본을 고치고 tools/sync_ai_proof.py 를 실행한다.
// 나비 AI 서버로 보내는 AI 요청에만 증명(전화 인증 토큰, 지갑 서명 토큰)을 본문에 더한다. 로그인 창은 절대 띄우지 않고,
// 증명을 못 만들면 원래 요청을 그대로 보낸다.
(function (g) {
  if (!g || typeof g.fetch !== 'function' || g.__hondiAiProof) return;
  g.__hondiAiProof = true;
  var ORIGIN = 'https://hondi-proxy.tensor-city.workers.dev';
  var PATHS = /^\/(chat\/completions|deepseek|llm\/relay|business\/relay|ai\/chat|gemini\/)/;
  var orig = g.fetch.bind(g);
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
    if (url.indexOf(ORIGIN + '/') !== 0 || !PATHS.test(url.slice(ORIGIN.length)) ||
        !init || String(init.method || '').toUpperCase() !== 'POST' || typeof init.body !== 'string') {
      return orig(input, init);
    }
    var body;
    try { body = JSON.parse(init.body); } catch (e) { return orig(input, init); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.gopang_token) return orig(input, init);
    return walletToken().catch(function () { return ''; }).then(function (wt) {
      var pt = body.phone_verify_token ? '' : phoneToken();
      if (!pt && !wt) return orig(input, init);
      if (pt) body.phone_verify_token = pt;
      if (wt) body.gopang_token = wt;
      var next = {};
      for (var k in init) next[k] = init[k];
      next.body = JSON.stringify(body);
      return orig(input, next);
    });
  };
})(typeof window !== 'undefined' ? window : null);
