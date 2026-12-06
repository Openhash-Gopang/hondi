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
