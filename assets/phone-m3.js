/*
 * assets/phone-m3.js — 나비웹 폰 화면 Material 3 틀 (2026-12-07, 주피터 지시)
 *
 * webapp.html 의 기존 기능(대화·입력·메뉴·결제 등)은 그대로 두고, 그 둘레에 새 레이아웃의 틀을 만든다.
 *   상단 앱 바(64dp)  : 메뉴 · 제목(나비 / 나만의 AI 비서) · 알림 · 대화 상대 찾기
 *   하단 내비(80dp)   : 대화 · 사람 · 금고 · 서비스 (기존 화면을 여는 단추)
 * 켜짐 조건은 <html class="m3"> 이다(webapp.html 머리의 작은 스크립트가 정한다).
 *   - 다른 창 안에 들어간 화면(iframe)과 ?embed=1 로 연 새 창은 대화창만 보이도록 켜지 않는다.
 *   - ?m3=0 으로 열면 이 기기에서 옛 화면으로 되돌린다(?m3=1 로 다시 켠다).
 */
(function () {
  'use strict';
  var d = document, w = window, root = d.documentElement;
  if (!root.classList.contains('m3')) return;

  var SVG = function (p) { return '<svg viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>'; };
  var ICON = {
    menu: SVG('<path d="M4 6h16M4 12h16M4 18h16"/>'),
    bell: SVG('<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
    search: SVG('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
    chat: SVG('<path d="M4 5h16v11H9l-5 4z"/>'),
    people: SVG('<circle cx="9" cy="9" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="10" r="2.5"/><path d="M16 14.5a5 5 0 0 1 5 5.5"/>'),
    vault: SVG('<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/><path d="M9.5 12l2 2 3-4"/>'),
    apps: SVG('<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>')
  };
  var WING = '<svg viewBox="0 0 24 24" aria-hidden="true" class="m3-wing"><path d="M12 12C8 4 3 5 4 10s5 6 8 2zM12 12c4-8 9-7 8-2s-5 6-8 2zM12 12c-3 1-6 6-3 8s4-3 3-8zM12 12c3 1 6 6 3 8s-4-3-3-8z"/></svg>';

  function call(name) {
    try { if (typeof w[name] === 'function') { w[name](); return true; } } catch (e) { /* 호출 실패는 화면을 막지 않는다 */ }
    return false;
  }

  /* 앱 안(PC 앱·안드로이드 앱)에서는 설치 안내를 감춘다. */
  try {
    if (w.naviwebDesktop || /NaviwebDesktop\//i.test(navigator.userAgent || '')) root.classList.add('m3-in-app');
  } catch (e) { /* 표식만 빠진다 */ }

  /* 스낵바 — 짧은 안내 한 줄. */
  var snackT = 0;
  function snack(text) {
    var s = d.getElementById('m3-snack');
    if (!s) { s = d.createElement('div'); s.id = 'm3-snack'; s.setAttribute('role', 'status'); s.setAttribute('aria-live', 'polite'); d.body.appendChild(s); }
    s.textContent = text; s.classList.add('show');
    clearTimeout(snackT); snackT = setTimeout(function () { s.classList.remove('show'); }, 3200);
  }

  /* 알림 — 서비스 워커가 띄워 둔 알림을 대화창에 카드로 보여 준다(notify-inbox.js). */
  function pendingCount() {
    try {
      if (!('serviceWorker' in navigator)) return Promise.resolve(0);
      return navigator.serviceWorker.ready.then(function (reg) { return reg.getNotifications(); }).then(function (l) { return (l || []).filter(function (n) { return n.title || n.body; }).length; }).catch(function () { return 0; });
    } catch (e) { return Promise.resolve(0); }
  }
  function paintBadge() {
    pendingCount().then(function (n) {
      var b = d.getElementById('m3-bell-badge'), btn = d.getElementById('m3-bell');
      if (!b || !btn) return;
      b.hidden = !n; b.textContent = n > 9 ? '9+' : String(n);
      btn.setAttribute('aria-label', n ? '알림 ' + n + '개' : '알림');
    });
  }
  function openNotices() {
    pendingCount().then(function (n) {
      if (!n) { snack('새 알림이 없습니다.'); return; }
      import('/src/gopang/ui/notify-inbox.js').then(function (m) { return m.showPendingNotifications(); }).then(paintBadge).catch(function () { snack('알림을 불러오지 못했습니다.'); });
    });
  }


  /* ── 사람 탭: 대화 상대 · 메시지 수신함 (2026-12-07 설계 5·6) ── */
  var People = (function () {
    var el = null, tab = 'contacts';
    var COLORS = [['#DCE6FB', '#0B2A6B'], ['#E6EAF3', '#1B1F2A'], ['#FDE9C2', '#5C3B00']];
    function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function me() { try { var u = JSON.parse(localStorage.getItem('gopang_user_v4') || sessionStorage.getItem('gopang_user_v4') || 'null'); return u && (u.guid || u.ipv6) || 'anon'; } catch (e) { return 'anon'; } }
    function contacts() {
      try { var a = JSON.parse(localStorage.getItem('hondi_frequent_users_v1:' + me()) || '[]'); return Array.isArray(a) ? a.filter(function (u) { return u && u.handle; }) : []; } catch (e) { return []; }
    }
    function when(ts) {
      if (!ts) return '';
      var t = new Date(ts), n = new Date();
      if (t.toDateString() === n.toDateString()) return t.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
      return t.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
    }
    function notices() {
      if (!('serviceWorker' in navigator)) return Promise.resolve([]);
      return navigator.serviceWorker.ready.then(function (r) { return r.getNotifications(); }).then(function (l) { return l.filter(function (n) { return n.title || n.body; }); }).catch(function () { return []; });
    }
    function invites() {
      return import('/src/gopang/p2p/signal-auth.js').then(function (m) {
        var g = m.currentGuid && m.currentGuid(); if (!g) return [];
        return m.signalPost('/invite/list', g, {}).then(function (r) { return r && r.ok && r.data && Array.isArray(r.data.items) ? r.data.items : []; });
      }).catch(function () { return []; });
    }
    function respond(inv, decision) {
      return import('/src/gopang/p2p/signal-auth.js').then(function (m) {
        return m.signalPost('/invite/respond', m.currentGuid(), { id: inv.id, decision: decision });
      }).then(function (r) {
        if (!r || !r.ok) { snack('처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'); return; }
        var st = r.data && r.data.status;
        if (decision === 'accept' && st === 'accepted') {
          var h = (r.data && r.data.from_handle) || inv.from_handle;
          People.close();
          import('/src/gopang/ui/p2p-chat.js').then(function (c) { return c.inviteByHandle(h); }).catch(function () { snack('대화를 시작하지 못했습니다. 상대가 앱을 열면 다시 시도해 주세요.'); });
          return;
        }
        render();
      }).catch(function () { snack('처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'); });
    }
    function paintTabs(n) {
      el.querySelector('[data-tab="inbox"] .m3-tabbadge').textContent = n || '';
      el.querySelector('[data-tab="inbox"] .m3-tabbadge').hidden = !n;
      Array.prototype.forEach.call(el.querySelectorAll('.m3-tab'), function (b) { b.setAttribute('aria-selected', b.getAttribute('data-tab') === tab ? 'true' : 'false'); });
    }
    function render() {
      if (!el) return;
      var list = el.querySelector('.m3-plist');
      Promise.all([notices(), invites()]).then(function (res) {
        var ns = res[0], iv = res[1];
        var open = iv.filter(function (v) { return v.status === 'pending' || v.status === 'seen'; });
        paintTabs(ns.length + open.length);
        if (tab === 'contacts') {
          var cs = contacts();
          if (!cs.length) { list.innerHTML = '<div class="m3-pnote">아직 대화한 상대가 없습니다.<br>아래 <b>상대 찾기</b>로 상대를 찾아보세요.</div>'; return; }
          list.innerHTML = '<div class="m3-psec">최근 대화</div>' + cs.map(function (u, i) {
            var nm = u.nickname || u.handle, c = COLORS[i % 3];
            return '<button type="button" class="m3-prow" data-i="' + i + '"><span class="m3-av" style="background:' + c[0] + ';color:' + c[1] + '">' + esc(String(nm).charAt(0)) + '</span><span class="m3-ptxt"><span class="m3-pname">' + esc(nm) + '</span><span class="m3-psub">' + esc(u.handle) + (u.region ? ' · ' + esc(u.region) : '') + '</span></span><span class="m3-ptime">' + esc(when(u.last_used)) + '</span></button>';
          }).join('');
          Array.prototype.forEach.call(list.querySelectorAll('.m3-prow'), function (b) {
            b.addEventListener('click', function () { startChat(cs[+b.getAttribute('data-i')]); });
          });
        } else {
          if (!ns.length && !iv.length) { list.innerHTML = '<div class="m3-pnote">새 메시지가 없습니다.</div>'; return; }
          var html = iv.map(function (v, i) {
            var nm = esc(v.from_name || v.from_handle || '상대'), c = COLORS[i % 3], pend = v.status === 'pending' || v.status === 'seen';
            return '<div class="m3-pcard"><div class="m3-pcardhead"><span class="m3-av" style="background:' + c[0] + ';color:' + c[1] + '">' + esc(String(v.from_name || v.from_handle || '?').charAt(0)) + '</span><span class="m3-ptxt"><span class="m3-pname">' + nm + '</span><span class="m3-psub">대화 요청 · ' + esc(when(Date.parse(String(v.created || '').replace(' ', 'T')))) + '</span></span></div>' +
              (pend ? '<div class="m3-pbody">' + nm + '님이 대화를 시도했습니다.</div><div class="m3-pcardrow m3-pend"><button type="button" class="m3-pbtn2" data-r="decline" data-i="' + i + '">거절</button><button type="button" class="m3-pbtn" data-r="accept" data-i="' + i + '">수락</button></div>'
                    : '<div class="m3-pbody">' + (v.status === 'accepted' ? '수락한 요청입니다.' : '거절한 요청입니다.') + '</div>') + '</div>';
          }).join('');
          html += ns.map(function (n, i) {
            return '<div class="m3-pcard"><div class="m3-pname">' + esc(n.title || '알림') + '</div><div class="m3-pbody">' + esc(n.body || '') + '</div><div class="m3-pcardrow"><span class="m3-ptime">' + esc(when(n.timestamp)) + '</span><button type="button" class="m3-pbtn" data-n="' + i + '">확인</button></div></div>';
          }).join('');
          list.innerHTML = html;
          Array.prototype.forEach.call(list.querySelectorAll('[data-r]'), function (b) {
            b.addEventListener('click', function () { b.disabled = true; respond(iv[+b.getAttribute('data-i')], b.getAttribute('data-r')); });
          });
          Array.prototype.forEach.call(list.querySelectorAll('[data-n]'), function (b) {
            b.addEventListener('click', function () { try { ns[+b.getAttribute('data-n')].close(); } catch (e) { } paintBadge(); render(); });
          });
        }
      });
    }
    function startChat(u) {
      People.close();
      import('/src/gopang/ui/p2p-chat.js').then(function (m) { return m.startP2PCall({ guid: u.guid, handle: u.handle, nickname: u.nickname, region: u.region, country_code: u.country_code }); })
        .catch(function () { snack('대화를 시작하지 못했습니다.'); });
    }
    function build() {
      if (el) return;
      el = d.createElement('section');
      el.id = 'm3-people'; el.hidden = true; el.setAttribute('aria-label', '사람');
      el.innerHTML =
        '<header class="m3-phead"><span>사람</span><button type="button" class="m3-ib" id="m3-pfind-top" aria-label="대화 상대 찾기">' + ICON.search + '</button></header>' +
        '<div class="m3-tabs" role="tablist"><button type="button" role="tab" class="m3-tab" data-tab="contacts">대화 상대</button><button type="button" role="tab" class="m3-tab" data-tab="inbox">메시지 수신함<span class="m3-tabbadge" hidden></span></button></div>' +
        '<div class="m3-plist"></div>' +
        '<button type="button" class="m3-fab" id="m3-pfind">' + ICON.people + '<span>상대 찾기</span></button>';
      d.getElementById('app').insertBefore(el, d.getElementById('m3-nav'));
      Array.prototype.forEach.call(el.querySelectorAll('.m3-tab'), function (b) { b.addEventListener('click', function () { tab = b.getAttribute('data-tab'); render(); }); });
      var find = function () { if (!call('openP2PSearch')) snack('대화 상대 찾기를 열지 못했습니다.'); };
      el.querySelector('#m3-pfind').addEventListener('click', find);
      el.querySelector('#m3-pfind-top').addEventListener('click', find);
    }
    function open() { build(); call('closeRightMenu'); call('closePDV'); call('closeLeftMenu'); el.hidden = false; root.classList.add('m3-people-open'); render(); }
    function close() { if (el) el.hidden = true; root.classList.remove('m3-people-open'); }
    function isOpen() { return !!el && !el.hidden; }
    return { open: open, close: close, isOpen: isOpen };
  })();

  function build() {
    var panel = d.getElementById('ai-panel'), app = d.getElementById('app');
    if (!panel || !app || d.getElementById('m3-appbar')) return;

    var bar = d.createElement('header');
    bar.id = 'm3-appbar';
    bar.innerHTML =
      '<button type="button" id="m3-menu" class="m3-ib" aria-label="메뉴 열기">' + ICON.menu + '</button>' +
      '<div class="m3-title"><div class="m3-title-row"><button type="button" class="m3-logo" id="m3-logo" aria-label="나비 숫자 코드 인식"><span class="m3-vf"><i></i><img src="/icons/navi-logo-mark.png?v=20261207" alt="" width="16" height="19"></span></button><span class="m3-sub" id="m3-sub" hidden></span></div></div>' +
      '<button type="button" id="m3-bell" class="m3-ib" aria-label="알림">' + ICON.bell + '<span class="m3-badge" id="m3-bell-badge" hidden></span></button>' +
      '<button type="button" id="m3-find" class="m3-ib" aria-label="대화 상대 찾기">' + ICON.search + '</button>';
    panel.insertBefore(bar, panel.firstChild);

    var nav = d.createElement('nav');
    nav.id = 'm3-nav';
    nav.setAttribute('aria-label', '주요 화면');
    nav.innerHTML =
      '<button type="button" class="m3-grab" id="m3-grab" aria-label="하단 메뉴 접기 또는 펼치기" aria-expanded="true" aria-controls="m3-dests"><span></span></button>' +
      '<div class="m3-dests" id="m3-dests">' +
      '<button type="button" class="m3-dest" data-dest="chat" aria-current="page"><span class="m3-ind">' + ICON.chat + '</span><span>대화</span></button>' +
      '<button type="button" class="m3-dest" data-dest="people"><span class="m3-ind">' + ICON.people + '</span><span>사람</span></button>' +
      '<button type="button" class="m3-dest" data-dest="vault"><span class="m3-ind">' + ICON.vault + '</span><span>금고</span></button>' +
      '<button type="button" class="m3-dest" data-dest="apps"><span class="m3-ind">' + ICON.apps + '</span><span>서비스</span></button>' +
      '</div>';
    app.appendChild(nav);

    d.getElementById('m3-logo').addEventListener('click', function () { if (!call('openHondiScanner')) snack('숫자 코드 인식을 열지 못했습니다.'); });
    d.getElementById('m3-menu').addEventListener('click', function () { People.close(); paintNavSoon(); call('openLeftMenu'); });
    d.getElementById('m3-bell').addEventListener('click', openNotices);
    d.getElementById('m3-find').addEventListener('click', function () { if (!call('openP2PSearch')) snack('대화 상대 찾기를 열지 못했습니다.'); });

    var go = {
      chat: function () { try { People.close(); call('closeRightMenu'); call('closePDV'); call('closeLeftMenu'); } catch (e) { } },
      people: function () { People.open(); },
      vault: function () { People.close(); call('openPDV'); },
      apps: function () { People.close(); call('openRightMenu'); },
      manual: function () { call('openUserManual'); }
    };
    nav.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('.m3-dest'); if (!b) return;
      var k = b.getAttribute('data-dest'); if (go[k]) go[k]();
    });


    /* ── 하단 패널: 손잡이를 끌어올리면 메뉴가 펼쳐지고, 끌어내리면 손잡이만 남는다 ── */
    (function () {
      var grab = d.getElementById('m3-grab'), KEY = 'navi_nav_collapsed';
      var probe = d.createElement('div'); probe.style.cssText = 'position:fixed;left:0;top:0;height:env(safe-area-inset-bottom,0px);width:0;visibility:hidden;pointer-events:none';
      d.body.appendChild(probe);
      var GRAB = 32, DESTS = 72;
      function sb() { return probe.offsetHeight || 0; }
      function minH() { return GRAB + sb(); }
      function maxH() { return GRAB + DESTS + sb(); }
      function setCollapsed(c, save) {
        root.classList.toggle('m3-nav-collapsed', c);
        grab.setAttribute('aria-expanded', c ? 'false' : 'true');
        root.style.removeProperty('--m3-nav-h');
        if (save) { try { localStorage.setItem(KEY, c ? '1' : '0'); } catch (e) { } }
      }
      var saved = null; try { saved = localStorage.getItem(KEY); } catch (e) { }
      setCollapsed(saved === '1', false);

      var st = null;
      function down(ev) {
        if (ev.button != null && ev.button > 0) return;
        st = { y: ev.clientY, t: Date.now(), h0: nav.offsetHeight, moved: false, id: ev.pointerId, last: ev.clientY, lt: Date.now(), v: 0 };
      }
      function move(ev) {
        if (!st || ev.pointerId !== st.id) return;
        var dy = ev.clientY - st.y;
        if (!st.moved) {
          if (Math.abs(dy) < 8) return;
          st.moved = true; root.classList.add('m3-dragging');
          try { nav.setPointerCapture(ev.pointerId); } catch (e) { }
          root.classList.remove('m3-nav-collapsed');   /* 끄는 동안은 메뉴 줄이 보이게 */
        }
        var now = Date.now(); if (now > st.lt) st.v = (ev.clientY - st.last) / (now - st.lt); st.last = ev.clientY; st.lt = now;
        var h = Math.max(minH(), Math.min(maxH(), st.h0 - dy));
        root.style.setProperty('--m3-nav-h', h + 'px');
        ev.preventDefault();
      }
      function up(ev) {
        if (!st || ev.pointerId !== st.id) return;
        var s = st; st = null; root.classList.remove('m3-dragging');
        if (!s.moved) return;
        var h = parseFloat(root.style.getPropertyValue('--m3-nav-h')) || s.h0, mid = (minH() + maxH()) / 2;
        var collapse = Math.abs(s.v) > 0.5 ? s.v > 0 : h < mid;   /* 빠르게 튕기면 방향대로 */
        setCollapsed(collapse, true);
        s.swallow = true; swallowUntil = Date.now() + 350;
      }
      var swallowUntil = 0;
      nav.addEventListener('pointerdown', down);
      nav.addEventListener('pointermove', move);
      nav.addEventListener('pointerup', up);
      nav.addEventListener('pointercancel', up);
      /* 끌고 난 직후에 생기는 클릭이 메뉴 단추를 누르지 않게 한다 */
      nav.addEventListener('click', function (ev) { if (Date.now() < swallowUntil) { ev.stopPropagation(); ev.preventDefault(); } }, true);
      grab.addEventListener('click', function () { setCollapsed(!root.classList.contains('m3-nav-collapsed'), true); });
    })();

    /* ── 상단 막대 숨김: 평소에는 접어 두고, 맨 위 손잡이를 끌어내리면 내려온다 ──
     * 손잡이 칸(#m3-barzone .m3-bz)만 끌기를 받는다(touch-action:none). 대화 목록은 건드리지 않으므로
     * 대화 스크롤과 겹치지 않고, 상태 표시줄 아래에서 시작하므로 안드로이드 알림창 끌기와도 겹치지 않는다. */
    (function () {
      var zone = d.createElement('div');
      zone.id = 'm3-barzone';
      zone.innerHTML = '<button type="button" class="m3-bz" id="m3-bz" aria-label="상단 메뉴 막대 내리기" aria-expanded="false"><span></span></button>';
      panel.insertBefore(zone, bar.nextSibling);
      var bz = d.getElementById('m3-bz'), logo = d.getElementById('m3-logo');
      var p = 0, st = null, swallowUntil = 0, timers = [];
      root.classList.add('m3-bar-off');
      function H() { return bar.offsetHeight || 64; }
      function paint(v) { p = Math.max(0, Math.min(1, v)); root.style.setProperty('--m3-bar-p', String(p)); }
      function sweep() { logo.classList.remove('m3-vf-go'); void logo.offsetWidth; logo.classList.add('m3-vf-go'); }
      function settle(open, fromUser) {
        root.classList.remove('m3-bardrag');
        if (open) root.classList.remove('m3-bar-off');
        paint(open ? 1 : 0);
        bz.setAttribute('aria-expanded', open ? 'true' : 'false');
        bz.setAttribute('aria-label', open ? '상단 메뉴 막대 올리기' : '상단 메뉴 막대 내리기');
        if (open) sweep();
        else setTimeout(function () { if (p === 0) root.classList.add('m3-bar-off'); }, 260);
        if (fromUser) cancelHint();
      }
      function down(ev) {
        if (ev.button != null && ev.button > 0) return;
        st = { y: ev.clientY, p0: p, id: ev.pointerId, moved: false, last: ev.clientY, lt: Date.now(), v: 0, el: ev.currentTarget };
      }
      function move(ev) {
        if (!st || ev.pointerId !== st.id) return;
        var dy = ev.clientY - st.y;
        if (!st.moved) {
          if (Math.abs(dy) < 8) return;
          st.moved = true; cancelHint();
          root.classList.add('m3-bardrag'); root.classList.remove('m3-bar-off');
          try { st.el.setPointerCapture(ev.pointerId); } catch (e) { }
        }
        var now = Date.now(); if (now > st.lt) st.v = (ev.clientY - st.last) / (now - st.lt); st.last = ev.clientY; st.lt = now;
        paint(st.p0 + dy / H());
        ev.preventDefault();
      }
      function up(ev) {
        if (!st || ev.pointerId !== st.id) return;
        var s = st; st = null;
        if (!s.moved) return;
        swallowUntil = Date.now() + 350;
        settle(Math.abs(s.v) > 0.5 ? s.v > 0 : p > 0.5, true);   /* 빠르게 튕기면 방향대로, 아니면 절반을 넘었는지로 */
      }
      [bz, bar].forEach(function (el) {
        el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      });
      bar.addEventListener('click', function (ev) { if (Date.now() < swallowUntil) { ev.stopPropagation(); ev.preventDefault(); } }, true);
      bz.addEventListener('click', function () { if (Date.now() < swallowUntil) return; settle(p < 1, true); });   /* 짧게 눌러도(키보드 포함) 열고 닫힌다 */
      w.m3ShowBar = function (open) { settle(open !== false, true); };

      /* ── 처음 한 번 알려 주기: 막대가 잠깐 내려왔다 올라가고, 안내 한 줄이 뜬다 ── */
      var HKEY = 'navi_bar_hint_v1', hint = null;
      function cancelHint() {
        timers.forEach(clearTimeout); timers = [];
        if (hint) { hint.remove(); hint = null; }
        try { localStorage.setItem(HKEY, '1'); } catch (e) { }
      }
      function showHint() {
        hint = d.createElement('div'); hint.id = 'm3-hint'; hint.setAttribute('role', 'status');
        hint.textContent = '화면 맨 위 손잡이를 아래로 끌어내리면 상단 메뉴가 나옵니다. 하단 메뉴는 입력창 왼쪽 네모 버튼입니다.';
        zone.appendChild(hint);
        hint.addEventListener('click', cancelHint);
        settle(true, false);
        timers.push(setTimeout(function () { if (hint) settle(false, false); }, 3600));
        timers.push(setTimeout(cancelHint, 4200));
      }
      var seen = null; try { seen = localStorage.getItem(HKEY); } catch (e) { }
      if (!seen) {
        var tries = 0;
        (function wait() {
          if (++tries > 600) return;
          var ok = d.body.classList.contains('gopang-authed') && !root.classList.contains('m3-peer') && !root.classList.contains('navi-need-pwa') && !w.__naviInstallFlow && !(d.querySelector('#_phone-overlay .mp-dialog') && d.querySelector('#_phone-overlay .mp-dialog').offsetParent);
          if (ok) timers.push(setTimeout(showHint, 900)); else timers.push(setTimeout(wait, 1000));
        })();
      }
    })();

    /* ── 하단 메뉴: 대화 화면에서는 막대를 없애고, 입력창 왼쪽 네모 버튼이 메뉴를 펼친다 ── */
    var inMenu = (function () {
      var pop = null, btn = null;
      var ITEMS = [['chat', '대화', ICON.chat], ['people', '사람', ICON.people], ['vault', '금고', ICON.vault], ['apps', '서비스', ICON.apps]];
      function close() { if (pop) { pop.remove(); pop = null; } if (btn) { btn.setAttribute('aria-expanded', 'false'); btn.classList.remove('open'); } }
      function open() {
        close(); btn = d.getElementById('m3-inmenu'); var slot = d.getElementById('ai-panel-input-slot'); if (!btn || !slot) return;
        pop = d.createElement('div'); pop.id = 'm3-pop'; pop.setAttribute('role', 'menu');
        var cur = nav.querySelector('.m3-dest[aria-current="page"]'); cur = cur ? cur.getAttribute('data-dest') : 'chat';
        pop.innerHTML = ITEMS.map(function (it) {
          return '<button type="button" role="menuitem" class="m3-pi" data-dest="' + it[0] + '"' + (it[0] === cur ? ' aria-current="page"' : '') + '><span class="m3-ind">' + it[2] + '</span><span>' + it[1] + '</span></button>';
        }).join('') + '<button type="button" role="menuitem" class="m3-pm" data-dest="manual">사용법</button>';
        d.body.appendChild(pop);
        var r = slot.getBoundingClientRect(), col = Math.min(600, w.innerWidth);
        pop.style.left = Math.max(12, (w.innerWidth - col) / 2 + 12) + 'px';
        pop.style.bottom = Math.max(8, w.innerHeight - r.top + 2) + 'px';
        btn.setAttribute('aria-expanded', 'true'); btn.classList.add('open');
        pop.addEventListener('click', function (ev) { var b = ev.target.closest('.m3-pi,.m3-pm'); if (!b) return; var k = b.getAttribute('data-dest'); close(); if (go[k]) go[k](); });
      }
      function toggle() { if (pop) close(); else open(); }
      d.addEventListener('pointerdown', function (ev) { if (pop && !ev.target.closest('#m3-pop') && !ev.target.closest('#m3-inmenu')) close(); }, true);
      d.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') close(); });
      d.addEventListener('focusin', function (e) { if (e.target && e.target.classList && e.target.classList.contains('ci-input')) close(); });
      /* 입력 모듈이 칸을 다시 그려도 단추를 다시 붙인다 */
      function ensure() {
        var left = d.querySelector('#ai-panel-input-slot .ci-aux-left');
        if (!left || left.querySelector('#m3-inmenu')) return;
        var b = d.createElement('button'); b.type = 'button'; b.id = 'm3-inmenu'; b.className = 'ci-btn m3-inmenu';
        b.setAttribute('aria-label', '하단 메뉴 열기'); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
        b.innerHTML = ICON.apps; b.addEventListener('click', toggle);
        left.insertBefore(b, left.firstChild);
      }
      return { ensure: ensure, close: close };
    })();
    root.classList.add('m3-bare');

    /* 지금 열려 있는 화면에 맞춰 내비의 선택 표시를 옮긴다. */
    function paintNav() {
      var cur = 'chat';
      var pdv = d.getElementById('pdv-overlay'), rm = d.getElementById('right-menu-overlay');
      if (pdv && pdv.classList.contains('open')) cur = 'vault';
      else if (rm && rm.classList.contains('open')) cur = 'apps';
      else if (People.isOpen()) cur = 'people';
      root.classList.toggle('m3-bare', cur === 'chat');   /* 대화 화면에서만 하단 막대를 감춘다 */
      inMenu.close();
      Array.prototype.forEach.call(nav.querySelectorAll('.m3-dest'), function (b) {
        if (b.getAttribute('data-dest') === cur) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      });
    }
    ['pdv-overlay', 'right-menu-overlay'].forEach(function (id) {
      var el = d.getElementById(id); if (el) new MutationObserver(paintNav).observe(el, { attributes: true, attributeFilter: ['class'] });
    });

    function paintNavSoon() { setTimeout(paintNav, 0); }
    var _po = People.open, _pc = People.close; People.open = function () { _po(); paintNav(); }; People.close = function () { _pc(); paintNav(); };

    /* 대화 상대와 대화 중이면 상대 줄이 앱 바를 대신한다. */
    var peer = d.getElementById('peer-bar');
    if (peer) {
      var paintPeer = function () { root.classList.toggle('m3-peer', getComputedStyle(peer).display !== 'none'); };
      new MutationObserver(paintPeer).observe(peer, { attributes: true, attributeFilter: ['style', 'class'] });
      paintPeer();
    }

    /* 제목 아래 줄 — 지금 대화 중인 전문 분야 이름이 있으면 그것을, 없으면 기본 문구. */
    var sp = d.getElementById('ai-sp-label'), sub = d.getElementById('m3-sub');
    var paintSub = function () { var t = sp && !sp.hidden ? (sp.textContent || '').trim() : ''; if (t === '나만의 AI 비서' || t === '나비') t = ''; sub.textContent = t; sub.hidden = !t; };
    if (sp) new MutationObserver(paintSub).observe(sp, { attributes: true, childList: true, characterData: true, subtree: true });
    paintSub();

    /* 입력 칸에 글을 쓰는 동안은 하단 내비를 접는다(키보드가 올라오는 화면을 넓게). */
    var tT = 0;
    d.addEventListener('focusin', function (e) { if (e.target && e.target.classList && e.target.classList.contains('ci-input')) { clearTimeout(tT); root.classList.add('m3-typing'); } });
    d.addEventListener('focusout', function (e) { if (e.target && e.target.classList && e.target.classList.contains('ci-input')) { clearTimeout(tT); tT = setTimeout(function () { root.classList.remove('m3-typing'); }, 150); } });

    /* 입력 안내 문구 — 입력 모듈이 나중에 붙으므로 붙는 순간에 바꾼다. */
    var slot = d.getElementById('ai-panel-input-slot');
    var setPh = function () { inMenu.ensure(); var t = slot && slot.querySelector('.ci-input'); if (t && t.getAttribute('placeholder') !== '나비에게 지시하세요') t.setAttribute('placeholder', '나비에게 지시하세요'); };
    if (slot) { new MutationObserver(setPh).observe(slot, { childList: true, subtree: true }); setPh(); }

    paintBadge();
    d.addEventListener('visibilitychange', function () { if (!d.hidden) paintBadge(); });
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', build, { once: true }); else build();
})();
