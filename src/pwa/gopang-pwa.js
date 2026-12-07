// gopang-pwa.js — PWA 설치·업데이트·배너
// ══════════════════════════════════════════════════════════
// PWA — Service Worker 등록 + 설치 프롬프트
// ══════════════════════════════════════════════════════════

let _deferredInstallPrompt = null;   // beforeinstallprompt 이벤트 보관
const _INSTALL_DISMISSED_KEY = 'gopang_install_dismissed';
const _INSTALL_DONE_KEY      = 'gopang_installed';

// ── 홈 화면 아이콘 삭제 감지(최선 노력) ───────────────────────
// 아이콘을 지우는 순간을 웹앱이 감지할 방법은 없다(그 시점엔 코드가
// 실행되지 않으므로) — 대신 "다음에 이 사이트를 열었을 때" 확인한다.
// gopang_installed 플래그가 있는데 지금 standalone 모드가 아니라면,
// 브라우저 탭으로 열렸다는 뜻이라 홈 화면 아이콘이 삭제됐을 가능성이
// 매우 높다. 이 경우 플래그를 즉시 지워, 재설치 시도 시 설치 배너가
// "이미 설치됨"으로 오판해 막지 않게 한다.
// (2026-07-23 — 삭제 직후 재설치가 며칠씩 안 되던 문제의 재발 방지)
if (localStorage.getItem(_INSTALL_DONE_KEY) && !_isInStandaloneMode()) {
  console.log('[PWA] standalone 아님 + 설치 플래그 존재 → 홈 화면 삭제로 추정, 플래그 초기화');
  localStorage.removeItem(_INSTALL_DONE_KEY);
}

// ── Service Worker 등록 + 자동 갱신 ──────────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      console.log('[PWA] SW 등록 완료:', reg.scope);

      // ★ 업데이트 정책(2026-10-14, 주피터 지시) — 「새 버전이 있습니다」 배너를 완전히 없앴다 ★
      // 안내 배너·「지금 적용」·카운트다운·자동 새로고침은 모두 없다. 새 버전은 조용히 내려받아 대기시키고,
      // 앱을 완전히 닫았다가 다시 열 때(또는 설정의 「최신 버전으로 갱신」을 눌렀을 때) 적용된다.
      // (PLAY_SOUND는 gopang-app.js에서 처리한다.)
      navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data?.type === 'CHECK_FOR_UPDATE') reg.update().catch(() => {});
      });
      // 2026-11-12 — 대기 중인 새 서비스워커를 앱이 열릴 때 바로 활성화한다. (페이지는 새로고침하지 않는다 — 다음 접속부터 새 화면.)
      // 지금까지는 앱을 '완전히 닫았다' 열어야 적용돼, 탭이 열려 있는 폰에서는 옛 화면이 계속 떴다.
      // 로그인 오버레이(#ksa-overlay)가 떠 있을 때는 건드리지 않는다.
      const _activateWaiting = (w) => {
        if (!w || document.getElementById('ksa-overlay')) return;
        try { w.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { /* 무시 */ }
      };
      // 2026-11-16 — 새 서비스워커가 넘겨받으면(=새 버전 배포) 열려 있는 화면도 자동으로 새로고침한다(주피터 지시: 항상 최신 버전).
      // 입력 중이거나 AI가 답하는 중이면 끝날 때까지 미루고, 60초 안에 두 번 이상은 새로고침하지 않는다(무한 새로고침 방지).
      const _hadController = !!navigator.serviceWorker.controller;
      let _reloadTimer = null;
      // 2026-11-16 — 대화 상대와 통화·대화 중이거나 연결하는 중에는 새로고침하지 않는다(새로고침하면 연결이 끊기고 새 탭이 메인 창으로 바뀐다).
      const _inCall = () => { try { if (window.__naviIsCallTab) return true; if (Date.now() - (window.__naviLastCallAt || 0) < 180000) return true; /* 2026-11-19: 통화 시작·수락 뒤 3분은 무조건 미룬다(주피터 진단: 수락 8초 뒤 자동 새로고침으로 연결이 끊김) */ const b = document.getElementById('peer-bar'); return !!window.__naviCallBusy || !!(b && b.style.display && b.style.display !== 'none'); } catch (e) { return false; } };
      const _busy = () => _inCall() || !!document.getElementById('ksa-overlay') || !!document.querySelector('.streaming')
        || [...document.querySelectorAll('textarea,input[type=text]')].some((el) => el.offsetParent && el.value && el.value.trim());
      const _tryReload = () => {
        let last = 0; try { last = Number(sessionStorage.getItem('hondi_auto_reload_at')) || 0; } catch (e) {}
        if (Date.now() - last < 60000) return;
        if (_busy()) { clearTimeout(_reloadTimer); _reloadTimer = setTimeout(_tryReload, 8000); return; }
        try { sessionStorage.setItem('hondi_auto_reload_at', String(Date.now())); } catch (e) {}
        location.reload();
      };
      if (_hadController) navigator.serviceWorker.addEventListener('controllerchange', _tryReload);
      _activateWaiting(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) _activateWaiting(nw); });
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
      setInterval(() => { reg.update().catch(() => {}); }, 30 * 60 * 1000);

    } catch (err) {
      console.warn('[PWA] SW 등록 실패:', err);
    }
  });
}


// ── 버전 확인 헬퍼 ───────────────────────────────────────────
// /version.json은 .github/workflows/bump-app-version.yml이 main에
// 머지될 때마다 sw.js의 CACHE_NAME과 동일한 값으로 갱신해 커밋한다.
// no-store로 요청해 브라우저/CDN 캐시를 우회한다(그렇지 않으면 "새
// 버전 있는지" 확인 자체가 캐시된 옛 버전 정보를 다시 읽는 모순에 빠짐).
const _VERSION_VERIFY_KEY = 'hondi_update_verify_pending';

async function _fetchCurrentVersion() {
  try {
    const res = await fetch('/version.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.version || null;
  } catch (e) {
    return null;
  }
}

// ── 갱신 결과 토스트 (성공/무변경/실패를 있는 그대로 표시) ─────
function _showVersionToast(message, tone = 'ok') {
  const existing = document.getElementById('version-verify-toast');
  if (existing) existing.remove();

  const colors = {
    ok:   { bg: '#0057A8', fg: '#fff' },
    info: { bg: '#1C1C1E', fg: '#F2F2F7' },
    warn: { bg: '#8A5A00', fg: '#fff' },
  };
  const c = colors[tone] || colors.info;

  const toast = document.createElement('div');
  toast.id = 'version-verify-toast';
  toast.style.cssText = `
    position: fixed; bottom: 90px; left: 50%; transform: translateX(-50%);
    background: ${c.bg}; color: ${c.fg};
    border-radius: 14px; padding: 12px 18px;
    font-size: 13px; font-weight: 500; text-align: center;
    box-shadow: 0 8px 32px rgba(0,0,0,.5);
    z-index: 9999; max-width: 86vw;
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
  `;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// 새로고침 이전에 시작한 "최신 버전으로 갱신"의 결과를, 새로고침 이후
// 실제 배포된 version.json과 비교해 검증한다 — reload 한 번으로 JS
// 상태가 사라지므로 sessionStorage로 beforeVersion을 넘겨받는다.
async function _verifyPendingUpdate() {
  const raw = sessionStorage.getItem(_VERSION_VERIFY_KEY);
  if (!raw) return;
  sessionStorage.removeItem(_VERSION_VERIFY_KEY);

  let before;
  try { before = JSON.parse(raw); } catch { return; }

  const after = await _fetchCurrentVersion();

  if (!after || !before.beforeVersion) {
    _showVersionToast('⚠️ 버전 확인에 실패했습니다 — 네트워크 상태를 확인해주세요', 'warn');
  } else if (after !== before.beforeVersion) {
    _showVersionToast(`✅ 최신 버전으로 갱신되었습니다 (${after})`, 'ok');
  } else {
    _showVersionToast('ℹ️ 이미 최신 버전입니다 (새 배포 없음)', 'info');
  }
}
window.addEventListener('DOMContentLoaded', _verifyPendingUpdate);

// ── 설정 패널의 "최신 버전으로 갱신" 버튼 — 수동 강제 갱신 ──────
// 자동 감지(_autoApplyUpdate)와 달리 사용자가 언제든 직접 누를 수 있다.
// 1) 갱신 전 /version.json을 읽어 beforeVersion을 sessionStorage에 보관
//    (새로고침 후에도 살아남아야 실제 갱신 여부를 비교할 수 있다)
// 2) 모든 Cache Storage 항목 삭제 (sw.js가 들고 있던 캐시 전부 무효화)
// 3) SW 갱신 체크 → 새 버전 있으면 즉시 skipWaiting 지시
// 4) 새로고침 뒤 _verifyPendingUpdate()가 /version.json을 다시 읽어
//    beforeVersion과 실제로 달라졌는지 비교하고, 그 결과를 있는 그대로
//    토스트로 보여준다 — "눌렀으니 성공"이 아니라 "실제로 바뀌었는지"를
//    검증한다. (2026-09-14 수정 — 예전엔 새 버전 유무와 무관하게 항상
//    "✅ 갱신 완료"만 보여줘서, 실제로 갱신됐는지 사용자가 알 수 없다는
//    신고가 있었음)
async function forceUpdateApp(btn) {
  const label = document.getElementById('btn-force-update-label');
  if (btn) btn.style.pointerEvents = 'none';
  if (label) label.textContent = '확인 중…';
  window._manualUpdateInProgress = true; // controllerchange 자동 새로고침 억제

  const beforeVersion = await _fetchCurrentVersion();

  let hadWaitingSW = false;
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
      console.log('[PWA] 강제 갱신 — 캐시 전체 삭제 완료:', keys);
    }

    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
        if (reg.waiting) {
          hadWaitingSW = true;
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    }
  } catch (err) {
    console.warn('[PWA] 강제 갱신 실패 — 일반 새로고침으로 대체:', err);
  }

  sessionStorage.setItem(_VERSION_VERIFY_KEY, JSON.stringify({
    beforeVersion, ts: Date.now(),
  }));

  if (label) label.textContent = hadWaitingSW ? '적용 중…' : '확인됨 — 새로고침 중…';
  setTimeout(() => window.location.reload(), hadWaitingSW ? 1100 : 500);
}
window.forceUpdateApp = forceUpdateApp;

// ── Android/Chrome — beforeinstallprompt 이벤트 ─────────
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  _deferredInstallPrompt = e;
  try { window.dispatchEvent(new CustomEvent('navi:install-ready')); } catch (err) {}   // 2026-12-08: 설치 안내(install-gate.js)가 크롬 설치 창을 직접 띄운다

  // 설치 버튼 상단에 표시
  const installBtn = document.getElementById('btn-install');
  if (installBtn) installBtn.style.display = 'flex';

  // 2026-11-14(주피터 지시) — Android 상단 자동 설치 배너(📲 나비 앱으로 설치)를 없앴다.
  // 설치 안내는 설정 > 앱 관리 > "앱으로 설치(PWA)"를 눌렀을 때 브라우저의 설치 창
  // 하나만 남긴다. (iOS는 이 이벤트가 없어 기존 안내 배너를 그대로 쓴다.)
});

// ── 앱이 이미 설치된 상태로 실행 시 ────────────────────────
window.addEventListener('appinstalled', () => {
  console.log('[PWA] 앱 설치 완료');
  localStorage.setItem(_INSTALL_DONE_KEY, Date.now());
  _hideInstallBanner();
  // 설치 버튼 숨김
  const btn = document.getElementById('btn-install');
  if (btn) btn.style.display = 'none';
});

// ── iOS Safari 감지 ──────────────────────────────────────
function _isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}
function _isInStandaloneMode() {
  return window.matchMedia('(display-mode: standalone)').matches ||
         window.navigator.standalone === true;
}

// ── 배너 표시 여부 판단 ───────────────────────────────────
function _shouldShowInstallBanner() {
  if (localStorage.getItem(_INSTALL_DONE_KEY))    return false;  // 이미 설치
  if (_isInStandaloneMode())                       return false;  // 이미 독립 실행 중
  const dismissed = localStorage.getItem(_INSTALL_DISMISSED_KEY);
  if (dismissed && Date.now() - dismissed < 7 * 24 * 60 * 60 * 1000) return false; // 7일 이내 거절
  return true;
}

// ── 배너 표시 ────────────────────────────────────────────
function _showInstallBanner(type) {
  _installBannerVisible = true;   // 배너 활성 → GPS 요청 대기
  if (type === 'ios') {
    document.getElementById('ios-install-banner')?.classList.add('show');
  } else {
    document.getElementById('install-banner')?.classList.add('show');
  }
}
function _hideInstallBanner() {
  _installBannerVisible = false;  // 배너 해소 → GPS 요청 허용
  document.getElementById('install-banner')?.classList.remove('show');
  document.getElementById('ios-install-banner')?.classList.remove('show');
  // manual-install-banner는 .show 클래스가 아니라 인라인 display:flex로 보여지므로
  // (beforeinstallprompt 미지원 브라우저 안내용) 따로 꺼줘야 한다 — 이게 빠져있어서
  // "확인"을 눌러도 배너가 화면에서 안 사라지는 버그가 있었다.
  const manual = document.getElementById('manual-install-banner');
  if (manual) manual.style.display = 'none';
}

// ── 설치 버튼 클릭 ────────────────────────────────────────
async function installPWA() {
  if (!_deferredInstallPrompt) return null;
  _hideInstallBanner();
  _deferredInstallPrompt.prompt();
  const { outcome } = await _deferredInstallPrompt.userChoice;
  console.log('[PWA] 설치 선택:', outcome);
  if (outcome === 'accepted') {
    localStorage.setItem(_INSTALL_DONE_KEY, Date.now());
  }
  _deferredInstallPrompt = null;
  window.dispatchEvent(new CustomEvent('gopang:pwa-install-done'));
  return outcome;
}

// 2026-11-14(주피터 지시) — 알림 문구를 잠깐 보여 주는 하단 토스트.
function _pwaToast(text, ms) {
  return new Promise(resolve => {
    const t = document.createElement('div');
    t.textContent = text;
    t.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:100000;'
      + 'max-width:calc(100vw - 32px);padding:12px 20px;border-radius:4px;background:#323232;color:#fff;'
      + 'font-size:15px;line-height:1.5;text-align:center;box-shadow:0 3px 5px -1px rgba(0,0,0,.2),0 6px 10px 0 rgba(0,0,0,.14),0 1px 18px 0 rgba(0,0,0,.12);';
    document.body.appendChild(t);
    setTimeout(() => { t.remove(); resolve(); }, ms);
  });
}

// 설치 + 권한 요청 통합
async function installPWAWithPermission() {
  // 1. PWA 설치
  if (_deferredInstallPrompt) {
    const outcome = await installPWA();
    if (outcome === 'accepted') {
      // 추가했다는 안내를 1초간 보여 준 뒤, 곧바로 첫 화면(메인 대화 화면)으로 전환한다.
      await _pwaToast('바탕화면에 나비웹 바로가기 아이콘을 추가하였습니다.', 1000);
      try { window.closeSettings && window.closeSettings(); } catch (e) {}
      try { window.scrollTo(0, 0); } catch (e) {}
    }
  } else if (!_isInStandaloneMode()) {
    // 브라우저가 설치 창을 지금 띄울 수 없는 경우(이미 추가했거나 지원하지 않음) — 수동 안내만.
    localStorage.setItem(_INSTALL_DISMISSED_KEY, Date.now());
    await _pwaToast('브라우저 메뉴 → 홈 화면에 추가를 눌러 주세요.', 3000);
  }
  // 2. 권한 요청
  await _requestPWAPermissions().catch(() => {});
}
window.installPWAWithPermission = installPWAWithPermission;
// 2026-12-08: 설치 안내가 쓰는 연결부 — 설치 창을 띄울 수 있는지, 띄우고 결과(accepted/dismissed)를 받기.
window.naviCanInstall = () => !!_deferredInstallPrompt;
window.naviInstall = installPWA;

// ── 나중에 버튼 ──────────────────────────────────────────
function dismissInstall() {
  _hideInstallBanner();
  localStorage.setItem(_INSTALL_DISMISSED_KEY, Date.now());
  window.dispatchEvent(new CustomEvent('gopang:pwa-install-done'));
}
function dismissIOSInstall() {
  _hideInstallBanner();
  localStorage.setItem(_INSTALL_DISMISSED_KEY, Date.now());
  window.dispatchEvent(new CustomEvent('gopang:pwa-install-done'));
}

// ── 사용자가 직접 설치 요청 (홈 화면 추가 버튼 등) ─────────
function requestInstall() {
  if (_isInStandaloneMode()) {
    appendBubble?.('ai', '✅ 나비는 이미 홈 화면에 설치되어 있습니다.');
    return;
  }
  if (_deferredInstallPrompt) {
    installPWA();
  } else if (_isIOS()) {
    _showInstallBanner('ios');
  } else {
    appendBubble?.('ai',
      '📱 설치 방법:\n' +
      '• Chrome: 주소창 우측 설치 아이콘(⊕) 탭\n' +
      '• Safari: 공유 버튼 → 홈 화면에 추가\n' +
      '• Samsung Internet: 메뉴 → 홈 화면에 추가');
  }
}

// ── iOS 첫 방문 시 안내 ──────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  if (_isIOS() && !_isInStandaloneMode() && _shouldShowInstallBanner()) {
    setTimeout(() => _showInstallBanner('ios'), 3000);
  }

  // 이미 설치된 상태(독립 실행)면 설치 버튼 숨김
  if (_isInStandaloneMode() || localStorage.getItem(_INSTALL_DONE_KEY)) {
    const btn = document.getElementById('btn-install');
    if (btn) btn.style.display = 'none';
  }
  // (2026-11-14) Android 수동 설치 안내 배너 자동 표시도 제거 — 위 주석 참고.

  // URL 파라미터 ?ai=1 — AI 비서 자동 활성화 (manifest shortcuts)
  if (new URLSearchParams(location.search).get('ai') === '1') {
    setTimeout(() => activateAI?.(false), 1000);
  }
});

// ── 상단 설치 버튼 (선택적 노출) ────────────────────────────
// AI 비서가 "홈에 설치해줘" 지시 받을 때도 호출됨
window._requestInstall = requestInstall;
// ══════════════════════════════════════════════════════════
// 나비 사용자 신원 시스템 v2.0
// IPv6 형식 정체성 + 4단어 시드 + MediaPipe 얼굴 인식
// 다단계 인증 L0(기기) ~ L3(기기+얼굴+지문+4단어)
// private key 저장 없음 — 생체+시드로 매번 재생성
// ══════════════════════════════════════════════════════════

// ── MediaPipe 지연 로드 ──────────────────────────────────
let _mpFaceLandmarker = null;
let _mpLoading        = false;

// ── PWA 설치 후 권한 자동 요청 ─────────────────────────────
// ?pwa=1 파라미터로 진입하거나 standalone 모드일 때 즉시 요청
async function _requestPWAPermissions() {
  const results = {};
  // 카메라
  try {
    const cam = await navigator.permissions.query({ name: 'camera' });
    if (cam.state === 'prompt') {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach(t => t.stop());
      results.camera = 'granted';
    } else { results.camera = cam.state; }
  } catch(e) { results.camera = 'denied'; }

  // 마이크
  try {
    const mic = await navigator.permissions.query({ name: 'microphone' });
    if (mic.state === 'prompt') {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach(t => t.stop());
      results.microphone = 'granted';
    } else { results.microphone = mic.state; }
  } catch(e) { results.microphone = 'denied'; }

  // 위치
  try {
    const geo = await navigator.permissions.query({ name: 'geolocation' });
    if (geo.state === 'prompt') {
      await new Promise((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, { timeout: 5000 })
      );
      results.geolocation = 'granted';
    } else { results.geolocation = geo.state; }
  } catch(e) { results.geolocation = 'denied/timeout'; }

  console.info('[PWA] 권한 요청 결과:', results);
  localStorage.setItem('hondi_perm_requested', '1');
  return results;
}

// 진입 시 자동 실행
window.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(location.search);
  const isPWA  = _isInStandaloneMode() || params.get('pwa') === '1';
  const alreadyAsked = localStorage.getItem('hondi_perm_requested');

  if (isPWA && !alreadyAsked) {
    // 약간의 지연 후 요청 (UI 완전 로드 후)
    setTimeout(_requestPWAPermissions, 1500);
  }

  // ?scan=1 — 스캐너 바로 열기
  if (params.get('scan') === '1') {
    setTimeout(() => window.openHondiScanner?.(), 2000);
  }

  // ── ?shared=<id> — Web Share Target으로 받은 문서(2026-07-09 신설) ──
  // 정부24 등에서 "공유하기"로 보낸 문서를 감지해, call-ai.js의
  // _buildShareInboxContext()가 다음 AI 턴에 자연스럽게 물어보도록
  // sessionStorage에 "확인 대기" 플래그만 남긴다 — 여기서 직접 자동
  // 확정하지 않는다(_buildFirstContactContext와 동일한 1회성 주입
  // 패턴, PDV 문서용도 확인 원칙 그대로).
  const sharedId = params.get('shared');
  if (sharedId) {
    (async () => {
      try {
        const { getSharedDocument } = await import('/src/gopang/pdv/share-inbox.js');
        const { guessDocumentMatch, BANKRUPTCY_REQUIRED_DOCS, BANKRUPTCY_EVIDENCE_DOCS } = await import('/src/gopang/pdv/procedure-docs.js');
        const doc = await getSharedDocument(sharedId);
        if (!doc) return; // 이미 처리됐거나 만료됨 — 조용히 무시
        const guesses = guessDocumentMatch(doc, [...BANKRUPTCY_REQUIRED_DOCS, ...BANKRUPTCY_EVIDENCE_DOCS]);
        sessionStorage.setItem('hondi_share_pending', JSON.stringify({
          id: sharedId,
          filename: doc.filename,
          title: doc.title,
          guesses,
          procedureId: 'court-filing',
        }));
        console.info('[Share] 공유 문서 대기 등록:', doc.filename, '추정:', guesses);
      } catch (e) {
        console.warn('[Share] 공유 문서 처리 실패:', e.message);
      }
    })();
  }
});

// ── PWA 설치 여부 파악 → 서비스 워커에 알림 (2026-11-18, 주피터 지시) ─────────────────
// 설치된 PWA 창에서 열리면(standalone) 설치된 것으로 기록한다 — 브라우저와 PWA 는 같은 저장소를 쓰므로 크롬 탭에서도 이 기록이 보인다.
// 서비스 워커는 이 정보로 알림을 눌렀을 때 크롬 탭이 아니라 PWA 를 연다.
(function () {
  const post = (m) => { try { navigator.serviceWorker && navigator.serviceWorker.ready.then(r => { const w = r.active || navigator.serviceWorker.controller; if (w) w.postMessage(m); }); } catch (e) {} };
  const standalone = () => _isInStandaloneMode();
  // 위쪽의 "브라우저 탭이면 설치 플래그 초기화" 로직과 겹치지 않게 별도 키에 '마지막으로 PWA 창에서 열린 시각'을 남긴다.
  const KEY = 'navi_pwa_last_standalone';
  const last = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch (e) { return 0; } };
  const installed = () => standalone() || last() > 0;
  const report = () => {
    if (standalone()) { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} }
    post({ type: 'PWA_STATE', installed: installed(), standalone: standalone(), lastStandalone: last() });
  };
  report();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') report(); });
  window.addEventListener('appinstalled', () => { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) {} report(); });
  try { console.info('[PWA] 설치 여부:', installed() ? '설치됨' : '미설치', '| 지금 창:', standalone() ? 'PWA 창' : '브라우저 탭'); } catch (e) {}
})();
