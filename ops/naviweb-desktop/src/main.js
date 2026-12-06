/* 나비웹 데스크톱(Electron) — naviweb.kr/desktop 을 PC 프로그램으로 연다. (2026-12-06)
 *
 * 원칙
 *  · 화면은 naviweb.kr 그대로다(저장소가 갱신되면 다음 불러오기에 반영). 프로그램은 웹 브라우저로는 못 하던 것만 더한다:
 *    트레이 상주(창을 닫아도 폰 지시를 받는다), 로그인 시 자동 실행, 전역 단축키, 네이티브 알림, naviweb:// 링크, 자동 갱신.
 *  · 사이트(naviweb.kr)는 10분마다 바뀌었는지 보고, 쓰는 중이 아닐 때 새로 불러온다. 프로그램 자체는 4시간마다 확인해 내려받고 다음 실행·종료 때 적용한다.
 *  · 기밀 정보(PDV)·사이트 인증 대행은 이 프로그램의 다음 단계다(설계: 사용법 고급 24장). 이 버전은 그 바탕(앱 판별·내 PC 구분)만 둔다.
 */
'use strict';
const path = require('path');
const { app, BrowserWindow, Tray, Menu, shell, session, ipcMain, globalShortcut, net, nativeImage, powerMonitor, Notification, dialog } = require('electron');
const C = require('./config.js');

/* 창 제목: '나비웹 0.1.4 · 최신 버전' — 현재 버전과 최신 여부를 늘 보여 준다 */
let verState = '확인 중';
let pendingVer = '';
let updNote = '';   // 직접 업데이트 중 '0.5.1 받는 중 37%' 처럼 트레이 버전 줄에 덧붙인다
const fmtMB = (n) => (n >= 10485760 ? Math.round(n / 1048576) : Math.round(n / 104857.6) / 10) + 'MB';
function refreshTitle() { const t = '나비웹 ' + app.getVersion() + ' · ' + verState; try { if (win && !win.isDestroyed()) win.setTitle(t); if (tray) tray.setToolTip(t); } catch (e) { /* 표시만 빠진다 */ } }
let win = null, tray = null, quitting = false, updater = null, updateReady = false, lastStamp = '', lastInput = Date.now();
const store = { // 아주 작은 설정 저장소(JSON) — 외부 패키지 없이
  file: () => path.join(app.getPath('userData'), 'settings.json'),
  read() { try { return JSON.parse(require('fs').readFileSync(this.file(), 'utf8')); } catch (e) { return {}; } },
  write(o) { try { require('fs').writeFileSync(this.file(), JSON.stringify(o)); } catch (e) { /* 저장 못 해도 계속 */ } },
  get(k, d) { const v = this.read()[k]; return v === undefined ? d : v; },
  set(k, v) { const o = this.read(); o[k] = v; this.write(o); },
  delete(k) { const o = this.read(); delete o[k]; this.write(o); },
};

/* 화면이 겹쳐 보이거나 이미지가 깨질 때(그래픽 가속 문제) 트레이 메뉴에서 가속을 끌 수 있다. 앱이 켜지기 전에 적용해야 한다. */
// 일부 PC(보안 프로그램·프록시)에서 GitHub 와의 HTTP/2 연결이 net::ERR_HTTP2_PROTOCOL_ERROR 로 끊긴다 — HTTP/1.1 로 연결한다.
app.commandLine.appendSwitch('disable-http2');
const gpuOff = store.get('gpuOff', false);
if (gpuOff) { try { app.disableHardwareAcceleration(); } catch (e) { /* 이미 시작됨 */ } }
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.on('second-instance', (e, argv) => { showWindow(); const l = C.linkFromArgv(argv); if (l) openLink(l); });
app.on('open-url', (e, url) => { e.preventDefault(); openLink(url); });   // macOS
try { app.setAsDefaultProtocolClient(C.PROTOCOL); } catch (e) { /* 등록 못 해도 계속 */ }

function openLink(l) { const u = C.deepLinkToUrl(l); if (u && win) { showWindow(); win.loadURL(u); } }
function showWindow() { if (!win) createWindow(); if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
function toggleWindow() { if (win && win.isVisible() && win.isFocused()) win.hide(); else showWindow(); }

function createWindow() {
  const b = store.get('bounds', { width: 1280, height: 860 });
  win = new BrowserWindow({ ...b, minWidth: 900, minHeight: 600, show: !process.argv.includes('--hidden'), backgroundColor: '#ffffff', title: '나비웹',
    icon: path.join(__dirname, '..', 'build', 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, nodeIntegration: false, partition: 'persist:naviweb', spellcheck: false } });   // sandbox 를 끄는 까닭은 preload.js 머리말 참고(페이지에는 Node 가 열리지 않는다: contextIsolation·nodeIntegration 꺼짐)
  /* 사용자 에이전트는 창이 아니라 세션에 건다 — 새 창("새 창" 단추)·내부 액자도 같은 세션이라 나비웹 데스크톱으로 알아본다.
     (창에만 걸면 새 창이 일반 브라우저로 보여 Chrome 도우미 설치 안내·앱 설치 배너가 다시 떴다.) 한글 앱 이름 토큰은 헤더에 넣지 않는다. */
  const _ses = session.fromPartition('persist:naviweb');
  const _ua = _ses.getUserAgent().replace(/\sElectron\/\S+/, '').replace(/\s(naviweb-desktop|나비웹)\/\S+/, '') + ' ' + C.UA_TOKEN + '/' + app.getVersion();
  _ses.setUserAgent(_ua); win.webContents.setUserAgent(_ua);
  win.loadURL(C.START_URL);
  win.webContents.on('page-title-updated', (e) => { e.preventDefault(); refreshTitle(); });   // 사이트 제목이 창 제목을 덮어쓰지 않게
  refreshTitle();
  win.webContents.on('will-navigate', (e, u) => { if (!C.isSiteUrl(u)) { e.preventDefault(); if (C.isExternalOk(u)) shell.openExternal(u); } });
  win.webContents.on('did-create-window', (child) => { try { child.webContents.setUserAgent(_ua); } catch (e) { /* 표식만 빠진다 */ } });   // 새 창의 사용자 에이전트에도 나비웹 데스크톱 표식을 건다
  win.webContents.setWindowOpenHandler(({ url }) => { if (C.isSiteUrl(url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#ffffff', icon: path.join(__dirname, '..', 'build', 'icon.png'),
      /* 새 창도 본창과 같은 세션(로그인)·같은 preload(내장 도우미 표식)로 연다 — 빠지면 새 창은 일반 브라우저로 보여 도우미 설치 안내가 뜨고 로그인이 풀린다(2026-12-07) */
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, nodeIntegration: false, partition: 'persist:naviweb', spellcheck: false } } }; if (C.isExternalOk(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('before-input-event', () => { lastInput = Date.now(); });
  win.on('close', (e) => {   // 창을 닫아도 트레이에 남아 폰 지시를 계속 받는다. 처음 한 번만 알려 준다.
    if (!quitting) {
      e.preventDefault(); win.hide();
      if (!store.get('trayNoticed', false)) { store.set('trayNoticed', true); notify('나비웹이 계속 실행 중입니다', '폰과 연동하려면 켜 둡니다. 완전히 끝내려면 트레이 아이콘의 "종료"를 누르세요.'); }
    }
  });
  win.on('close', () => { if (win && !win.isMinimized() && !win.isMaximized()) store.set('bounds', win.getBounds()); });
  win.on('closed', () => { win = null; });
}
function notify(title, body) { try { if (Notification.isSupported()) new Notification({ title, body, icon: path.join(__dirname, '..', 'build', 'icon.png') }).show(); } catch (e) { /* 알림 실패는 무시 */ } }

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'build', 'tray.png')));
  refreshTitle();
  tray.on('click', toggleWindow);
  refreshTray();
}
function refreshTray() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '나비웹 열기', click: showWindow },
    { label: '새로 고침', click: () => { showWindow(); win.webContents.reloadIgnoringCache(); } },
    { type: 'separator' },
    { label: '로그인 시 자동 실행', type: 'checkbox', checked: store.get('autostart', true), click: (m) => { store.set('autostart', m.checked); applyAutostart(); } },
    { label: '그래픽 가속 끄기(화면이 겹쳐 보일 때)', type: 'checkbox', checked: !!store.get('gpuOff', false), click: (m) => { store.set('gpuOff', m.checked); dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: 'info', title: '나비웹', message: '다시 시작하면 적용됩니다. 지금 다시 시작할까요?', buttons: ['지금 다시 시작', '나중에'], defaultId: 0, cancelId: 1 }).then((r) => { if (r.response === 0) { quitting = true; app.relaunch(); app.quit(); } }).catch(() => {}); } },
    { label: '사이트 로그인 정보…', click: () => require('./login-assist.js').openVaultWindow(win) },
    { label: '이 PC는 내 PC입니다', type: 'checkbox', checked: store.get('ownPc', true), click: (m) => { store.set('ownPc', m.checked); if (win) win.webContents.reload(); } },
    { type: 'separator' },
    updateReady ? { label: '업데이트 적용하고 다시 시작', click: () => { store.set('pendingUpdate', { target: pendingVer, from: app.getVersion(), at: Date.now() }); quitting = true; updater.quitAndInstall(); } } : { label: '업데이트 확인', click: () => checkUpdate(true) },
    { label: '지금 바로 업데이트(새 버전 받아 설치)', click: () => directUpdate() },
    { label: '버전 ' + app.getVersion() + (updNote ? ' → ' + updNote : ''), enabled: false },
    { type: 'separator' },
    { label: '종료', click: () => { quitting = true; app.quit(); } },
  ]));
}
function applyAutostart() { try { app.setLoginItemSettings({ openAtLogin: !!store.get('autostart', true), args: ['--hidden'] }); } catch (e) { /* 지원하지 않는 환경 */ } }

// ── 프로그램 자체 업데이트(electron-updater, 설치본에서만) ─────────────────
function setupUpdater() {
  if (!app.isPackaged) { verState = '개발 실행'; refreshTitle(); return; }
  try {
    updater = require('electron-updater').autoUpdater;
    updater.autoDownload = true; updater.autoInstallOnAppQuit = true;
    updater.on('checking-for-update', () => { verState = '확인 중'; refreshTitle(); });
    updater.on('update-available', (i) => { verState = '새 버전 ' + i.version + ' 받는 중'; refreshTitle(); if (manualCheck) { const sz = i.files && i.files[0] && i.files[0].size; say('새 버전 ' + i.version + '을(를) 내려받는 중입니다. 끝나면 알려 드립니다' + (sz ? '(최대 약 ' + Math.round(sz / 1048576) + 'MB, 바뀐 부분만 받으면 더 적습니다)' : '') + '.'); } });
    updater.on('update-not-available', () => { verState = '최신 버전'; refreshTitle(); if (manualCheck) { manualCheck = false; say('최신 버전입니다. (버전 ' + app.getVersion() + ')'); } });
    updater.on('update-downloaded', (i) => {
      updateReady = true; pendingVer = i.version; verState = '새 버전 ' + i.version + ' 준비됨(트레이에서 다시 시작)'; refreshTitle(); refreshTray();
      setTimeout(autoApplyUpdate, 5000);
      if (manualCheck) { manualCheck = false; askRestart(i.version); } else notify('나비웹 업데이트가 준비되었습니다', '트레이 아이콘에서 "업데이트 적용하고 다시 시작"을 누르거나, 다음에 실행할 때 적용됩니다.');
    });
    updater.on('error', (e) => { logUpdate(e); if (useFallbackFeed(e)) return; verState = '확인 실패'; refreshTitle(); if (manualCheck) { manualCheck = false; say('업데이트를 확인하지 못했습니다.\n' + String((e && e.message) || e).slice(0, 300), true); } });
    checkUpdate(false); setInterval(() => checkUpdate(false), C.UPDATE_EVERY_MS);
  } catch (e) { logUpdate(e); }
}
let manualCheck = false;
/* 내려받은 업데이트(내장 도우미 포함)는 쓰는 중이 아닐 때 저절로 적용한다(2026-12-07, 주피터 지시: 도우미는 항상 최신 버전으로 자동 갱신).
   쓰는 중 = 창이 보이고 최근 AUTO_APPLY_IDLE_MS 안에 입력이 있었거나, 내장 도우미가 작업용 창을 열어 둔 때. 그때는 1분 뒤 다시 본다. */
const AUTO_APPLY_IDLE_MS = 10 * 60 * 1000;
function helperBusy() { try { const t = require('./helper-host.js')._tabs; return !!(t && t.size > 0); } catch (e) { return false; } }
function autoApplyUpdate() {
  if (!updateReady || !updater || quitting) return;
  const visible = !!(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized());
  const idle = Date.now() - lastInput >= AUTO_APPLY_IDLE_MS;
  if ((visible && !idle) || helperBusy()) { setTimeout(autoApplyUpdate, 60 * 1000); return; }
  try { store.set('pendingUpdate', { target: pendingVer, from: app.getVersion(), at: Date.now() }); quitting = true; updater.quitAndInstall(true, true); } catch (e) { quitting = false; logUpdate(e); setTimeout(autoApplyUpdate, 5 * 60 * 1000); }
}
// 수동 확인은 알림이 막혀 있어도(집중 지원 등) 결과가 보이도록 대화 상자로 알린다.
function say(msg, isErr) { try { dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: isErr ? 'warning' : 'info', title: '나비웹', message: msg, buttons: ['확인'] }); } catch (e) { notify('나비웹', msg); } }
function askRestart(v) {
  dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: 'question', title: '나비웹 업데이트', message: '새 버전 ' + v + '을(를) 받았습니다. 지금 다시 시작해 적용할까요?', buttons: ['지금 다시 시작', '나중에'], defaultId: 0, cancelId: 1 })
    .then((r) => { if (r.response === 0) { store.set('pendingUpdate', { target: v, from: app.getVersion(), at: Date.now() }); quitting = true; updater.quitAndInstall(); } }).catch(() => {});
}
/* 간단 업데이트: electron-updater 와 따로, 릴리스의 latest.yml 로 새 버전을 확인해 설치 파일을 받아(무결성 sha512 확인) 실행한다.
   사용자는 메뉴 한 번과 "지금 설치" 한 번이면 된다(브라우저로 내려받아 직접 실행할 필요 없음). */
/* 업데이트 주소는 R2 가 먼저, 안 되면 GitHub 릴리스(C.UPDATE_BASES 순서). */
let feedFallback = false;   // electron-updater: R2 에서 실패하면 이번 실행 동안 GitHub 릴리스로 바꿔 한 번 더 확인한다
function useFallbackFeed(e) {
  if (feedFallback || !updater) return false;
  feedFallback = true;
  try { updater.setFeedURL({ provider: 'generic', url: C.UPDATE_BASE_GITHUB }); } catch (x) { logUpdate(x); return false; }
  logUpdate('R2 업데이트 주소 실패 — GitHub 릴리스로 바꿔 다시 확인합니다');
  if (e && typeof e === 'object') e.naviFellBack = true;
  setTimeout(() => updater.checkForUpdates().catch((x) => logUpdate(x)), 0);
  return true;
}
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
let directBusy = false;
async function fetchRetry(url, opt, tries = 3) {
  // 429(요청 제한)도 5xx 처럼 기다렸다가 다시 시도한다. 서버가 Retry-After(초)를 주면 그만큼(최대 20초) 기다린다. 끝내 429 면 그 응답을 돌려줘 호출한 쪽이 안내한다(2026-12-07).
  let last, lastRes = null; for (let i = 0; i < tries; i++) { let wait = 1500 * (i + 1); try { const r = await net.fetch(url, opt); if (r.ok || (r.status < 500 && r.status !== 429)) return r; if (r.status === 429) { lastRes = r; const ra = Number(r.headers.get('retry-after')); if (ra > 0) wait = Math.min(20000, ra * 1000); } last = new Error('응답 ' + r.status); } catch (e) { last = e; logUpdate(e); } if (i < tries - 1) await new Promise((ok) => setTimeout(ok, wait)); }
  if (lastRes) return lastRes;
  throw last;
}
async function directUpdate() {
  if (directBusy) { say('이미 받는 중입니다. 잠시 기다려 주세요.'); return; }
  directBusy = true;
  try {
    const fs = require('fs'), crypto = require('crypto');
    // R2 → GitHub 순서로 latest.yml 을 읽는다. 읽은 곳에서 설치 파일을 받고, 받지 못하면 다음 주소에서 받는다.
    let yml = '', ver, file, sha, base = -1, why = '';
    for (let i = 0; i < C.UPDATE_BASES.length && base < 0; i++) {
      try {
        const yr = await fetchRetry(C.UPDATE_BASES[i] + 'latest.yml', { cache: 'no-store' }, i === 0 ? 2 : 3); const t = await yr.text();
        const v = (t.match(/^version:\s*['"]?([\d.]+)/m) || [])[1], f = (t.match(/^path:\s*['"]?([^\s'"]+)/m) || [])[1];
        if (!yr.ok || !v || !f || !/^[\w.-]+\.exe$/.test(f)) { why = yr.status === 429 ? '서버가 잠시 요청을 제한했습니다(응답 429). 몇 분 뒤 다시 눌러 주세요.' : '응답 ' + yr.status + ', 앞부분: ' + t.slice(0, 80).replace(/\s+/g, ' '); logUpdate(C.UPDATE_BASES[i] + ' latest.yml: ' + why); continue; }
        yml = t; ver = v; file = f; sha = (t.match(/^sha512:\s*['"]?([^\s'"]+)/m) || [])[1]; base = i;
      } catch (e) { why = String((e && e.message) || e); logUpdate(e); }
    }
    if (base < 0) throw new Error('업데이트 정보를 읽지 못했습니다. (' + why + ')');
    if (!newer(ver, app.getVersion())) { say('최신 버전입니다. (버전 ' + app.getVersion() + ')'); return; }
    let res = null;
    for (let i = base; i < C.UPDATE_BASES.length; i++) {
      try { const r = await fetchRetry(C.UPDATE_BASES[i] + file, undefined, i === 0 ? 2 : 3); if (r.ok) { res = r; break; } why = '응답 ' + r.status; } catch (e) { why = String((e && e.message) || e); }
      logUpdate(C.UPDATE_BASES[i] + file + ': ' + why);
    }
    if (!res) throw new Error('내려받지 못했습니다(' + why + ').');
    const total = Number(res.headers.get('content-length')) || Number((yml.match(/^\s*size:\s*(\d+)/m) || [])[1]) || 0;   // 실제 크기(서버가 알려 준 바이트 수)
    notify('나비웹', '새 버전 ' + ver + '을(를) 받는 중입니다' + (total ? '(' + fmtMB(total) + ')' : '') + '. 끝나면 설치를 물어봅니다.');
    const dest = path.join(app.getPath('temp'), 'NaviwebDesktop-Setup-' + ver + '.exe'), out = fs.createWriteStream(dest), hash = crypto.createHash('sha512');
    const reader = res.body.getReader(); let got = 0, lastPct = -1;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break; hash.update(value); got += value.length; if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      const pct = total ? Math.floor(got * 100 / total) : -1; if (pct !== lastPct) { lastPct = pct; updNote = ver + ' 받는 중 ' + (total ? pct + '% (' + fmtMB(got) + '/' + fmtMB(total) + ')' : fmtMB(got)); verState = '새 버전 ' + updNote; refreshTitle(); if (pct % 10 === 0 || pct < 0) refreshTray(); }
    }
    await new Promise((r, j) => { out.end(); out.on('finish', r); out.on('error', j); });
    if (sha && hash.digest('base64') !== sha) { try { fs.unlinkSync(dest); } catch (e) { /* 이미 없음 */ } throw new Error('받은 파일이 손상되었습니다. 다시 시도해 주세요.'); }
    const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: 'question', title: '나비웹 업데이트', message: '새 버전 ' + ver + '을(를) 받았습니다. 지금 설치할까요? (앱이 잠시 종료됐다가 다시 열립니다)', buttons: ['지금 설치', '나중에'], defaultId: 0, cancelId: 1 });
    if (r.response === 0) { store.set('pendingUpdate', { target: ver, from: app.getVersion(), at: Date.now() }); quitting = true; await shell.openPath(dest); setTimeout(() => app.quit(), 500); }
  } catch (e) { logUpdate(e); say('업데이트하지 못했습니다.\n' + String((e && e.message) || e).slice(0, 300), true); }
  finally { directBusy = false; updNote = ''; refreshTitle(); refreshTray(); }
}
/* 업데이트 뒤 처음 실행 — 실제로 어떤 버전이 설치되었는지 알린다(목표 버전과 다르면 적용되지 않은 것이다). */
function reportUpdateResult() {
  try {
    const p = store.get('pendingUpdate'); if (!p || !p.target) return; store.delete('pendingUpdate');
    const cur = app.getVersion();
    if (cur === p.target) say('나비웹이 ' + p.from + ' → ' + cur + ' 버전으로 업데이트되었습니다.');
    else say('업데이트가 적용되지 않았습니다. 지금 실행 중인 버전은 ' + cur + ' 입니다(목표 ' + p.target + '). 설치 창이 떴다면 끝까지 진행했는지 확인하고, 안 되면 트레이 메뉴 "지금 바로 업데이트"를 다시 눌러 주세요.', true);
  } catch (e) { /* 표시만 빠진다 */ }
}
function logUpdate(e) { try { require('fs').appendFileSync(path.join(app.getPath('userData'), 'update.log'), new Date().toISOString() + ' ' + String((e && e.stack) || e) + '\n'); } catch (x) { /* 기록 못 해도 계속 */ } }
function checkUpdate(manual) {
  if (!updater) { if (manual) say('설치본에서만 업데이트를 확인합니다.'); return; }
  if (manual) { if (updateReady) { askRestart(''); return; } manualCheck = true; notify('나비웹', '업데이트를 확인하는 중입니다…'); }
  updater.checkForUpdates().catch((e) => { if (e && e.naviFellBack) return; logUpdate(e); if (manual) { manualCheck = false; say('업데이트를 확인하지 못했습니다.\n' + String((e && e.message) || e).slice(0, 300), true); } });
}

// ── 사이트(naviweb.kr) 갱신 반영 ─────────────────────────────────────────
function checkSite() {
  if (!win) return;
  const req = net.request({ method: 'HEAD', url: C.START_URL, session: session.fromPartition('persist:naviweb') });
  req.on('response', (res) => {
    const s = C.siteStamp(res.headers);
    if (s && !lastStamp) lastStamp = s;
    else if (C.shouldReload(lastStamp, s, Date.now() - lastInput, !win.isVisible())) { lastStamp = s; win.webContents.reloadIgnoringCache(); }
  });
  req.on('error', () => { /* 오프라인이면 다음에 */ });
  req.end();
}

function setupSecurity() {
  const ses = session.fromPartition('persist:naviweb');
  ses.setPermissionRequestHandler((wc, perm, cb, details) => {   // 알림·마이크·카메라는 나비웹 사이트에만
    const ok = C.isSiteUrl(details && details.requestingUrl) && ['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(perm);
    cb(!!ok);
  });
  ses.setPermissionCheckHandler((wc, perm, origin) => C.isSiteUrl(origin) && ['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(perm));
}

ipcMain.on('navi:info', (e) => { e.returnValue = { version: app.getVersion(), platform: process.platform, ownPc: !!store.get('ownPc', true) }; });
ipcMain.on('navi:focus', () => showWindow());

app.whenReady().then(() => {
  setupSecurity(); createWindow(); buildTray(); applyAutostart(); setupUpdater(); reportUpdateResult();
  try { require('./login-assist.js').init(); } catch (e) { logUpdate('로그인 금고를 시작하지 못했습니다: ' + (e && e.stack || e)); }
  require('./helper-host.js').start().catch((e) => logUpdate('내장 도우미를 시작하지 못했습니다: ' + (e && e.stack || e)));   // 확장 프로그램 없이 앱 안에서 도우미를 돌린다
  try { globalShortcut.register(C.HOTKEY, toggleWindow); } catch (e) { /* 다른 프로그램이 쓰는 단축키면 건너뜀 */ }
  setInterval(checkSite, C.SITE_CHECK_EVERY_MS); setTimeout(checkSite, 15000);
  try { powerMonitor.on('resume', () => { setTimeout(checkSite, 5000); }); } catch (e) { /* 지원하지 않는 환경 */ }
  const l = C.linkFromArgv(process.argv); if (l) openLink(l);
});
app.on('child-process-gone', (e, d) => logUpdate('child-process-gone ' + JSON.stringify(d)));
app.on('render-process-gone', (e, wc, d) => logUpdate('render-process-gone ' + JSON.stringify(d)));
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch (e) { /* 이미 해제됨 */ } });
app.on('window-all-closed', () => { /* 트레이에 남는다 */ });
app.on('activate', showWindow);
