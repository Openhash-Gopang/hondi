// 2026-12-07 — 폰 화면 Material 3 레이아웃: 켜짐 조건, 앱 바·하단 내비 틀, 가로 넘침 방지, 대화창만 보이는 창 제외
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = rd('webapp.html'), css = rd('assets/phone-m3.css'), js = rd('assets/phone-m3.js'), menu = rd('left-menu.html');

function flagFor(search, parentIsSelf, stored = {}) {
  const m = html.match(/<script>try\{var _q=location\.search[\s\S]*?<\/script>/)[0].replace(/^<script>/, '').replace(/<\/script>$/, '');
  const cls = new Set(), store = { ...stored };
  const win = {}; win.parent = parentIsSelf ? win : {};
  win.location = { search }; win.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  win.document = { documentElement: { classList: { add: (c) => cls.add(c) } } };
  vm.runInNewContext(m, { window: win, location: win.location, localStorage: win.localStorage, document: win.document });
  return { on: cls.has('m3'), store };
}

test('최상위 화면은 켜지고, iframe·?embed=1 새 창은 켜지지 않는다', () => {
  assert.equal(flagFor('', true).on, true);
  assert.equal(flagFor('', false).on, false);
  assert.equal(flagFor('?embed=1', true).on, false);
});
test('?m3=0 은 이 기기에서 옛 화면으로 되돌리고 ?m3=1 은 다시 켠다', () => {
  const off = flagFor('?m3=0', true);
  assert.equal(off.on, false); assert.equal(off.store.navi_m3_off, '1');
  assert.equal(flagFor('', true, { navi_m3_off: '1' }).on, false);
  assert.equal(flagFor('?m3=1', true, { navi_m3_off: '1' }).on, true);
});
test('webapp.html 이 새 스타일·스크립트를 불러온다', () => {
  assert.match(html, /<link rel="stylesheet" href="\/assets\/phone-m3\.css\?v=/);
  assert.match(html, /<script src="\/assets\/phone-m3\.js\?v=/);
});
test('하단 내비는 대화·사람·금고·서비스 네 곳이고 기존 화면을 연다', () => {
  for (const k of ['chat', 'people', 'vault', 'apps']) assert.match(js, new RegExp('data-dest="' + k + '"'));
  for (const f of ['openLeftMenu', 'openP2PSearch', 'openPDV', 'openRightMenu']) assert.ok(js.includes(f), f);
});
test('치수: 앱 바 64 · 입력 56 · 하단 패널 손잡이 32 + 메뉴 72, 누르는 영역 48', () => {
  assert.match(css, /#m3-appbar\{[^}]*height:calc\(64px/);
  assert.match(css, /\.ci-card\{[^}]*min-height:56px/);
  assert.match(css, /--m3-nav-h:calc\(var\(--m3-grab-h\) \+ var\(--m3-dests-h\)/);
  assert.match(css, /\.m3-ib\{[^}]*width:48px;height:48px/);
});
test('모든 규칙은 html.m3 아래에만 있다(스낵바 제외)', () => {
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const sel of body.split('}').map((r) => r.split('{')[0].trim()).filter(Boolean)) {
    for (const one of sel.split(',').map((x) => x.trim())) {
      if (/^@|^[a-z0-9% ,.]*$/i.test(one) && !one.startsWith('html')) { /* @keyframes 안쪽 등 */ }
      else assert.ok(one.startsWith('html.m3') || one.startsWith('#m3-snack'), one);
    }
  }
});
test('가로로 넘치지 않는다', () => {
  assert.match(css, /html\.m3,html\.m3 body\{overflow-x:hidden\}/);
});
test('옛 위쪽 줄은 숨기되 요소는 남긴다(기존 스크립트가 쓴다)', () => {
  assert.match(css, /#ai-panel-topbar\{display:none!important\}/);
  assert.match(html, /id="ai-panel-topbar"/);
});
test('왼쪽 메뉴: 나비웹 제목, 56dp 알약 항목, 용어 정리', () => {
  assert.match(menu, /<div class="menu-title">나비웹<\/div>/);
  assert.match(menu, /\.menu-item\{min-height:56px/);
  assert.ok(!menu.includes('상단 검색(🔍)'));
});

const rmenu = rd('right-menu.html');
test('서비스 탭: 하단 내비 위까지 가득 채우고, 앱 바·검색 칸이 설계 치수를 따른다', () => {
  assert.match(css, /html\.m3 \.right-menu-overlay\{bottom:var\(--m3-nav-h\)/);
  assert.match(css, /html\.m3 \.right-menu-drawer\{width:100%;max-width:none/);
  assert.match(rmenu, /\.menu-header\{[^}]*height:calc\(64px/);
  assert.match(rmenu, /\.menu-search\{[^}]*height:56px/);
  assert.match(rmenu, /aria-label="대화로 돌아가기"/);
});
test('넓은 창에서도 서랍·서비스 화면은 600 폭 기둥 안에 놓인다', () => {
  assert.match(css, /html\.m3 \.right-menu-overlay,html\.m3 \.left-menu-overlay,html\.m3 \.pdv-overlay\{left:max\(0px,calc\(50% - 300px\)\)/);
});

const pdv = rd('pdv.html');
test('금고: 부모 화면이 새 레이아웃이면 같이 켜고, 하단 내비 위까지 채우며, 뒤로 가기가 있다', () => {
  assert.match(pdv, /parent\.document\.documentElement\.classList\.contains\('m3'\)\)document\.documentElement\.classList\.add\('m3'\)/);
  assert.match(pdv, /html\.m3:root:root\{--teal:var\(--m3-primary,#2563EB\)/);
  assert.match(pdv, /id="m3-back"[^>]*aria-label="대화로 돌아가기"/);
  assert.match(css, /html\.m3 \.pdv-overlay\{bottom:var\(--m3-nav-h\)/);
  assert.match(css, /\.pdv-overlay\{left:max\(0px,calc\(50% - 300px\)\)/);
});

test('서랍·서비스·금고 오버레이는 기둥 밖으로 비치지 않게 잘린다', () => {
  assert.match(css, /\.pdv-overlay\{overflow:hidden\}/);
});

const m3js = rd('assets/phone-m3.js');
test('사람 탭: 대화 상대·메시지 수신함 화면이 있고 내비가 연결된다', () => {
  assert.match(m3js, /people: function \(\) \{ People\.open\(\); \}/);
  assert.match(m3js, /data-tab="contacts"/);
  assert.match(m3js, /data-tab="inbox"/);
  assert.match(m3js, /hondi_frequent_users_v1:/);
  assert.match(m3js, /startP2PCall/);
  assert.match(m3js, /id="m3-pfind"/);
  assert.match(css, /html\.m3 #m3-people\{[^}]*bottom:var\(--m3-nav-h\)/);
  assert.match(css, /\.m3-tabbadge/);
});

test('사람 화면의 아이콘도 윤곽선(fill none)으로 그려진다', () => {
  assert.match(css, /html\.m3 #m3-people svg\{width:24px;height:24px;fill:none;stroke:currentColor/);
});

test('수신함: 대화 요청 목록을 불러와 수락/거절하고, 수락하면 대화를 시작한다', () => {
  assert.match(m3js, /\/invite\/list/);
  assert.match(m3js, /\/invite\/respond/);
  assert.match(m3js, /data-r="decline"/);
  assert.match(m3js, /data-r="accept"/);
  assert.match(m3js, /inviteByHandle/);
  assert.match(css, /\.m3-pbtn2/);
});

const gate = rd('src/pwa/install-gate.js');
test('설치 안내: 전체 화면 보라색 대신 M3 하단 시트(뒤에 메인 화면이 보임)이고 건너뛰기가 있다', () => {
  assert.doesNotMatch(gate, /#5C6BC0/);
  assert.match(gate, /background:rgba\(27,31,42,\.4\)/);
  assert.match(gate, /border-radius:28px 28px 0 0/);
  assert.match(gate, /align-items:flex-end/);
  assert.match(gate, /id="navi-gate-skip"/);
  assert.match(gate, /height:56px/);
  assert.match(rd('webapp.html'), /install-gate\.js\?v=20261208a/);
});

test('하단 패널: 손잡이로 끌어올리고 내리며, 접힘 상태를 기억한다', () => {
  assert.match(js, /id="m3-grab"/);
  assert.match(js, /navi_nav_collapsed/);
  assert.match(js, /setPointerCapture/);
  assert.match(css, /html\.m3\.m3-nav-collapsed\{--m3-nav-h:/);
  assert.match(css, /\.m3-grab span\{[^}]*width:32px;height:4px/);
});
test('상단 앱 바: 글자 대신 나비 공식 로고', () => {
  assert.match(js, /navi-logo-mark\.png/);
  assert.ok(!js.includes('class="m3-name"'));
});
test('상단 막대는 숨겨 두고 손잡이로 끌어내린다(대화 스크롤·안드로이드 알림창·옛 매뉴얼 쓸기와 겹치지 않는다)', () => {
  assert.match(js, /id="m3-bz"/);                                   // 손잡이 칸
  assert.match(css, /\.m3-bz\{[^}]*touch-action:none/);             // 손잡이 칸만 끌기를 받는다
  assert.match(css, /#m3-appbar\{[^}]*margin-top:calc\(/);          // 막대가 손가락을 따라 내려온다
  assert.match(css, /overscroll-behavior-y:contain/);               // 맨 위 끌기가 새로고침으로 번지지 않는다
  assert.match(css, /\.edge-handle-top\{pointer-events:none\}/);
  assert.match(html, /if \(!document\.documentElement\.classList\.contains\('m3'\)\) setupEdgeSwipe\('top'/);
});
test('대화 화면에서는 하단 막대 대신 입력창 안 단추가 메뉴를 연다', () => {
  assert.match(js, /id = 'm3-inmenu'/);
  assert.match(js, /classList\.toggle\('m3-bare', cur === 'chat'\)/);
  assert.match(css, /m3-bare #m3-nav\{display:none\}/);
});
test('로고는 카메라 앵글 안에 있고 누르면 숫자 코드 인식이 열린다(인사말 반복 없음)', () => {
  assert.match(js, /call\('openHondiScanner'\)/);
  assert.ok(!/addEventListener\('click', function \(\) \{ call\('_returnToNavi'\)/.test(js));
  assert.match(css, /\.m3-vf::before/);
});
test('숫자 코드 인식 결과는 자동 이동하지 않고 시트의 단추로 연다', () => {
  assert.match(html, /hsGoProfile\(\)/);
  assert.ok(!/setTimeout\(\(\) => \{ if \(_profileUrl\) window\.location\.href = _profileUrl; \}, 1200\)/.test(html));
});
test('옛 로고 동작(기본 비서로 돌아가기)은 왼쪽 메뉴 "나비" 항목으로 옮겼다', () => {
  assert.match(menu, /id="mi-navi"[^>]*parent\._returnToNavi/);
});
test('설치·알림 팝업은 크롬 설치 창 하나로 통일: 첫 터치에 설치 창, 승인 뒤 진행 표시·알림·앱 전환·탭 닫기', () => {
  assert.match(gate, /var NATIVE = !isIOS && !inApp/);
  assert.match(gate, /window\.naviInstall\(\)/);                       // 설치 창은 사용자 터치 안에서 연다
  assert.match(gate, /addEventListener\('pointerup', go, true\)/);
  assert.match(gate, /Notification\.requestPermission/);              // 알림은 같은 흐름 안에서
  assert.match(gate, /intent:\/\/naviweb\.kr\/webapp\.html/);         // 설치된 앱으로 전환 시도
  assert.match(gate, /window\.close\(\)/);                            // 탭 닫기
  assert.match(gate, /function fallback\(\)/);                        // 설치 창을 못 주는 폰은 예전 시트
  const ng = rd('src/gopang/ui/notify-gate.js');
  assert.match(ng, /_askOnFirstTap\(\)/);
  assert.doesNotMatch(ng, /_render\('default'\)/);                    // '알림을 받겠습니까?' 카드는 더 띄우지 않는다
  assert.match(rd('src/pwa/gopang-pwa.js'), /window\.naviInstall = installPWA/);
});
test('글자 가독성: 앰버 위 글자는 어둡게, 흰 바탕 위 앰버 글자는 진하게, 옛 어두운 글자는 어두운 테마에서 밝게', () => {
  const th = rd('assets/navi-theme.js'), mp = rd('assets/material-popup.css'), auth = rd('src/gopang/core/auth.js');
  assert.match(th, /--m3-primary-ink/);
  assert.match(mp, /\.mp-btn-primary\{[^}]*color:var\(--m3-on-primary,#fff\)/);
  assert.match(auth, /md-tab\[aria-selected="true"\]\{color:var\(--m3-primary-ink/);
  assert.doesNotMatch(auth, /color:#9ca3af/);
  assert.match(css, /style\*="color:#333"/);
  assert.match(css, /account-delete-drawer \.sheet-title\{color:#FF8A80/);
  assert.match(th, /onSurface: '#F8FAFB'/);
});
test('글자 가독성: 프로필·사용량·등록 페이지와 알림 카드의 옅은 회색 글자 제거', () => {
  for (const f of ['profile.html', 'usage.html', 'register-profile.html'])
    assert.doesNotMatch(rd(f), /[;{"]color:\s*#(9ca3af|c7c7cc)/i, f);
  assert.match(rd('register-profile.html'), /\.topbar\{background:#3B68D6/);
  assert.match(rd('src/gopang/ui/notify-inbox.js'), /opacity:\.85/);
});
