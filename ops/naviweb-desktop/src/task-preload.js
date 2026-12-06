/* 나비웹 데스크톱 — 도우미 작업 화면(기관 사이트)의 preload. 화면 조작 스크립트(content.js)를 페이지와 분리된 환경에 넣고,
   그 스크립트와 앱(도우미 엔진) 사이의 메시지를 잇는다. 페이지 스크립트는 이 통로에 닿을 수 없다. */
'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const WORLD = 1004;
const listeners = [];
let injected = false;

contextBridge.exposeInIsolatedWorld(WORLD, 'naviHost', {
  send: (m) => ipcRenderer.invoke('helper:task', m),
  onMessage: (cb) => { listeners.push(cb); },
});

async function inject() {
  if (injected) return;
  const src = ipcRenderer.sendSync('helper:content-src');
  if (!src) return;
  injected = true;
  const stub = 'globalThis.chrome={runtime:{id:"naviweb-desktop-helper",sendMessage:(m)=>naviHost.send(m),onMessage:{addListener:(f)=>naviHost.onMessage(f)}},storage:{local:{get:(k,cb)=>{try{cb&&cb({})}catch(e){}},set:()=>{}}}};';
  await webFrame.executeJavaScriptInIsolatedWorld(WORLD, [{ code: stub + src }]);
}

ipcRenderer.on('task:inject', async (e, rid) => {
  try { await inject(); ipcRenderer.send('helper:reply', rid, { ok: true }); } catch (x) { ipcRenderer.send('helper:reply', rid, { ok: false, error: String(x && x.message || x) }); }
});

ipcRenderer.on('helper:deliver', (e, rid, msg) => {
  if (!listeners.length) { ipcRenderer.send('helper:reply', rid, { __noReceiver: true }); return; }
  let done = false, wait = false;
  const send = (r) => { if (!done) { done = true; ipcRenderer.send('helper:reply', rid, r === undefined ? null : r); } };
  for (const f of listeners) { try { if (f(msg, { id: 'naviweb-desktop-helper' }, send) === true) wait = true; } catch (x) { /* 이 처리기만 건너뜀 */ } }
  if (!wait && !done) send(null);
});

/* 사용자가 직접 로그인할 때 아이디·비밀번호를 앱에 알려 "저장할까요?"를 묻게 한다(앱의 대화창이 묻는다 — 페이지에는 아무것도 보이지 않는다).
   로그인 단추를 누르거나 비밀번호 칸에서 Enter 를 치거나 양식을 보낼 때만, 보이는 비밀번호 칸에 값이 있을 때만 보낸다. */
(function () {
  const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  let last = 0;
  function grab() {
    try {
      const pw = [...document.querySelectorAll('input[type=password]')].find((e) => vis(e) && e.value);
      if (!pw || Date.now() - last < 3000) return;
      const all = [...document.querySelectorAll('input')].filter(vis), i = all.indexOf(pw); let user = '';
      for (let k = i - 1; k >= 0; k--) { const t = (all[k].type || 'text').toLowerCase(); if (['text', 'email', 'tel', 'number', 'search', ''].includes(t)) { user = all[k].value; break; } }
      if (!user) return;
      last = Date.now(); ipcRenderer.send('vault:capture', { user, pass: pw.value });
    } catch (e) { /* 저장 제안만 빠진다 */ }
  }
  const LOGIN = /로그인|log\s?in|sign\s?in|확인|제출|submit/i;
  window.addEventListener('click', (e) => { try { const b = e.target && e.target.closest && e.target.closest('button,input[type=submit],input[type=button],input[type=image],a,[role=button]'); if (b && LOGIN.test(b.innerText || b.value || b.alt || b.title || '')) grab(); } catch (x) { /* 건너뜀 */ } }, true);
  window.addEventListener('submit', () => grab(), true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target && e.target.type === 'password') grab(); }, true);
})();
