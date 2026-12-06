/* 나비웹 데스크톱 — 내장 도우미 엔진 (2026-12-06)
 *
 * Chrome 확장 "나비웹 도우미"(helper/ 폴더, 확장 0.7.x 와 같은 소스)를 앱 안에서 그대로 돌린다.
 * 확장이 쓰는 chrome.* 기능 중 필요한 것만 Electron 으로 구현해 전역 `chrome` 으로 둔 뒤 helper/background.js 를 불러온다.
 *  · 나비웹 화면(메인 창)의 다리(bridge.js)는 preload 가 넣는다 — 화면은 확장이 있을 때와 똑같이 postMessage 로 묻고 맡긴다.
 *  · 도우미가 여는 사이트 화면은 별도 창(탭)이다. 로그인 상태는 나비웹 화면과 분리된 보관소(persist:naviweb-task)에 남는다.
 *  · 화면 조작 스크립트(content.js)는 task-preload 가 각 창·액자의 격리된 환경에 넣는다(페이지 스크립트가 건드릴 수 없다).
 * 확장 설치도, 스토어 갱신도, 사이트 접근 허용 창도 없다 — 도우미는 앱과 함께 갱신된다. */
'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, session, ipcMain } = require('electron');
const C = require('./config.js');

const HELPER_DIR = path.join(__dirname, '..', 'helper');
const TASK_PARTITION = 'persist:naviweb-task';
const EXT_ID = 'naviweb-desktop-helper';
const MANIFEST = JSON.parse(fs.readFileSync(path.join(HELPER_DIR, 'manifest.json'), 'utf8'));
const CONTENT_SRC = fs.readFileSync(path.join(HELPER_DIR, 'content.js'), 'utf8');
const BRIDGE_SRC = fs.readFileSync(path.join(HELPER_DIR, 'bridge.js'), 'utf8');

const tabs = new Map();          // webContents.id → { id, wc, win, type, openerTabId, task, lastAccessed }
const msgListeners = [];         // chrome.runtime.onMessage
const ev = () => { const l = []; return { addListener: (f) => l.push(f), removeListener: (f) => { const i = l.indexOf(f); if (i >= 0) l.splice(i, 1); }, fire: (...a) => l.slice().forEach((f) => { try { f(...a); } catch (e) { /* 듣는 쪽 오류는 무시 */ } }) }; };
const onCreated = ev(), onUpdated = ev(), onRemoved = ev(), onActivated = ev();
const downloads = [];            // 내려받은 파일 기록(chrome.downloads.search 용)
const kv = { local: {}, session: {} };   // 저장소 — local 은 파일에도 남긴다
const kvFile = () => path.join(app.getPath('userData'), 'helper-storage.json');
function kvLoad() { try { kv.local = JSON.parse(fs.readFileSync(kvFile(), 'utf8')) || {}; } catch (e) { kv.local = {}; } }
function kvSave() { try { fs.writeFileSync(kvFile(), JSON.stringify(kv.local)); } catch (e) { /* 저장 못 해도 계속 */ } }
let taskSession = null;

/* ── 주소 패턴(chrome match pattern) ── */
function patternToRe(p) {
  const m = /^(\*|https?|file):\/\/([^/]*)(\/.*)?$/.exec(String(p));
  if (!m) return /$^/;
  const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  let host = m[2];
  host = host === '*' ? '[^/]*' : host.startsWith('*.') ? '(?:[^/]*\\.)?' + esc(host.slice(2)) : esc(host);
  const pathRe = esc(m[3] || '/*').replace(/\*/g, '.*');
  return new RegExp('^' + (m[1] === '*' ? 'https?' : m[1]) + ':\\/\\/' + host + '(?::\\d+)?' + pathRe + '$');
}

/* ── 탭 ── */
const getTab = (id) => { const t = tabs.get(Number(id)); if (!t || t.wc.isDestroyed()) throw new Error('No tab with id: ' + id); return t; };
function tabInfo(t) {
  const wc = t.wc;
  return { id: t.id, windowId: t.win && !t.win.isDestroyed() ? t.win.id : -1, url: wc.getURL(), pendingUrl: '', title: wc.getTitle(), status: wc.isLoading() ? 'loading' : 'complete', active: true, openerTabId: t.openerTabId, lastAccessed: t.lastAccessed };
}
function registerTab(wc, win, extra) {
  if (tabs.has(wc.id)) return tabs.get(wc.id);
  const t = { id: wc.id, wc, win, type: 'normal', task: false, lastAccessed: Date.now(), ...(extra || {}) };
  tabs.set(wc.id, t);
  wc.on('did-finish-load', () => { t.lastAccessed = Date.now(); onUpdated.fire(t.id, { status: 'complete' }, tabInfo(t)); });
  wc.on('did-start-loading', () => onUpdated.fire(t.id, { status: 'loading' }, tabInfo(t)));
  if (win) win.on('focus', () => { t.lastAccessed = Date.now(); onActivated.fire({ tabId: t.id, windowId: win.id }); });
  wc.once('destroyed', () => { tabs.delete(t.id); onRemoved.fire(t.id, {}); });
  return t;
}
function taskWebPreferences() {
  return { partition: TASK_PARTITION, preload: path.join(__dirname, 'task-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, spellcheck: false };
}
function watchTaskWindow(wc, win, openerId) {
  const t = registerTab(wc, win, { task: true, openerTabId: openerId });
  try { require('./login-assist.js').watch(wc, win); } catch (e) { /* 로그인 도우미 없이도 작업은 한다 */ }
  wc.setWindowOpenHandler(({ url }) => {
    if (!/^(https?:|about:blank$)/i.test(url)) return { action: 'deny' };
    return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#ffffff', webPreferences: taskWebPreferences() } };
  });
  wc.on('did-create-window', (child, details) => {
    const ct = watchTaskWindow(child.webContents, child, t.id);
    ct.type = details && (details.features || details.disposition === 'new-window') ? 'popup' : 'normal'; if (process.env.NAVIWEB_HELPER_DEBUG) console.log('did-create-window', JSON.stringify(details));
    onCreated.fire(tabInfo(ct));
    try { child.focus(); } catch (e) { /* 앞으로 못 가져와도 계속 */ }
  });
  wc.on('will-navigate', (e, u) => { if (!/^(https?:|about:)/i.test(u)) e.preventDefault(); });   // javascript:·file: 등으로 가는 이동은 막는다(javascript: 링크는 페이지 환경에서 눌린다)
  return t;
}
function createTaskWindow(url) {
  const win = new BrowserWindow({ width: 1180, height: 840, show: true, autoHideMenuBar: true, backgroundColor: '#ffffff', title: '나비웹 도우미 작업',
    icon: path.join(__dirname, '..', 'build', 'icon.png'), webPreferences: taskWebPreferences() });
  win.on('page-title-updated', (e, title) => { try { win.setTitle('나비웹 도우미 · ' + title); e.preventDefault(); } catch (x) { /* 표시만 */ } });
  const t = watchTaskWindow(win.webContents, win, undefined);
  if (url) win.loadURL(url).catch(() => { /* 불러오기 실패는 화면(오류 페이지)이 보여 준다 */ });
  return t;
}

/* ── 액자(frame) ── */
const frameIdOf = (t, f) => (f === t.wc.mainFrame ? 0 : f.frameTreeNodeId);
function framesOf(t) { try { return t.wc.mainFrame.framesInSubtree.filter((f) => !f.detached); } catch (e) { return [t.wc.mainFrame]; } }
function frameById(t, id) { if (!id) return t.wc.mainFrame; return framesOf(t).find((f) => f.frameTreeNodeId === id) || null; }

/* 액자의 preload 에 부탁하고 답을 기다린다 */
const waits = new Map(); let rseq = 0;
ipcMain.on('helper:reply', (e, rid, payload) => { const w = waits.get(rid); if (w) { waits.delete(rid); clearTimeout(w.t); w.res(payload); } });
function callFrame(frame, channel, payload, ms) {
  return new Promise((res, rej) => {
    const rid = 'r' + (++rseq);
    const t = setTimeout(() => { waits.delete(rid); rej(new Error('Could not establish connection. Receiving end does not exist.')); }, ms || 30000);
    waits.set(rid, { res, t });
    try { frame.send(channel, rid, payload); } catch (e) { clearTimeout(t); waits.delete(rid); rej(new Error('Could not establish connection. Receiving end does not exist.')); }
  });
}

/* ── chrome.* ── */
const chromeShim = {
  runtime: {
    id: EXT_ID,
    getManifest: () => MANIFEST,
    getPlatformInfo: async () => ({ os: process.platform === 'win32' ? 'win' : process.platform, arch: process.arch }),
    sendMessage: () => Promise.reject(new Error('no listener')),   // 도우미 → 옆 창(사이드 패널)은 앱에 없다
    onMessage: { addListener: (f) => msgListeners.push(f), removeListener: (f) => { const i = msgListeners.indexOf(f); if (i >= 0) msgListeners.splice(i, 1); } },
    onInstalled: { addListener() { } }, onStartup: { addListener() { } },
  },
  sidePanel: { setPanelBehavior: async () => { } },
  action: { setBadgeText() { }, setBadgeBackgroundColor() { } },
  permissions: { contains: async () => true },   // 사이트 접근 허용 창 없음 — 앱이 여는 작업 창에서만 동작한다
  storage: {
    local: { get: async (k) => pick(kv.local, k), set: async (o) => { Object.assign(kv.local, o); kvSave(); }, remove: async (k) => { [].concat(k).forEach((x) => delete kv.local[x]); kvSave(); } },
    session: { get: async (k) => pick(kv.session, k), set: async (o) => { Object.assign(kv.session, o); }, remove: async (k) => { [].concat(k).forEach((x) => delete kv.session[x]); } },
  },
  tabs: {
    onCreated, onUpdated, onRemoved, onActivated,
    async get(id) { return tabInfo(getTab(id)); },
    async query(q = {}) {
      let list = [...tabs.values()].filter((t) => !t.wc.isDestroyed());
      if (q.windowId != null) list = list.filter((t) => t.win && t.win.id === q.windowId);
      if (q.url) { const res = [].concat(q.url).map(patternToRe); list = list.filter((t) => res.some((r) => r.test(t.wc.getURL()))); }
      return list.map(tabInfo);
    },
    async create(o = {}) { const t = createTaskWindow(o.url); const info = tabInfo(t); onCreated.fire(info); return info; },
    async update(id, o = {}) {
      const t = getTab(id);
      if (o.url) { t.wc.loadURL(o.url).catch(() => { }); }
      if (o.active && t.win && !t.win.isDestroyed()) { try { if (t.win.isMinimized()) t.win.restore(); t.win.show(); t.win.focus(); } catch (e) { /* 앞으로 못 가져옴 */ } }
      return tabInfo(t);
    },
    async remove(id) { const t = getTab(id); if (t.task && t.win && !t.win.isDestroyed()) t.win.close(); },
    async sendMessage(id, msg, opts) {
      const t = getTab(id); const f = frameById(t, opts && opts.frameId);
      if (!f) throw new Error('No frame with id: ' + (opts && opts.frameId));
      const r = await callFrame(f, 'helper:deliver', msg, 30000);
      if (r && r.__noReceiver) throw new Error('Could not establish connection. Receiving end does not exist.');
      return r === null ? undefined : r;
    },
    async captureVisibleTab(windowId, o = {}) {
      const t = [...tabs.values()].find((x) => x.win && x.win.id === windowId) || null;
      if (!t) throw new Error('No window with id: ' + windowId);
      const img = await t.wc.capturePage();
      return o.format === 'png' ? img.toDataURL() : 'data:image/jpeg;base64,' + img.toJPEG(Math.max(1, Math.min(100, o.quality || 60))).toString('base64');
    },
  },
  windows: {
    async get(id) { const w = BrowserWindow.fromId(id); if (!w) throw new Error('No window with id: ' + id); const t = [...tabs.values()].find((x) => x.win === w); return { id, type: t && t.type === 'popup' ? 'popup' : 'normal', focused: w.isFocused() }; },
    async update(id, o = {}) { const w = BrowserWindow.fromId(id); if (w && o.focused) { try { if (w.isMinimized()) w.restore(); w.show(); w.focus(); } catch (e) { /* 앞으로 못 가져옴 */ } } return { id }; },
  },
  webNavigation: { async getAllFrames({ tabId }) { const t = getTab(tabId); return framesOf(t).map((f) => ({ frameId: frameIdOf(t, f), url: f.url })); } },
  downloads: { async search() { return downloads.slice(-20).reverse(); } },
  debugger: {
    async attach({ tabId }, ver) { const d = getTab(tabId).wc.debugger; if (d.isAttached()) throw new Error('Another debugger is already attached'); d.attach(ver || '1.3'); },
    async sendCommand({ tabId }, method, params) {
      const wc = getTab(tabId).wc;
      if (method === 'Page.printToPDF') {   // Electron 의 CDP 에는 이 명령이 없다 — 같은 결과를 webContents.printToPDF 로 만든다
        const p = params || {};
        const buf = await wc.printToPDF({ printBackground: p.printBackground !== false, preferCSSPageSize: !!p.preferCSSPageSize, pageSize: 'A4' });
        return { data: buf.toString('base64') };
      }
      return wc.debugger.sendCommand(method, params || {});
    },
    async detach({ tabId }) { try { const d = getTab(tabId).wc.debugger; if (d.isAttached()) d.detach(); } catch (e) { /* 이미 떼어짐 */ } },
  },
  scripting: {
    async executeScript({ target, files, func, args, world }) {
      const t = getTab(target.tabId);
      let fr = framesOf(t);
      if (target.frameIds) fr = fr.filter((f) => target.frameIds.includes(frameIdOf(t, f)));
      else if (!target.allFrames) fr = [t.wc.mainFrame];
      const out = []; let lastErr = null;
      for (const f of fr) {
        try {
          if (files) { for (const name of files) { if (name === 'content.js') await callFrame(f, 'task:inject', null, 8000); } out.push({ frameId: frameIdOf(t, f), result: undefined }); }
          else { const r = await f.executeJavaScript('(' + func.toString() + ').apply(null,' + JSON.stringify(args || []) + ')'); out.push({ frameId: frameIdOf(t, f), result: r }); }
        } catch (e) { lastErr = e; }
      }
      if (!out.length && lastErr) throw lastErr;
      return out;
    },
  },
};
function pick(o, k) { if (k == null) return { ...o }; const r = {}; for (const x of [].concat(typeof k === 'object' && !Array.isArray(k) ? Object.keys(k) : k)) if (x in o) r[x] = o[x]; return r; }

/* 페이지(나비웹 화면의 다리·작업 화면의 안내 띠)에서 온 메시지를 도우미(background.js)에 넘긴다 */
function dispatch(m, sender) {
  return new Promise((resolve) => {
    let done = false, async = false;
    const send = (r) => { if (!done) { done = true; resolve(r === undefined ? null : r); } };
    for (const f of msgListeners.slice()) { try { if (f(m, sender, send) === true) async = true; } catch (e) { /* 이 처리기만 건너뜀 */ } }
    if (!async && !done) resolve(null);
  });
}
function senderOf(e, t) {
  const f = e.senderFrame;
  return { id: EXT_ID, url: f ? f.url : '', frameId: f && t ? frameIdOf(t, f) : 0, tab: t ? tabInfo(t) : undefined };
}
function wire() {
  /* 나비웹 화면(메인 창 최상위 문서, 나비웹 사이트 주소)의 다리 */
  ipcMain.handle('helper:bridge', async (e, m) => {
    const f = e.senderFrame;
    if (!f || f !== e.sender.mainFrame || !C.isSiteUrl(f.url)) return null;   // 나비웹 사이트의 최상위 문서만
    const w = BrowserWindow.fromWebContents(e.sender);
    const t = registerTab(e.sender, w, {});
    return dispatch(m, senderOf(e, t));
  });
  ipcMain.on('helper:bridge-src', (e) => { e.returnValue = C.isSiteUrl(e.senderFrame && e.senderFrame.url) ? BRIDGE_SRC : ''; });
  ipcMain.on('helper:version', (e) => { e.returnValue = MANIFEST.version; });
  /* 작업 화면 */
  ipcMain.handle('helper:task', async (e, m) => {
    const t = tabs.get(e.sender.id); if (!t || !t.task) return null;
    return dispatch(m, senderOf(e, t));
  });
  ipcMain.on('helper:content-src', (e) => { const t = tabs.get(e.sender.id); e.returnValue = t && t.task ? CONTENT_SRC : ''; });
}

let started = false;
async function start() {
  if (started) return; started = true;
  kvLoad();
  taskSession = session.fromPartition(TASK_PARTITION);
  /* 사이트에는 평범한 Chrome 으로 보인다(Electron·앱 이름을 빼서 접속을 막는 사이트를 피한다) */
  taskSession.setUserAgent(taskSession.getUserAgent().replace(/\sElectron\/\S+/, '').replace(/\s(naviweb-desktop|나비웹|NaviwebDesktop)\/\S+/, ''));
  try { require('./login-assist.js').startKeeper(taskSession); } catch (e) { /* 로그인 상태 유지 없이도 작업은 한다 */ }
  taskSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'clipboard-sanitized-write' || perm === 'fullscreen'));
  taskSession.on('will-download', (e, item) => {
    const dir = path.join(app.getPath('userData'), 'helper-downloads');
    try { fs.mkdirSync(dir, { recursive: true }); item.setSavePath(path.join(dir, Date.now() + '-' + item.getFilename())); } catch (x) { /* 기본 위치 */ }
    const rec = { url: item.getURL(), finalUrl: item.getURL(), filename: item.getFilename(), mime: item.getMimeType(), state: 'in_progress', startTime: new Date().toISOString() };
    downloads.push(rec);
    item.on('done', (ev2, st) => { rec.state = st === 'completed' ? 'complete' : 'interrupted'; rec.endTime = new Date().toISOString(); if (st !== 'completed') rec.error = st; });
  });
  /* 쿠키를 보내야 하는 요청(로그인된 사이트의 문서 받기)은 작업 보관소로 보낸다 — Node 기본 fetch 는 쿠키가 없다 */
  const baseFetch = globalThis.fetch;
  globalThis.fetch = (u, init) => (init && init.credentials === 'include' ? taskSession.fetch(String(u), init) : baseFetch(u, init));
  globalThis.chrome = chromeShim;
  wire();
  await import(pathToFileURL(path.join(HELPER_DIR, 'background.js')).href);
}

module.exports = { start, EXT_ID, TASK_PARTITION, helperVersion: MANIFEST.version, _tabs: tabs, _chrome: chromeShim, _dispatch: dispatch, patternToRe };
