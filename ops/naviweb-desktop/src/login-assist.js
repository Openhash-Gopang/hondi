/* 나비웹 데스크톱 — 사이트 로그인 도우미 (2026-12-06)
 * 도우미가 여는 작업 창에서 로그인 화면이 보이면, 금고(site-vault.js)에 그 사이트 정보가 있을 때 사용자에게 승인을 받고(앱의 기본 대화창 — 페이지가 흉내 낼 수 없다)
 * 아이디·비밀번호를 칸에 채워 로그인한다. 사용자가 직접 로그인할 때는 저장할지 묻고, 비밀번호가 바뀌었으면 갱신할지 묻는다.
 * 값은 앱 안에서만 오가며 AI·나비웹 화면에는 가지 않는다. 공동인증서·문자·간편인증은 방식만 기록한다(사이트마다 인증 모듈이 달라 자동 입력은 지원하지 않는다). */
'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { app, BrowserWindow, dialog, ipcMain, safeStorage, webFrameMain } = require('electron');
const { createVault, hostOf, hostMatches, maskId } = require('./site-vault.js');
const { createSync, makeAdapter } = require('./vault-sync.js');
const WORKER = 'https://hondi-proxy.tensor-city.workers.dev';

let vault = null, ui = null, sync = null, sessionToken = '', syncTimer = null, syncBusy = false;
const asked = new Map();   // `${wcId}|${host}` → { at, accepted }
const COOLDOWN_DECLINED = 5 * 60 * 1000, COOLDOWN_ACCEPTED = 60 * 1000;

function electronIo() {
  const file = () => path.join(app.getPath('userData'), 'site-vault.json');
  return {
    read() { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch (e) { return null; } },
    write(o) { const f = file(), t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o)); fs.renameSync(t, f); },
    canEncrypt: () => { try { return safeStorage.isEncryptionAvailable(); } catch (e) { return false; } },
    enc: (s) => { try { return safeStorage.encryptString(s).toString('base64'); } catch (e) { return null; } },
    dec: (b) => safeStorage.decryptString(Buffer.from(b, 'base64')),
    now: () => Date.now(), id: () => crypto.randomBytes(8).toString('hex'),
  };
}
const defaultUi = {
  /** 앱의 기본 대화창으로 묻는다 — 반환: 누른 단추 번호(닫으면 취소 단추 번호) */
  async ask(win, o) { const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: 'question', title: '나비웹', message: o.message, detail: o.detail, buttons: o.buttons, defaultId: 0, cancelId: o.cancelId, noLink: true }); return r.response; },
  note(win, message) { dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, { type: 'info', title: '나비웹', message, buttons: ['확인'], noLink: true }).catch(() => { }); },
};
function init(opts) {
  const o = opts || {};
  ui = o.ui || defaultUi;
  vault = o.vault || createVault(electronIo(), { onChange: (ev) => { try { if (sync) sync.markDirty(ev); } catch (e) { /* 다음 변경 때 다시 */ } scheduleSync(); } });
  sync = o.sync || makeSync(o);
  if (!o.noIpc) wireIpc();
  return vault;
}

/* ── 다른 기기와 맞추기(PDV 중심 기기·백업) — 로그인 토큰은 나비웹 화면이 알려 준 것을 메모리에만 둔다 ── */
function syncStateIo() {
  const f = () => path.join(app.getPath('userData'), 'pdv-sync.json');
  return { get() { try { return JSON.parse(fs.readFileSync(f(), 'utf8')); } catch (e) { return {}; } }, set(o) { fs.writeFileSync(f(), JSON.stringify(o)); } };
}
function keystoreIo() {   // 열쇠는 OS 보안 저장소로 감싸 이 PC 에만 둔다
  const f = () => path.join(app.getPath('userData'), 'pdv-key.bin');
  return {
    load() { try { return safeStorage.decryptString(fs.readFileSync(f())); } catch (e) { return null; } },
    save(b64) { if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(f(), safeStorage.encryptString(b64)); },
    clear() { try { fs.unlinkSync(f()); } catch (e) { /* 없음 */ } },
  };
}
function makeSync(o) {
  const device = (() => { const f = path.join(app.getPath('userData'), 'device-id'); try { return fs.readFileSync(f, 'utf8').trim(); } catch (e) { const d = 'pc' + crypto.randomBytes(8).toString('hex'); try { fs.writeFileSync(f, d); } catch (x) { /* 못 쓰면 이번 실행만 */ } return d; } })();
  return createSync({ vault, adapter: makeAdapter({ worker: o.worker || WORKER, getToken: () => sessionToken, fetchImpl: o.fetchImpl }), device, state: syncStateIo(), keystore: keystoreIo() });
}
function scheduleSync() {   // 금고가 바뀌면 잠시 뒤 한 번에 올린다(열쇠가 풀려 있고 로그인된 때만)
  if (!sync || !sessionToken || !sync.status().unlocked) return;
  clearTimeout(syncTimer); syncTimer = setTimeout(() => { runSync().catch(() => { }); }, 4000);
  if (syncTimer.unref) syncTimer.unref();
}
async function runSync() {
  if (!sync || syncBusy) return { ok: false, busy: true };
  syncBusy = true;
  try { const r = await sync.sync(); return { ok: true, ...r }; }
  catch (e) { return { ok: false, code: e && e.code || '', message: String(e && e.message || e).slice(0, 160) }; }
  finally { syncBusy = false; }
}
function setSession(token) {
  const had = !!sessionToken; sessionToken = typeof token === 'string' && token.length > 8 && token.length < 4096 ? token : '';
  if (sessionToken && !had && sync && sync.status().hasSavedKey) { runSync().catch(() => { }); }
}

/* ── 로그인 화면 찾기·채우기(페이지 안에서 실행되는 스크립트) ── */
const DETECT = '(function(){const v=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"};' +
  'const pw=[...document.querySelectorAll("input[type=password]")].find(v);if(!pw)return{pw:false,keypad:false};' +
  'const KP=/keypad|transkey|nprotect|npk|touchen|veraport|secure.?key|virtual.?key|보안\\s*키|키패드|가상\\s*키보드/i;' +
  'const near=e=>{for(let n=e,i=0;n&&i<4;n=n.parentElement,i++){if(KP.test((n.id||"")+" "+(typeof n.className==="string"?n.className:"")))return true}return false};' +
  'const box=[...document.querySelectorAll("[id*=keypad i],[class*=keypad i],[id*=transkey i],[class*=transkey i]")].some(v);' +
  'return{pw:true,keypad:!!(pw.readOnly||pw.hasAttribute("npkencrypt")||pw.hasAttribute("data-keypad")||near(pw)||box)}})()';
const fillCode = (a) => '(function(a){const v=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"};' +
  'const pw=[...document.querySelectorAll("input[type=password]")].find(v);if(!pw)return{ok:false,why:"nopw"};' +
  'const all=[...document.querySelectorAll("input")].filter(v),i=all.indexOf(pw);let user=null;' +
  'for(let k=i-1;k>=0;k--){const t=(all[k].type||"text").toLowerCase();if(["text","email","tel","number","search",""].includes(t)){user=all[k];break}}' +
  'const set=(el,x)=>{const d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value");el.focus();d.set.call(el,x);el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}))};' +
  'if(user&&a.u)set(user,a.u);set(pw,a.p);' +
  'if(pw.value!==a.p||(user&&a.u&&user.value!==a.u))return{ok:false,why:"rejected"};' +
  'if(a.submit){setTimeout(()=>{try{const f=pw.form;const b=[...(f||document).querySelectorAll("button,input[type=submit],input[type=button],input[type=image],a,[role=button]")].filter(v).find(e=>/^\\s*(로그인|log\\s?in|sign\\s?in)\\s*$/i.test(e.innerText||e.value||e.alt||e.title||""));' +
  'if(b)b.click();else if(f&&f.requestSubmit)f.requestSubmit();else if(f)f.submit()}catch(e){}},250)}' +
  'return{ok:true,user:!!user}})(' + JSON.stringify(a) + ')';

/* 로그인된 화면인가 — 화면에 보이는 "로그아웃" 단추·링크와 "○○○ 님의 MyGOV"·"로그인 시간 연장" 문구만 본다(이름·번호 등 내용은 읽지 않는다) */
const LOGGED_IN = '(function(){const re=/^(로그\\s*아웃|log\\s*out|logout|sign\\s*out)(?:\\s*[(\\[]?[\\d:\\s분초]*[)\\]]?)?$/i;const vis=el=>{const r=el.getBoundingClientRect(),cs=getComputedStyle(el);return r.width>0&&r.height>0&&cs.visibility!=="hidden"&&cs.display!=="none"};' +
  'for(const el of document.querySelectorAll("a,button,[role=button],input[type=button],input[type=submit]")){const t=(el.tagName==="INPUT"?el.value:el.textContent||"").replace(/\\s+/g," ").trim();if(t.length>20||!re.test(t))continue;if(vis(el))return true}' +
  'try{if(/님의\\s*MyGOV|(로그인|세션)\\s*(시간\\s*)?연장/.test(document.body?document.body.innerText:""))return true}catch(e){}return false})()';
const tabHost = (wc) => { try { return new URL(wc.getURL()).hostname.toLowerCase(); } catch (e) { return ''; } };
const frameHost = (f) => { try { return new URL(f.url).hostname.toLowerCase(); } catch (e) { return ''; } };

async function offerLogin(wc, win, frame) {
  if (!vault || wc.isDestroyed()) return;
  const host = frameHost(frame); if (!host) return;
  if (vault.isKeypad(host)) return;
  const recs = vault.forHost(host).filter((r) => r.method === 'password' && r.hasSecret);
  if (!recs.length) return;
  const key = wc.id + '|' + host, prev = asked.get(key);
  if (prev && Date.now() - prev.at < (prev.accepted ? COOLDOWN_ACCEPTED : COOLDOWN_DECLINED)) return;
  asked.set(key, { at: Date.now(), accepted: false });
  const shown = recs.slice(0, 3);
  const buttons = [...shown.map((r) => '로그인: ' + maskId(r.username)), '지금은 직접 하겠습니다'];
  const pick = await ui.ask(win, { message: (shown[0].label || host) + '에 저장된 로그인 정보로 로그인할까요?', detail: host + (shown.length > 1 ? '\n계정을 고르세요.' : '\n아이디: ' + maskId(shown[0].username)) + '\n승인하면 나비웹이 아이디·비밀번호를 입력하고 로그인 단추를 누릅니다. 값은 이 앱 안에서만 쓰이고 AI에게 전달되지 않습니다.', buttons, cancelId: buttons.length - 1 });
  if (pick >= shown.length) return;
  if (frame.detached || wc.isDestroyed()) return;
  const sec = vault.secretFor(shown[pick].id); if (!sec) { ui.note(win, '저장된 비밀번호를 읽지 못했습니다. 금고에서 다시 입력해 주세요.'); return; }
  asked.set(key, { at: Date.now(), accepted: true });
  let r; try { r = await frame.executeJavaScript(fillCode({ u: sec.username, p: sec.password, submit: true })); } catch (e) { r = { ok: false, why: 'error' }; }
  sec.password = '';
  if (r && r.ok) vault.touch(shown[pick].id);
  else if (r && r.why === 'rejected') { vault.markKeypad(host); ui.note(win, '이 사이트는 보안 키패드 등으로 입력을 막아 자동 입력이 되지 않습니다. 사이트 목록에 "보안 키패드 — 직접 입력"으로 기록했습니다. 직접 로그인해 주세요. 로그인하시면 나비웹이 로그인 상태를 기억합니다.'); }
  else ui.note(win, '로그인 칸을 찾지 못했습니다. 직접 로그인해 주세요.');
}

/** 작업 창(탭)마다 한 번 건다 */
function watch(wc, win) {
  const seen = new Set();   // 이 창에서 로그인 화면을 본 사이트
  const check = async (frame) => {
    try {
      if (!frame || frame.detached || !vault) return; const host = frameHost(frame); if (!host) return;
      const d = await frame.executeJavaScript(DETECT);
      if (d && d.pw) {
        seen.add(host);
        if (d.keypad || vault.isKeypad(host)) { if (d.keypad) vault.markKeypad(host); await noteKeypad(wc, win, host); return; }
        if (vault.forHost(host).length) await offerLogin(wc, win, frame);
        return;
      }
      /* 로그인된 화면: 기록이 있으면 마지막 로그인 시각을 갱신하고, 방금 직접 로그인한 새 사이트면 방식을 기록할지 묻는다 */
      if (frame === wc.mainFrame && await frame.executeJavaScript(LOGGED_IN)) await onLoggedIn(wc, win, host, seen);
    } catch (e) { /* 이 화면은 건너뜀 */ }
  };
  wc.on('did-frame-finish-load', (e, isMain, pid, rid) => { let f = null; try { f = webFrameMain.fromId(pid, rid); } catch (x) { /* 사라진 액자 */ } if (f) setTimeout(() => { check(f); keepSweep(); }, 700); });
  wc.once('destroyed', () => { for (const k of [...asked.keys()]) if (k.startsWith(wc.id + '|') || k.startsWith('kp|' + wc.id + '|') || k.startsWith('li|' + wc.id + '|')) asked.delete(k); });
}
/* 보안 키패드 사이트: 자동 입력이 안 된다는 점을 알리고 직접 로그인하게 한다(같은 창에서 1시간에 한 번만) */
async function noteKeypad(wc, win, host) {
  const key = 'kp|' + wc.id + '|' + host, prev = asked.get(key);
  if (prev && Date.now() - prev.at < 60 * 60 * 1000) return;
  asked.set(key, { at: Date.now() });
  ui.note(win, host + '은(는) 보안 키패드를 써서 나비웹이 대신 입력할 수 없습니다. 직접 로그인해 주세요.\n사이트 목록에 \"보안 키패드 — 직접 입력\"으로 기록했고, 로그인하시면 로그인 상태를 기억합니다.');
}
const METHOD_BUTTONS = [['cert', '공동인증서'], ['sms', '이동통신 문자 인증'], ['simple', '간편인증'], ['password', '아이디·비밀번호(키패드 등)']];
async function onLoggedIn(wc, win, host, seen) {
  const rec = vault.hasRecord(host);
  if (rec) { vault.noteLogin(host); return; }
  if (!seen.size) return;   // 이 창에서 로그인 화면을 본 적이 없으면(이미 로그인돼 있던 곳) 묻지 않는다. 로그인 뒤 다른 주소(www)로 넘어가는 사이트도 있어 호스트는 따지지 않는다
  if (vault.isIgnored(host)) return;
  const key = 'li|' + wc.id + '|' + host, prev = asked.get(key);
  if (prev && Date.now() - prev.at < 24 * 60 * 60 * 1000) return;
  asked.set(key, { at: Date.now() });
  const buttons = [...METHOD_BUTTONS.map((m) => m[1]), '기록 안 함', '이 사이트는 묻지 않기'];
  const pick = await ui.ask(win, { message: host + '에 로그인되었습니다. 어떤 방식으로 로그인하셨나요?', detail: '기록해 두면 나비웹이 이 사이트의 로그인 상태를 오래 유지하고(사이트가 허용하는 동안), 다음 방문 때 인증 방식을 안내합니다. 인증서·비밀번호 값은 저장하지 않습니다.', buttons, cancelId: METHOD_BUTTONS.length });
  if (pick === METHOD_BUTTONS.length + 1) { vault.ignore(host); return; }
  if (pick >= METHOD_BUTTONS.length) return;
  vault.noteLogin(host, METHOD_BUTTONS[pick][0]);
}

/* ── 로그인 상태 유지: 기록된 사이트(직접 로그인 방식·보안 키패드)의 세션 쿠키가 앱을 닫으면 사라지지 않게 한다(사이트가 서버에서 만료시키면 그때는 다시 로그인) ── */
const KEEP_MS = 12 * 3600 * 1000;
let keepSes = null;
function keepOne(ses, c) {
  const dom = String(c.domain || '').replace(/^\./, '').toLowerCase();
  const url = (c.secure ? 'https://' : 'http://') + dom + (c.path || '/');
  const o = { url, name: c.name, value: c.value, path: c.path || '/', secure: !!c.secure, httpOnly: !!c.httpOnly, expirationDate: Math.floor((Date.now() + KEEP_MS) / 1000) };
  if (c.sameSite) o.sameSite = c.sameSite;
  if (!c.hostOnly) o.domain = c.domain;
  return ses.cookies.set(o);
}
/** 기록된 사이트의 세션 쿠키에 유지 기간을 붙인다 — 이벤트를 놓쳐도 쓸어 담아 처리한다(창 불러오기 뒤·1분마다·종료 직전) */
async function keepSweep(ses) {
  ses = ses || keepSes; if (!ses || !vault) return;
  try {
    const hosts = vault.keepHosts(); if (!hosts.length) return;
    for (const c of await ses.cookies.get({})) {
      if (!c.session) continue;
      const dom = String(c.domain || '').replace(/^\./, '').toLowerCase();
      if (hosts.some((h) => hostMatches(h, dom) || hostMatches(dom, h))) await keepOne(ses, c).catch(() => { /* 못 늘려도 세션 쿠키로 남는다 */ });
    }
    await ses.cookies.flushStore();
  } catch (x) { /* 유지만 빠진다 */ }
}
function startKeeper(ses) {
  if (!ses || !ses.cookies) return; keepSes = ses;
  setInterval(() => keepSweep(ses), 60 * 1000).unref();
  try { app.on('before-quit', () => { keepSweep(ses); }); } catch (x) { /* 종료 직전 처리만 빠진다 */ }
}

/* ── 사용자가 직접 로그인할 때: 저장·갱신 제안 ── */
async function onCapture(e, d) {
  try {
    if (!vault || !d || typeof d.pass !== 'string' || !d.pass || d.pass.length > 200) return;
    const wc = e.sender, f = e.senderFrame; if (!f || wc.isDestroyed()) return;
    const host = frameHost(f); if (!host || vault.isIgnored(host)) return;
    const user = String(d.user || '').slice(0, 120).trim(); if (!user) return;
    const win = BrowserWindow.fromWebContents(wc);
    const same = vault.sameSecret(host, user, d.pass);
    if (same === true) return;
    if (!vault.canStorePasswords()) return;
    const key = 'cap|' + wc.id + '|' + host + '|' + user, prev = asked.get(key);
    if (prev && Date.now() - prev.at < 2 * 60 * 1000) return;
    asked.set(key, { at: Date.now() });
    const update = same === false;
    const buttons = [update ? '비밀번호 갱신' : '저장', '저장 안 함', '이 사이트는 묻지 않기'];
    const pick = await ui.ask(win, { message: update ? host + '의 비밀번호가 바뀐 것 같습니다. 금고의 비밀번호를 갱신할까요?' : host + ' 로그인 정보를 나비웹 금고에 저장할까요?', detail: '아이디: ' + maskId(user) + '\n저장하면 다음부터 승인만 하면 나비웹이 대신 로그인합니다. 비밀번호는 이 PC의 보안 저장소로 암호화되어 이 앱 안에만 보관됩니다.', buttons, cancelId: 1 });
    if (pick === 2) { vault.ignore(host); return; }
    if (pick !== 0) return;
    const cur = vault.find(host, user);
    vault.put({ id: cur && cur.id, host, loginUrl: f.url, method: 'password', username: user, password: d.pass, label: cur && cur.label });
  } catch (x) { /* 저장 제안 실패는 로그인에 영향 없다 */ }
  finally { if (d) d.pass = ''; }
}

/* ── 금고 관리 창(트레이 메뉴) ── */
let vaultWin = null;
function openVaultWindow(parent) {
  if (vaultWin && !vaultWin.isDestroyed()) { vaultWin.show(); vaultWin.focus(); return; }
  vaultWin = new BrowserWindow({ width: 860, height: 640, minWidth: 640, minHeight: 480, title: '나비웹 — 사이트 로그인 정보', autoHideMenuBar: true, backgroundColor: '#ffffff', parent: undefined,
    icon: path.join(__dirname, '..', 'build', 'icon.png'), webPreferences: { preload: path.join(__dirname, 'vault-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  vaultWin.loadFile(path.join(__dirname, 'vault-ui', 'vault.html'));
  vaultWin.webContents.on('will-navigate', (e) => e.preventDefault());
  vaultWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  vaultWin.on('closed', () => { vaultWin = null; });
}
const fromVaultWin = (e) => vaultWin && !vaultWin.isDestroyed() && e.sender === vaultWin.webContents;
let ipcWired = false;
function wireIpc() {
  if (ipcWired) return; ipcWired = true;
  ipcMain.on('vault:capture', onCapture);
  ipcMain.handle('vault:ui-list', (e) => (fromVaultWin(e) ? { items: vault.list(), methods: vault.METHODS, canStorePasswords: vault.canStorePasswords() } : null));
  const sstat = () => ({ ...sync.status(), loggedIn: !!sessionToken, centers: sync.CENTERS });
  ipcMain.handle('vault:sync-status', async (e) => { if (!fromVaultWin(e)) return null; try { await sync.ready(); } catch (x) { /* 상태만 */ } return sstat(); });
  ipcMain.handle('vault:sync-center', async (e, c) => { if (!fromVaultWin(e)) return null; try { await sync.setCenter(String(c)); return { ok: true, status: sstat() }; } catch (x) { return { ok: false, message: String(x.message || x) }; } });
  ipcMain.handle('vault:sync-unlock', async (e, phrase, confirm) => { if (!fromVaultWin(e)) return null; try { const r = await sync.unlock(String(phrase || ''), confirm === undefined ? undefined : String(confirm)); const s = await runSync(); return { ok: true, created: r.created, sync: s, status: sstat() }; } catch (x) { return { ok: false, code: x.code || '', message: String(x.message || x) }; } });
  ipcMain.handle('vault:sync-now', async (e) => { if (!fromVaultWin(e)) return null; const r = await runSync(); return { ...r, status: sstat() }; });
  ipcMain.handle('vault:sync-lock', (e) => { if (!fromVaultWin(e)) return null; sync.lock(); return { ok: true, status: sstat() }; });
  ipcMain.on('vault:open', (e) => { const f = e.senderFrame, C = require('./config.js'); if (!f || f !== e.sender.mainFrame || !C.isSiteUrl(f.url)) return; openVaultWindow(); });
  ipcMain.on('vault:session', (e, token) => { const f = e.senderFrame, C = require('./config.js'); if (!f || f !== e.sender.mainFrame || !C.isSiteUrl(f.url)) return; setSession(token); });
  ipcMain.handle('vault:ui-put', (e, inp) => (fromVaultWin(e) ? vault.put(inp || {}) : { ok: false }));
  ipcMain.handle('vault:ui-remove', async (e, id) => {
    if (!fromVaultWin(e)) return { ok: false };
    const r = vault.list().find((x) => x.id === id); if (!r) return { ok: false };
    const pick = await ui.ask(vaultWin, { message: (r.label || r.host) + ' 로그인 정보를 삭제할까요?', detail: '아이디: ' + maskId(r.username) + '\n삭제하면 되돌릴 수 없습니다.', buttons: ['삭제', '취소'], cancelId: 1 });
    return pick === 0 ? vault.remove(id) : { ok: false, cancelled: true };
  });
  /* 나비웹 화면(PDV)에는 목록(비밀번호 제외)만 준다 */
  ipcMain.handle('vault:list', (e) => { const f = e.senderFrame; const C = require('./config.js'); if (!f || f !== e.sender.mainFrame || !C.isSiteUrl(f.url)) return null; return vault.list().map(({ id, host, label, method, methodLabel, username, hasSecret, updatedAt, lastUsed, lastLoginAt, keypad }) => ({ id, host, label, method, methodLabel, username: maskId(username), hasSecret, updatedAt, lastUsed, lastLoginAt, keypad: !!keypad })); });
}
module.exports = { init, watch, startKeeper, keepSweep, openVaultWindow, onCapture, fillCode, DETECT, _setUi: (u) => { ui = u; }, _vault: () => vault, _sync: () => sync, _setSession: setSession, _runSync: runSync };
