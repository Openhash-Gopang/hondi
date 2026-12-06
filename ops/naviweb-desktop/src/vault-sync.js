/* 나비웹 데스크톱 — 사이트 로그인 금고의 PDV 중심 기기·백업 동기화 (2026-12-06)
 *
 * 정한 방식(사용자 결정):
 *  · PDV 의 중심(원본) 기기는 기본이 폰이다. 사용자가 태블릿·이 PC·클라우드 중 하나로 바꿀 수 있고, 나머지 기기는 백업 용도다.
 *  · 비밀번호까지 포함해 복제하되 암호화한 채로만 클라우드(기본 L1 PocketBase, /pdv/backup)에 둔다. 서버는 암호문만 본다.
 *  · 열쇠(DEK)는 사용자가 정한 복구 암호(12자 이상)로 감싸 헤더(pdv/header.json)에 두고, 이 PC 에는 OS 보안 저장소로 감싼 사본만 둔다.
 *    새 기기는 복구 암호로 열쇠를 푼다. 복구 암호는 서버로 보내지도 저장하지도 않는다.
 *  · 기기마다 자기 꾸러미(pdv/sitelogin-<기기>.bin)만 쓴다(서로 덮어쓰지 않는다). 읽을 때 모두 합친다 —
 *    같은 항목은 더 나중에 바뀐 쪽이 이기고(삭제 표시 포함), 시각이 같으면 중심 기기의 것이 이긴다.
 * 형식은 pdv/backup.js(폰·PC 공용 백업 형식)를 그대로 쓴다. */
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');

const CENTERS = { phone: '폰', tablet: '태블릿', pc: '이 PC', cloud: '클라우드' };
const DEFAULT_CENTER = 'phone';
const CENTER_KEY = 'pdv/center.json';
const bundleKey = (device) => `pdv/sitelogin-${device}.bin`;
const BUNDLE_RE = /^pdv\/sitelogin-([a-z0-9]{8,40})\.bin$/;
const enc = new TextEncoder(), dec = new TextDecoder();

/** 여러 기기의 꾸러미를 합친다. bundles: [{device, kind, records, tombs, keypad}], 반환: {records, tombs, keypad}
 *  규칙: 항목(id)별로 updatedAt 이 가장 큰 것, 같으면 중심 기기(center 와 kind 가 같은 꾸러미)의 것. 삭제 표시(at)가 항목의 updatedAt 이상이면 삭제. */
function mergeBundles(bundles, center) {
  const best = new Map(), tomb = new Map(), keypad = new Set();
  const rank = (b) => (b.kind === center ? 1 : 0);
  for (const b of bundles) {
    for (const r of b.records || []) {
      if (!r || !r.id) continue;
      const cur = best.get(r.id);
      if (!cur || (r.updatedAt || 0) > (cur.r.updatedAt || 0) || ((r.updatedAt || 0) === (cur.r.updatedAt || 0) && rank(b) > cur.rank)) best.set(r.id, { r, rank: rank(b) });
    }
    for (const t of b.tombs || []) if (t && t.id && (!tomb.has(t.id) || tomb.get(t.id) < t.at)) tomb.set(t.id, t.at);
    for (const h of b.keypad || []) keypad.add(h);
  }
  const records = [];
  for (const { r } of best.values()) { const at = tomb.get(r.id); if (at !== undefined && at >= (r.updatedAt || 0)) continue; records.push(r); }
  return { records, tombs: [...tomb].map(([id, at]) => ({ id, at })), keypad: [...keypad] };
}

/** /pdv/backup 어댑터 — 나비웹 로그인 토큰으로 인증한다(토큰은 나비웹 화면이 앱에 알려 준 것, 앱을 닫으면 사라진다) */
function makeAdapter({ worker, getToken, fetchImpl }) {
  const f = fetchImpl || ((...a) => globalThis.fetch(...a));
  const b64 = (u8) => Buffer.from(u8).toString('base64'), unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
  async function call(op, fields) {
    const t = getToken(); if (!t) throw Object.assign(new Error('나비웹에 로그인되어 있지 않습니다. 나비웹 화면에서 로그인해 주세요.'), { code: 'LOGIN_REQUIRED' });
    const r = await f(String(worker).replace(/\/$/, '') + '/pdv/backup/' + op, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone_verify_token: t, ...fields }) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || !j.ok) throw Object.assign(new Error((j && j.message) || '저장소 오류 (' + r.status + ')'), { code: (j && j.code) || 'HTTP_' + r.status, status: r.status });
    return j;
  }
  return {
    put: async (k, bytes) => { await call('put', { name: k, data: b64(bytes) }); },
    get: async (k) => unb64((await call('get', { name: k })).data),
    list: async (prefix) => (await call('list', { prefix })).names,
    remove: async (k) => { await call('remove', { name: k }); },
  };
}

/** deps: { vault, adapter, device, kind('pc'), state:{get(),set(o)}, keystore:{save(b64)|load()|clear()}, now } */
function createSync(deps) {
  const { vault, adapter, device, state, keystore } = deps;
  const now = deps.now || (() => Date.now());
  let B = null, dek = null;
  const lib = async () => B || (B = await import(pathToFileURL(path.join(__dirname, '..', 'pdv', 'backup.js')).href));
  const cache = () => state.get() || {};
  async function loadDek() {   // 이 PC 에 감싸 둔 열쇠가 있으면 복구 암호 없이 쓴다
    if (dek) return dek;
    const saved = keystore && keystore.load(); if (!saved) return null;
    try { dek = await globalThis.crypto.subtle.importKey('raw', Buffer.from(saved, 'base64'), 'AES-GCM', false, ['encrypt', 'decrypt']); } catch (e) { dek = null; }
    return dek;
  }
  async function remember(r) { dek = r.dek; if (keystore) { try { keystore.save(Buffer.from(r.rawDek).toString('base64')); } catch (e) { /* 이 PC 에는 못 두면 다음에 복구 암호를 다시 묻는다 */ } } }
  async function readHeader() { try { return JSON.parse(dec.decode(await adapter.get((await lib()).HEADER_KEY))); } catch (e) { if (e && e.status === 404) return null; if (e && e.code === 'NOT_FOUND') return null; throw e; } }
  return {
    CENTERS,
    async ready() { await loadDek(); },
    center() { const c = cache().center; return CENTERS[c] ? c : DEFAULT_CENTER; },
    status() { const c = cache(); return { center: this.center(), centerLabel: CENTERS[this.center()], unlocked: !!dek || !!(keystore && keystore.load()), hasSavedKey: !!(keystore && keystore.load()), lastSyncAt: c.lastSyncAt || 0, lastError: c.lastError || '', device }; },
    /** 중심 기기를 정한다 — 이 PC 의 설정에 두고, 로그인되어 있으면 클라우드에도 알려 다른 기기가 같은 값을 읽게 한다 */
    async setCenter(c) {
      if (!CENTERS[c]) throw new Error('알 수 없는 중심 기기입니다.');
      state.set({ ...cache(), center: c, centerAt: now() });
      try { await adapter.put(CENTER_KEY, enc.encode(JSON.stringify({ center: c, by: device, at: now() }))); } catch (e) { if (!e || e.code !== 'LOGIN_REQUIRED') throw e; }
      return this.status();
    },
    /** 클라우드에 적힌 중심 기기가 더 최근이면 따른다 */
    async pullCenter() {
      let o; try { o = JSON.parse(dec.decode(await adapter.get(CENTER_KEY))); } catch (e) { return null; }
      if (o && CENTERS[o.center] && (o.at || 0) > (cache().centerAt || 0)) state.set({ ...cache(), center: o.center, centerAt: o.at });
      return this.center();
    },
    /** 복구 암호를 처음 정한다(첫 기기) 또는 풀어 이 PC 에서 쓰게 한다(다른 기기). */
    async unlock(phrase, confirm) {
      const L = await lib(), header = await readHeader();
      if (!header) {
        const c = L.checkPhrase(phrase); if (!c.ok) throw new Error(c.reason);
        if (confirm !== undefined && confirm !== phrase) throw new Error('복구 암호 확인이 일치하지 않습니다.');
        const r = await L.initBackup(adapter, phrase); await remember(r); return { created: true };
      }
      const r = await L.unlockDek(header, phrase); await remember(r); return { created: false };
    },
    /** 이 PC 의 금고를 암호화해 올린다 */
    async push() {
      const k = await loadDek(); if (!k) throw Object.assign(new Error('복구 암호를 먼저 입력해 주세요.'), { code: 'LOCKED' });
      const L = await lib(), all = vault.exportAll();
      const body = await L.encryptObject(k, bundleKey(device), { v: 1, device, kind: 'pc', ts: now(), records: all.records, tombs: all.tombs, keypad: all.keypad });
      await adapter.put(bundleKey(device), body); return { count: all.records.length };
    },
    /** 다른 기기들의 꾸러미를 받아 합친다 */
    async pull() {
      const k = await loadDek(); if (!k) throw Object.assign(new Error('복구 암호를 먼저 입력해 주세요.'), { code: 'LOCKED' });
      const L = await lib(); const names = (await adapter.list('pdv/sitelogin-')).filter((n) => BUNDLE_RE.test(n));
      const bundles = [];
      for (const n of names) { try { bundles.push(await L.decryptObject(k, n, await adapter.get(n))); } catch (e) { /* 풀 수 없는 꾸러미(다른 열쇠)는 건너뜀 */ } }
      const mine = vault.exportAll(); bundles.push({ device: device + '-local', kind: 'pc', records: mine.records, tombs: mine.tombs, keypad: mine.keypad });
      const m = mergeBundles(bundles, this.center());
      return vault.importMerged(m.records, m.tombs, m.keypad);
    },
    async sync() {
      try { await this.pullCenter(); const r = await this.pull(); const p = await this.push(); state.set({ ...cache(), lastSyncAt: now(), lastError: '' }); return { ...r, pushed: p.count }; }
      catch (e) { state.set({ ...cache(), lastError: String(e && e.message || e).slice(0, 160) }); throw e; }
    },
    lock() { dek = null; if (keystore) keystore.clear(); },
  };
}
module.exports = { CENTERS, DEFAULT_CENTER, mergeBundles, makeAdapter, createSync, bundleKey };
