/* 나비웹 데스크톱 — 웹 페이지에 알리는 최소한의 정보. 나비웹 사이트에서만 노출한다(다른 주소에는 아무것도 주지 않는다). */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const { isSiteUrl, appInfo } = require('./config.js');

try {
  if (isSiteUrl(location.href)) {
    const info = ipcRenderer.sendSync('navi:info');
    contextBridge.exposeInMainWorld('naviwebDesktop', Object.freeze({
      ...appInfo(info.version, info.platform),
      /** 이 PC 가 내 PC 로 쓰이는지(공용 PC 로 정하면 false) — 기밀 정보 백업 여부를 정할 때 쓴다. */
      ownPc: !!info.ownPc,
      /** 알림을 눌렀을 때 창을 앞으로 가져온다. */
      focus: () => ipcRenderer.send('navi:focus'),
    }));
  }
} catch (e) { /* 알리지 못해도 사이트는 그대로 동작한다 */ }
