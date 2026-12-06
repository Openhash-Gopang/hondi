/* 나비웹 데스크톱 — 로그인 금고 관리 창 preload(이 창은 앱 안의 파일만 연다) */
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('vaultApi', {
  list: () => ipcRenderer.invoke('vault:ui-list'),
  put: (x) => ipcRenderer.invoke('vault:ui-put', x),
  remove: (id) => ipcRenderer.invoke('vault:ui-remove', id),
  syncStatus: () => ipcRenderer.invoke('vault:sync-status'),
  setCenter: (c) => ipcRenderer.invoke('vault:sync-center', c),
  unlock: (p, c) => ipcRenderer.invoke('vault:sync-unlock', p, c),
  syncNow: () => ipcRenderer.invoke('vault:sync-now'),
  lock: () => ipcRenderer.invoke('vault:sync-lock'),
});
