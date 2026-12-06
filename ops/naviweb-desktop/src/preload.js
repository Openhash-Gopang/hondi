/* 나비웹 데스크톱 — 나비웹 화면(naviweb.kr)에 알리는 정보와 내장 도우미 다리. 나비웹 사이트에서만 동작한다(다른 주소에는 아무것도 주지 않는다).
   sandbox 를 끄고 쓴다 — sandbox 에서는 ./config.js 를 불러오지 못해 예전에는 이 파일이 통째로 실패했다(window.naviwebDesktop 이 노출되지 않았다). */
'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const { isSiteUrl, appInfo } = require('./config.js');
const WORLD = 1004;

try {
  if (isSiteUrl(location.href)) {
    const info = ipcRenderer.sendSync('navi:info');
    contextBridge.exposeInMainWorld('naviwebDesktop', Object.freeze({
      ...appInfo(info.version, info.platform),
      /** 이 PC 가 내 PC 로 쓰이는지(공용 PC 로 정하면 false) — 기밀 정보 백업 여부를 정할 때 쓴다. */
      ownPc: !!info.ownPc,
      /** 앱에 도우미(확장 프로그램 없이 쓰는 내장 도우미)가 들어 있다. */
      builtinHelper: true,
      /** 알림을 눌렀을 때 창을 앞으로 가져온다. */
      focus: () => ipcRenderer.send('navi:focus'),
      /** 사이트 로그인 금고의 목록(비밀번호·아이디 일부 가림) — 내 데이터 금고(PDV) 화면이 사이트 목록을 보여 줄 때 쓴다. 비밀번호는 주지 않는다. */
      vaultList: () => ipcRenderer.invoke('vault:list'),
      /** 나비웹 로그인 토큰을 앱에 알린다(메모리에만 두며 디스크에 쓰지 않는다) — 다른 기기와 금고를 맞출 때 서버 인증에 쓴다. */
      /** 사이트 로그인 정보 관리 창(중심 기기·백업 설정 포함)을 연다. */
      openVault: () => { try { ipcRenderer.send('vault:open'); } catch (e) { /* 무시 */ } },
      setSession: (token) => { try { ipcRenderer.send('vault:session', String(token || '')); } catch (e) { /* 무시 */ } },
    }));
  }
} catch (e) { /* 알리지 못해도 사이트는 그대로 동작한다 */ }

/* 내장 도우미 다리: 확장의 bridge.js 를 그대로 격리된 환경에 넣는다(최상위 문서만). 화면은 확장이 있을 때와 똑같이 postMessage 로 묻고 맡긴다. */
try {
  if (window.top === window && isSiteUrl(location.href)) {
    const listeners = [];
    contextBridge.exposeInIsolatedWorld(WORLD, 'naviHost', {
      send: (m) => ipcRenderer.invoke('helper:bridge', m),
      onMessage: (cb) => { listeners.push(cb); },
    });
    ipcRenderer.on('helper:deliver', (e, rid, msg) => {
      if (!listeners.length) { ipcRenderer.send('helper:reply', rid, { __noReceiver: true }); return; }
      let done = false, wait = false;
      const send = (r) => { if (!done) { done = true; ipcRenderer.send('helper:reply', rid, r === undefined ? null : r); } };
      for (const f of listeners) { try { if (f(msg, { id: 'naviweb-desktop-helper' }, send) === true) wait = true; } catch (x) { /* 이 처리기만 건너뜀 */ } }
      if (!wait && !done) send(null);
    });
    const install = () => {
      const src = ipcRenderer.sendSync('helper:bridge-src'), ver = ipcRenderer.sendSync('helper:version');
      if (!src) return;
      const stub = 'globalThis.chrome={runtime:{id:"naviweb-desktop-helper",getManifest:()=>({version:' + JSON.stringify(String(ver)) + '}),sendMessage:(m)=>naviHost.send(m),onMessage:{addListener:(f)=>naviHost.onMessage(f)}}};';
      webFrame.executeJavaScriptInIsolatedWorld(WORLD, [{ code: stub + src }]).catch(() => { /* 다리를 못 넣어도 사이트는 동작한다 */ });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install, { once: true }); else install();
  }
} catch (e) { /* 도우미 다리 실패는 사이트에 영향 없다 */ }
