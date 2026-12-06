/* 나비웹 데스크톱 — 사이트 로그인 금고의 PDV 동기화: 클라우드를 거치는 암호화된 변경 기록 (2026-12-06, 0.5.0)
 *
 * 규약(폰 앱도 같은 규약을 따른다 — 문서: hondi 저장소 docs/pdv-change-log-protocol.html):
 *  · 어느 기기든 PDV 를 바꾸면 변경 1건을 암호화해 클라우드(/pdv/backup/append)에 "먼저" 추가한다. 서버가 순서 번호(seq)를 매긴다.
 *  · 다른 기기는 자기가 반영한 마지막 번호 이후(/pdv/backup/since)를 받아 복호화하고 번호 순서대로 반영한다. 기기가 꺼져 있었으면 켜질 때 따라잡는다.
 *  · 같은 변경을 두 번 받아도 같은 결과여야 하므로 변경마다 cid(무작위 id)를 두고 이미 반영한 cid 는 건너뛴다.
 *  · 같은 항목을 두 기기가 같은 기준(rev)에서 따로 고치면 서버 순서상 나중 것이 이기고, 덮인 값은 항목의 history 에 남기며 conflict 로 표시한다.
 *  · 변경 기록이 길어지면 스냅샷(전체 상태, pdv/lsnap-<번호>.bin)을 만들고 그보다 오래된 기록을 지운다(가장 높은 번호는 서버가 지우지 못하게 한다).
 *  · 서버는 암호문과 크기·시각만 본다. 열쇠(DEK)는 복구 암호로 감싼 헤더(pdv/header.json)에 있고 이 PC 에는 OS 보안 저장소로 감싼 사본만 둔다.
 *  · 번호가 건너뛰어 있으면(서버가 기록을 숨겼을 가능성) 경고로 남긴다. 중심(원본) 기기는 스냅샷·정리를 맡는다(기본 폰, 사용자가 바꿀 수 있다).
 * 암호 형식은 pdv/backup.js(폰·PC 공용 백업 형식)를 그대로 쓴다. */
'use strict';
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const CENTERS = { phone: '폰', tablet: '태블릿', pc: '이 PC', cloud: '클라우드' };
const DEFAULT_CENTER = 'phone';
const CENTER_KEY = 'pdv/center.json';
const LOG_AAD = 'pdv/slog', SNAP_AAD = 'pdv/lsnap';
const SNAP_RE = /^pdv\/lsnap-(\d{10})\.bin$/;
const LOG_RE = /^pdv\/slog-(\d{10})-([a-f0-9]{8,32})\.bin$/;
const APPLIED_KEEP = 3000, SNAP_EVERY = 200, SNAP_FORCE = 1000;
const enc = new TextEncoder(), dec = new TextDecoder();
const pad10 = (n) => String(n).padStart(10, '0');
const cidNew = () => crypto.randomBytes(8).toString('hex');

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
    append: async (bytes, nonce) => call('append', { nonce, data: b64(bytes) }),
    since: async (seq) => { const j = await call('since', { seq }); return { head: j.head, more: !!j.more, entries: j.entries.map((e) => ({ seq: e.seq, name: e.name, bytes: unb64(e.data) })) }; },
  };
}

/** deps: { vault, adapter, device, kind('pc'), state:{get(),set(o)}, keystore:{save(b64)|load()|clear()}, now } */
function createSync(deps) {
  const { vault, adapter, device, state, keystore } = deps;
  const kind = deps.kind || 'pc';
  const now = deps.now || (() => Date.now());
  let B = null, dek = null;
  const lib = async () => B || (B = await import(pathToFileURL(path.join(__dirname, '..', 'pdv', 'backup.js')).href));
  const cache = () => state.get() || {};
  const patch = (o) => state.set({ ...cache(), ...o });
  async function loadDek() {
    if (dek) return dek;
    const saved = keystore && keystore.load(); if (!saved) return null;
    try { dek = await globalThis.crypto.subtle.importKey('raw', Buffer.from(saved, 'base64'), 'AES-GCM', false, ['encrypt', 'decrypt']); } catch (e) { dek = null; }
    return dek;
  }
  async function remember(r) { dek = r.dek; if (keystore) { try { keystore.save(Buffer.from(r.rawDek).toString('base64')); } catch (e) { /* 못 두면 다음에 복구 암호를 다시 묻는다 */ } } }
  async function readHeader() { try { return JSON.parse(dec.decode(await adapter.get((await lib()).HEADER_KEY))); } catch (e) { if (e && (e.status === 404 || e.code === 'NOT_FOUND')) return null; throw e; } }
  const need = async () => { const k = await loadDek(); if (!k) throw Object.assign(new Error('복구 암호를 먼저 입력해 주세요.'), { code: 'LOCKED' }); return k; };

  const api = {
    CENTERS,
    async ready() { await loadDek(); },
    center() { const c = cache().center; return CENTERS[c] ? c : DEFAULT_CENTER; },
    status() { const c = cache(); return { center: this.center(), centerLabel: CENTERS[this.center()], unlocked: !!dek || !!(keystore && keystore.load()), hasSavedKey: !!(keystore && keystore.load()), lastSyncAt: c.lastSyncAt || 0, lastError: c.lastError || '', warn: c.warn || '', pending: Object.keys(c.dirty || {}).length, cursor: c.cursor || 0, device }; },
    /** 금고가 바뀌었다는 알림(금고의 onChange) — 올릴 목록에 적어 둔다. 비밀번호는 여기에 두지 않고(id 만), 올릴 때 금고에서 읽는다. */
    markDirty(ev) { if (!ev || !ev.id) return; const c = cache(), d = { ...(c.dirty || {}) }; d[ev.id] = { op: ev.op, host: ev.host, cid: cidNew() }; patch({ dirty: d }); },
    async setCenter(c) {
      if (!CENTERS[c]) throw new Error('알 수 없는 중심 기기입니다.');
      patch({ center: c, centerAt: now() });
      try { await adapter.put(CENTER_KEY, enc.encode(JSON.stringify({ center: c, by: device, at: now() }))); } catch (e) { if (!e || e.code !== 'LOGIN_REQUIRED') throw e; }
      return this.status();
    },
    async pullCenter() {
      let o; try { o = JSON.parse(dec.decode(await adapter.get(CENTER_KEY))); } catch (e) { return null; }
      if (o && CENTERS[o.center] && (o.at || 0) > (cache().centerAt || 0)) patch({ center: o.center, centerAt: o.at });
      return this.center();
    },
    /** 복구 암호를 처음 정한다(첫 기기) 또는 풀어 이 PC 에서 쓰게 한다(다른 기기). */
    async unlock(phrase, confirm) {
      const L = await lib(), header = await readHeader();
      if (!header) {
        const c = L.checkPhrase(phrase); if (!c.ok) throw new Error(c.reason);
        if (confirm !== undefined && confirm !== phrase) throw new Error('복구 암호 확인이 일치하지 않습니다.');
        const r = await L.initBackup(adapter, phrase); await remember(r);
        // 처음 시작: 이 PC 의 기존 항목을 모두 올릴 목록에 넣는다
        const d = { ...(cache().dirty || {}) }; for (const r2 of vault.exportAll().records) d[r2.id] = { op: 'put', cid: cidNew() }; patch({ dirty: d, cursor: 0 });
        return { created: true };
      }
      const r = await L.unlockDek(header, phrase); await remember(r);
      if (!cache().cursor) { const d = { ...(cache().dirty || {}) }; for (const r2 of vault.exportAll().records) if (!d[r2.id]) d[r2.id] = { op: 'put', cid: cidNew() }; patch({ dirty: d }); }   // 새 기기에 이미 있던 항목도 올린다(같은 id 가 아니므로 합쳐진다)
      return { created: false };
    },
    /** 올릴 변경을 클라우드에 추가한다(서버가 번호를 매긴다) */
    async flush() {
      const k = await need(), L = await lib(); let n = 0;
      for (const [id, d] of Object.entries(cache().dirty || {})) {
        let c;
        if (d.op === 'kp' || d.op === 'kpdel') c = { op: d.op, host: d.host };
        else if (d.op === 'del') c = { op: 'del', id, rev: 0 };
        else { const rec = vault.exportRecord(id); if (!rec) c = { op: 'del', id, rev: 0 }; else c = { op: 'put', id, rec }; }
        const body = await L.encryptObject(k, LOG_AAD, { v: 2, cid: d.cid, dev: device, kind, at: now(), ...c });
        const r = await adapter.append(body, d.cid);
        const cs = cache(), dd = { ...(cs.dirty || {}) }; if (dd[id] && dd[id].cid === d.cid) delete dd[id];   // 보내는 사이 다시 바뀌었으면 남긴다
        patch({ dirty: dd, applied: [...(cs.applied || []), d.cid].slice(-APPLIED_KEEP) });
        n++; void r;
      }
      return { pushed: n };
    },
    /** 다른 기기들의 변경을 받아 번호 순서로 반영한다 */
    async pull() {
      const k = await need(), L = await lib(); const out = { added: 0, updated: 0, conflict: 0, removed: 0 };
      let cs = cache(), cursor = cs.cursor || 0, warn = '';
      const applied = new Set(cs.applied || []); const dirty = () => new Set(Object.keys(cache().dirty || {}));
      const bump = (r) => { if (out[r] !== undefined) out[r]++; };
      const loadSnapshot = async () => {
        const names = (await adapter.list('pdv/lsnap-')).filter((n) => SNAP_RE.test(n)).sort(); if (!names.length) return false;
        const last = names[names.length - 1], upto = Number(SNAP_RE.exec(last)[1]);
        if (upto <= cursor) return false;
        const snap = await L.decryptObject(k, SNAP_AAD, await adapter.get(last));
        out.added += vault.applySnapshot(snap, dirty()); cursor = upto; patch({ cursor }); return true;
      };
      if (!cursor) await loadSnapshot();
      for (let guard = 0; guard < 200; guard++) {
        const r = await adapter.since(cursor);
        const seqs = [...new Set(r.entries.map((e) => e.seq))].sort((a, b) => a - b);
        if (seqs.length && seqs[0] > cursor + 1) {   // 기록이 정리된 구간 — 스냅샷으로 따라잡고 다시 받는다
          if (await loadSnapshot()) continue;
          warn = '변경 기록 일부가 건너뛰어졌습니다(번호 ' + (cursor + 1) + '~' + (seqs[0] - 1) + ').';
        }
        for (let i = 1; i < seqs.length; i++) if (seqs[i] !== seqs[i - 1] + 1) warn = '변경 기록 번호가 건너뛰어졌습니다(' + (seqs[i - 1] + 1) + '~' + (seqs[i] - 1) + ').';
        for (const e of r.entries) {
          let c = null; try { c = await L.decryptObject(k, LOG_AAD, e.bytes); } catch (x) { warn = '풀 수 없는 변경 기록이 있습니다(번호 ' + e.seq + ').'; }
          if (c && c.cid && !applied.has(c.cid)) {
            applied.add(c.cid);
            const mine = c.op === 'kp' || c.op === 'kpdel' ? dirty().has('kp:' + c.host) : dirty().has(c.id);
            if (!mine) bump(vault.applyChange(c));   // 이 PC 에서 아직 못 올린 같은 항목은 건드리지 않는다(곧 올라가면서 나중 번호로 이긴다)
          }
          cursor = Math.max(cursor, e.seq);
        }
        patch({ cursor, applied: [...applied].slice(-APPLIED_KEEP) });
        if (!r.more) break;
      }
      if (warn) patch({ warn });
      return out;
    },
    /** 기록이 길어지면 스냅샷을 만들고 오래된 기록을 지운다 — 중심 기기가 맡는다(기록이 너무 많으면 누구든) */
    async compact() {
      const k = await need(), L = await lib();
      const names = await adapter.list('pdv/slog-'); const logs = names.map((n) => LOG_RE.exec(n)).filter(Boolean).map((m) => ({ seq: Number(m[1]), name: m[0] }));
      const snaps = (await adapter.list('pdv/lsnap-')).filter((n) => SNAP_RE.test(n)).sort(); const lastSnap = snaps.length ? Number(SNAP_RE.exec(snaps[snaps.length - 1])[1]) : 0;
      const since = logs.filter((l) => l.seq > lastSnap).length;
      const mine = this.center() === kind || (this.center() === 'pc' && kind === 'pc');
      if (!(mine ? since >= SNAP_EVERY : since >= SNAP_FORCE)) return { compacted: false };
      const upto = cache().cursor || 0; if (!upto || upto <= lastSnap) return { compacted: false };
      const all = vault.exportAll();
      await adapter.put(`pdv/lsnap-${pad10(upto)}.bin`, await L.encryptObject(k, SNAP_AAD, { v: 2, upto, dev: device, at: now(), records: all.records, tombs: all.tombs, keypad: all.keypad }));
      for (const old of snaps.slice(0, Math.max(0, snaps.length - 1))) { try { await adapter.remove(old); } catch (e) { /* 다음에 */ } }
      let removed = 0; for (const l of logs) if (l.seq < upto) { try { await adapter.remove(l.name); removed++; } catch (e) { /* 가장 높은 번호는 서버가 거절 */ } }
      return { compacted: true, upto, removed };
    },
    async sync() {
      try {
        patch({ warn: '' }); await this.pullCenter(); const a = await this.pull(); const p = await this.flush(); const b = await this.pull();   // 올리고 나서 한 번 더 받아 번호 순서를 맞춘다
        let comp = { compacted: false }; try { comp = await this.compact(); } catch (e) { /* 정리는 못 해도 동기화는 성공 */ }
        patch({ lastSyncAt: now(), lastError: '' });
        return { added: a.added + b.added, updated: a.updated + b.updated, conflict: a.conflict + b.conflict, removed: a.removed + b.removed, pushed: p.pushed, compacted: comp.compacted };
      } catch (e) { patch({ lastError: String(e && e.message || e).slice(0, 160) }); throw e; }
    },
    lock() { dek = null; if (keystore) keystore.clear(); },
  };
  return api;
}
module.exports = { CENTERS, DEFAULT_CENTER, makeAdapter, createSync };
