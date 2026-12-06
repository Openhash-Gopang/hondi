/* 나비웹 데스크톱 — 사이트 로그인 정보 금고 (2026-12-06)
 * 사이트마다 다른 아이디·비밀번호·인증 방식을 한곳에 정리해 두고, 사용자가 승인하면 앱이 대신 로그인한다.
 *  · 비밀번호는 OS 보안 저장소(Windows DPAPI 등, Electron safeStorage)로 암호화해 저장한다. 암호화를 쓸 수 없으면 비밀번호는 저장하지 않는다(평문 저장 없음).
 *  · 목록(사이트·아이디·인증 방식·마지막 사용)은 비밀번호 없이 볼 수 있고, 비밀번호는 앱 안에서 입력칸에 채울 때만 꺼낸다 — AI·나비웹 화면에는 주지 않는다.
 * Electron 없이 시험할 수 있게 암호화·파일 접근을 바깥에서 받는다. */
'use strict';

const METHODS = {
  password: '아이디·비밀번호',
  cert: '공동인증서',
  sms: '이동통신 문자 인증',
  simple: '간편인증(카카오·PASS 등)',
  other: '기타',
};
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
/** 입력에서 호스트 이름만 뽑는다("https://nlogin.gov.kr/x" → "nlogin.gov.kr"). 알아볼 수 없으면 ''. */
function hostOf(v) {
  let s = clip(v, 300).trim().toLowerCase(); if (!s) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = 'https://' + s;
  try { const h = new URL(s).hostname; return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h) && h.includes('.') ? h : ''; } catch (e) { return ''; }
}
/** 이 주소(호스트)는 저장된 사이트(호스트)에 해당하는가 — 같거나 그 하위 도메인. */
const hostMatches = (recHost, tabHost) => !!recHost && !!tabHost && (tabHost === recHost || tabHost.endsWith('.' + recHost));
const maskId = (u) => { const s = String(u || ''); return s.length <= 2 ? s[0] + '*' : s.slice(0, 2) + '*'.repeat(Math.min(6, s.length - 2)); };

/** io: { read(): object|null, write(obj), enc(str)->base64|null, dec(base64)->str, canEncrypt(): bool, now(): number, id(): string } */
function createVault(io, hooks) {
  const byId = (o, id) => o.items.find((x) => x.id === id);
  const changed = (ev) => { try { if (hooks && hooks.onChange) hooks.onChange(ev); } catch (e) { /* 알림 실패는 무시 */ } };
  const load = () => { const o = io.read(); return o && Array.isArray(o.items) ? o : { v: 1, items: [], ignored: [], keypad: [] }; };
  const save = (o) => io.write(o);
  const pub = (r) => ({ id: r.id, host: r.host, label: r.label, loginUrl: r.loginUrl, method: r.method, methodLabel: METHODS[r.method] || METHODS.other, username: r.username, hasSecret: !!r.secret, updatedAt: r.updatedAt, lastUsed: r.lastUsed || 0, lastLoginAt: r.lastLoginAt || 0, noAsk: !!r.noAsk, conflict: !!r.conflict, dup: load().items.some((y) => y.id !== r.id && y.host === r.host && y.username === r.username && y.method === r.method), keypad: (load().keypad || []).some((h) => hostMatches(h, r.host) || hostMatches(r.host, h)) });
  return {
    METHODS,
    canStorePasswords: () => !!io.canEncrypt(),
    list() {
      const o = load(), rows = o.items.map(pub);
      /* 기록(아이디·인증 방식)은 없지만 보안 키패드를 쓴다고 알아낸 사이트도 목록에 보인다 */
      (o.keypad || []).forEach((h) => { if (!rows.some((r) => hostMatches(h, r.host) || hostMatches(r.host, h))) rows.push({ id: 'kp:' + h, host: h, label: h, loginUrl: '', method: 'other', methodLabel: '아직 기록 안 됨', username: '', hasSecret: false, updatedAt: 0, lastUsed: 0, lastLoginAt: 0, noAsk: false, keypad: true, auto: true }); });
      return rows.sort((a, b) => a.host.localeCompare(b.host) || a.username.localeCompare(b.username)); },
    /** 이 호스트(탭 주소)에 해당하는 항목들(비밀번호 있는 것 포함, 비밀번호 값은 없음). */
    forHost(tabHost) { return load().items.filter((r) => hostMatches(r.host, tabHost)).map(pub); },
    /** 추가·수정. 같은 사이트·아이디가 있으면 갱신한다. password 가 undefined 면 기존 비밀번호를 유지, ''이면 지운다. */
    put(inp) {
      const host = hostOf(inp && (inp.host || inp.loginUrl)); if (!host) return { ok: false, error: '사이트 주소를 알 수 없습니다.' };
      const method = METHODS[inp.method] ? inp.method : 'password';
      const username = clip(inp.username, 120).trim();
      if (method === 'password' && !username) return { ok: false, error: '아이디를 입력해 주세요.' };
      const o = load();
      let r = inp.id ? o.items.find((x) => x.id === inp.id) : o.items.find((x) => x.host === host && x.username === username && x.method === method);
      const isNew = !r;
      if (isNew) { r = { id: io.id(), host, createdAt: io.now() }; o.items.push(r); }
      if (inp.password !== undefined) {
        if (inp.password === '' || method !== 'password') delete r.secret;
        else {
          if (!io.canEncrypt()) { if (isNew) o.items.pop(); return { ok: false, error: '이 PC에서는 비밀번호를 안전하게 암호화할 수 없어 저장하지 않았습니다.' }; }
          const e = io.enc(clip(inp.password, 200)); if (!e) { if (isNew) o.items.pop(); return { ok: false, error: '비밀번호를 암호화하지 못했습니다.' }; }
          r.secret = e;
        }
      }
      r.host = host; r.method = method; r.username = username; r.label = clip(inp.label, 60).trim() || host;
      r.loginUrl = /^https:\/\//i.test(inp.loginUrl || '') ? clip(inp.loginUrl, 300) : (r.loginUrl || '');
      if (inp.noAsk !== undefined) r.noAsk = !!inp.noAsk;
      r.updatedAt = io.now(); r.rev = (r.rev || 0) + 1; delete r.conflict;
      save(o); changed({ id: r.id, op: 'put' }); return { ok: true, id: r.id, created: isNew };
    },
    remove(id) {
      if (String(id).startsWith('kp:')) { const o0 = load(), h = String(id).slice(3), n0 = (o0.keypad || []).length; o0.keypad = (o0.keypad || []).filter((x) => x !== h); save(o0); if (o0.keypad.length < n0) changed({ id: 'kp:' + h, op: 'kpdel', host: h }); return { ok: o0.keypad.length < n0 }; }
      const o = load(), n = o.items.length; o.items = o.items.filter((x) => x.id !== id);
      const gone = o.items.length < n; const was = gone ? (load().items.find((x) => x.id === id) || {}) : {};
      if (gone) o.tombs = [...(o.tombs || []).filter((t) => t.id !== id), { id, rev: (was.rev || 1) + 1, at: io.now() }].slice(-500);
      save(o); if (gone) changed({ id, op: 'del' }); return { ok: o.items.length < n }; },
    /** 같은 사이트·아이디의 비밀번호가 지금 값과 같은가 — 로그인 때 바뀐 비밀번호를 알아채는 데 쓴다. */
    sameSecret(host, username, password) { const r = load().items.find((x) => x.host === host && x.username === username && x.secret); if (!r) return null; try { return io.dec(r.secret) === password; } catch (e) { return false; } },
    find(host, username) { const r = load().items.find((x) => x.host === host && x.username === username && x.method === 'password'); return r ? pub(r) : null; },
    /** 앱 안에서 입력칸에 채울 때만 부른다. 값은 호출한 쪽이 곧바로 쓰고 버린다. */
    secretFor(id) { const r = load().items.find((x) => x.id === id); if (!r || !r.secret) return null; try { return { username: r.username, password: io.dec(r.secret) }; } catch (e) { return null; } },
    /* ── 다른 기기와 맞추기(변경 기록) ── 복제하는 필드만 내보낸다: 사이트·이름·방식·아이디·비밀번호·로그인 주소·묻지 않기·세션 유지·rev. 마지막 사용·로그인 시각은 기기마다 따로다. */
    /** 항목 1건의 복제용 원본(비밀번호 복호화) — 앱 안에서 암호화해 올릴 때만 쓴다. 나비웹 화면·AI 에는 주지 않는다. */
    exportRecord(id) {
      const r = load().items.find((x) => x.id === id); if (!r) return null;
      const out = { id: r.id, host: r.host, label: r.label, method: r.method, username: r.username, loginUrl: r.loginUrl || '', noAsk: !!r.noAsk, keepSession: r.keepSession === true, createdAt: r.createdAt || 0, updatedAt: r.updatedAt || 0, rev: r.rev || 1 };
      if (r.secret) { try { out.password = io.dec(r.secret); } catch (e) { /* 풀 수 없으면 비밀번호 없이 */ } }
      return out;
    },
    exportAll() { const o = load(); return { records: o.items.map((r) => this.exportRecord(r.id)), tombs: (o.tombs || []).slice(), keypad: (o.keypad || []).slice() }; },
    rev(id) { const r = load().items.find((x) => x.id === id); return r ? (r.rev || 1) : 0; },
    /** 다른 기기의 변경 1건을 반영한다(서버 순서대로 호출). 같은 항목을 두 기기가 같은 기준에서 고쳤으면(충돌) 나중 것을 쓰되 이전 값은 history 에 남기고 conflict 로 표시한다.
     *  반환: 'added'|'updated'|'conflict'|'removed'|'noop'|'skipped'. 변경 알림(changed)은 보내지 않는다 — 되돌아 올리는 일을 막는다. */
    applyChange(c) {
      const o = load();
      if (c.op === 'kp' || c.op === 'kpdel') {
        const h = hostOf(c.host); if (!h) return 'noop'; const has = (o.keypad || []).includes(h);
        if (c.op === 'kp' && !has) { o.keypad = [...(o.keypad || []), h].slice(-300); save(o); return 'added'; }
        if (c.op === 'kpdel' && has) { o.keypad = o.keypad.filter((x) => x !== h); save(o); return 'removed'; }
        return 'noop';
      }
      const cur = byId(o, c.id || (c.rec && c.rec.id));   // 스냅샷 반영은 id 를 rec 안에만 둔다
      if (c.op === 'del') {
        if (!cur) { o.tombs = [...(o.tombs || []).filter((t) => t.id !== c.id), { id: c.id, rev: c.rev || 0, at: io.now() }].slice(-500); save(o); return 'noop'; }
        o.items = o.items.filter((x) => x !== cur); o.tombs = [...(o.tombs || []).filter((t) => t.id !== c.id), { id: c.id, rev: Math.max(cur.rev || 1, c.rev || 0), at: io.now() }].slice(-500); save(o); return 'removed';
      }
      const rec = c.rec; if (c.op !== 'put' || !rec || !rec.id || !hostOf(rec.host)) return 'noop';
      const n = { id: rec.id, host: hostOf(rec.host), label: clip(rec.label, 60) || hostOf(rec.host), method: METHODS[rec.method] ? rec.method : 'other', username: clip(rec.username, 120), loginUrl: /^https:\/\//i.test(rec.loginUrl || '') ? clip(rec.loginUrl, 300) : '', noAsk: !!rec.noAsk, createdAt: rec.createdAt || 0, updatedAt: rec.updatedAt || 0 };
      if (rec.keepSession === true) n.keepSession = true;
      if (n.method === 'password' && typeof rec.password === 'string' && rec.password) { if (!io.canEncrypt()) return 'skipped'; const e = io.enc(clip(rec.password, 200)); if (!e) return 'skipped'; n.secret = e; }
      if (!cur) {
        n.rev = rec.rev || 1; o.items.push(n); o.tombs = (o.tombs || []).filter((t) => t.id !== n.id); save(o); return 'added';
      }
      const clean = (cur.rev || 1) === (rec.rev || 1) - 1;
      if (!clean) {   // 같은 기준에서 따로 고친 경우 — 이전(이 PC 의) 값을 남겨 둔다
        const hist = [{ at: io.now(), rev: cur.rev || 1, host: cur.host, label: cur.label, method: cur.method, username: cur.username, secret: cur.secret || null }, ...(cur.history || [])].slice(0, 3);
        n.history = hist; n.conflict = true;
      } else if (cur.history) n.history = cur.history;

      n.rev = Math.max((cur.rev || 1) + 1, rec.rev || 1); n.lastUsed = cur.lastUsed; n.lastLoginAt = cur.lastLoginAt;
      Object.keys(cur).forEach((k) => { if (!(k in n) && !['secret', 'history', 'conflict', 'keepSession'].includes(k)) n[k] = cur[k]; });
      o.items = o.items.map((x) => (x.id === n.id ? n : x)); save(o); return clean ? 'updated' : 'conflict';
    },
    /** 스냅샷(그 번호까지의 전체 상태)을 반영한다 — 뒤처진 기기가 따라잡을 때 쓰므로 스냅샷에 없는 항목·키패드 기록은 지운다(스냅샷 뒤에 이 PC 가 올렸거나 아직 못 올린 것은 지키려고 protect 로 넘긴다).
     *  protect: Set — 항목 id 또는 'kp:호스트'. 이미 있는 항목은 rev 가 더 큰 쪽만 바꾼다. */
    applySnapshot(snap, protect) {
      const keep = protect instanceof Set ? protect : new Set(protect || []); let n = 0;
      const inSnap = new Set((snap.records || []).map((r) => r && r.id));
      for (const x of load().items.slice()) if (!inSnap.has(x.id) && !keep.has(x.id)) { this.applyChange({ op: 'del', id: x.id, rev: (x.rev || 1) + 1 }); n++; }
      const same = (a, b) => ['host', 'label', 'method', 'username', 'loginUrl', 'noAsk', 'keepSession', 'password'].every((f) => (a[f] === undefined ? '' : a[f]) === (b[f] === undefined ? '' : b[f]));
      for (const rec of snap.records || []) {
        if (!rec || !rec.id || keep.has(rec.id)) continue;
        const cur = load().items.find((x) => x.id === rec.id);
        if (cur && same(this.exportRecord(rec.id) || {}, rec)) continue;   // 내용이 같으면 그대로(rev 는 기기마다 달라질 수 있어 비교하지 않는다 — 스냅샷이 그 번호까지의 진실이다)
        const r = this.applyChange({ op: 'put', id: rec.id, rec: cur ? { ...rec, rev: (cur.rev || 1) + 1 } : rec }); if (r !== 'noop' && r !== 'skipped') n++;
      }
      const kp = new Set(snap.keypad || []);
      for (const h of (load().keypad || []).slice()) if (!kp.has(h) && !keep.has('kp:' + h)) { this.applyChange({ op: 'kpdel', host: h }); n++; }
      for (const h of kp) if (!keep.has('kp:' + h) && this.applyChange({ op: 'kp', host: h }) === 'added') n++;
      return n;
    },
    /** "이 사이트는 저장을 묻지 않기" */
    isIgnored(host) { return (load().ignored || []).includes(host); },
    ignore(host) { const o = load(); o.ignored = [...new Set([...(o.ignored || []), host])].slice(-200); save(o); },
    /** 보안 키패드를 쓰는 사이트로 기록 — 자동 입력이 안 되므로 로그인 승인을 묻지 않고 직접 로그인하도록 안내한다 */
    markKeypad(host) { const o = load(); if (!(o.keypad || []).includes(host)) { o.keypad = [...(o.keypad || []), host].slice(-300); save(o); changed({ id: 'kp:' + host, op: 'kp', host }); return true; } return false; },
    isKeypad(host) { return (load().keypad || []).some((h) => hostMatches(h, host) || hostMatches(host, h)); },
    hasRecord(host) { return load().items.some((r) => hostMatches(r.host, host)); },
    /** 로그인된 것을 확인했을 때: 기록이 있으면 마지막 로그인 시각을 갱신하고, 없고 방식을 알면 새로 기록한다 */
    noteLogin(host, method) {
      const o = load(); let r = o.items.find((x) => x.host === host) || o.items.find((x) => hostMatches(x.host, host));
      if (r) { if (!r.lastLoginAt || io.now() - r.lastLoginAt > 300000) { r.lastLoginAt = io.now(); save(o); } return { ok: true, id: r.id, created: false }; }
      if (!METHODS[method]) return { ok: false };
      r = { id: io.id(), host, label: host, method, username: '', loginUrl: '', createdAt: io.now(), updatedAt: io.now(), lastLoginAt: io.now(), rev: 1 }; o.items.push(r); save(o); changed({ id: r.id, op: 'put' }); return { ok: true, id: r.id, created: true };
    },
    /** 로그인 상태(세션)를 오래 유지할 사이트 — 비밀번호를 저장하지 않고 직접 로그인하는 방식(인증서·문자·간편·기타)과 보안 키패드 사이트 */
    keepHosts() { const o = load(); return [...new Set([...o.items.filter((r) => r.method !== 'password' || r.keepSession === true).map((r) => r.host), ...(o.keypad || [])])]; },
    touch(id) { const o = load(), r = o.items.find((x) => x.id === id); if (r) { r.lastUsed = io.now(); save(o); } },
  };
}
module.exports = { createVault, METHODS, hostOf, hostMatches, maskId };
