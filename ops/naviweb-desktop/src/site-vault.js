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
  const changed = () => { try { if (hooks && hooks.onChange) hooks.onChange(); } catch (e) { /* 알림 실패는 무시 */ } };
  const load = () => { const o = io.read(); return o && Array.isArray(o.items) ? o : { v: 1, items: [], ignored: [], keypad: [] }; };
  const save = (o) => io.write(o);
  const pub = (r) => ({ id: r.id, host: r.host, label: r.label, loginUrl: r.loginUrl, method: r.method, methodLabel: METHODS[r.method] || METHODS.other, username: r.username, hasSecret: !!r.secret, updatedAt: r.updatedAt, lastUsed: r.lastUsed || 0, lastLoginAt: r.lastLoginAt || 0, noAsk: !!r.noAsk, keypad: (load().keypad || []).some((h) => hostMatches(h, r.host) || hostMatches(r.host, h)) });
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
      r.updatedAt = io.now();
      save(o); changed(); return { ok: true, id: r.id, created: isNew };
    },
    remove(id) {
      if (String(id).startsWith('kp:')) { const o0 = load(), h = String(id).slice(3), n0 = (o0.keypad || []).length; o0.keypad = (o0.keypad || []).filter((x) => x !== h); save(o0); return { ok: o0.keypad.length < n0 }; }
      const o = load(), n = o.items.length; o.items = o.items.filter((x) => x.id !== id);
      if (o.items.length < n) o.tombs = [...(o.tombs || []).filter((t) => t.id !== id), { id, at: io.now() }].slice(-500);
      save(o); if (o.items.length < n) changed(); return { ok: o.items.length < n }; },
    /** 같은 사이트·아이디의 비밀번호가 지금 값과 같은가 — 로그인 때 바뀐 비밀번호를 알아채는 데 쓴다. */
    sameSecret(host, username, password) { const r = load().items.find((x) => x.host === host && x.username === username && x.secret); if (!r) return null; try { return io.dec(r.secret) === password; } catch (e) { return false; } },
    find(host, username) { const r = load().items.find((x) => x.host === host && x.username === username && x.method === 'password'); return r ? pub(r) : null; },
    /** 앱 안에서 입력칸에 채울 때만 부른다. 값은 호출한 쪽이 곧바로 쓰고 버린다. */
    secretFor(id) { const r = load().items.find((x) => x.id === id); if (!r || !r.secret) return null; try { return { username: r.username, password: io.dec(r.secret) }; } catch (e) { return null; } },
    /** 다른 기기와 맞추기용 — 비밀번호를 복호화한 원본(앱 안에서 암호화해 올릴 때만 쓴다. 나비웹 화면·AI 에는 주지 않는다) */
    exportAll() { const o = load(); return { records: o.items.map((r) => { const { secret, ...rest } = r; let password; if (secret) { try { password = io.dec(secret); } catch (e) { /* 풀 수 없으면 비밀번호 없이 */ } } return password === undefined ? rest : { ...rest, password }; }), tombs: (o.tombs || []).slice(), keypad: (o.keypad || []).slice() }; },
    /** 합쳐진 결과를 반영한다. records: exportAll 꼴, tombs: [{id,at}]. 변경 알림은 보내지 않는다(되풀이 방지). */
    importMerged(records, tombs, keypad) {
      const o = load(); const byId = new Map(o.items.map((r) => [r.id, r]));
      let added = 0, updated = 0, removed = 0;
      for (const t of tombs || []) { const r = byId.get(t.id); if (r && (r.updatedAt || 0) <= t.at) { byId.delete(t.id); removed++; } }
      for (const rec of records || []) {
        if (!rec || !rec.id || !hostOf(rec.host)) continue;
        const cur = byId.get(rec.id); if (cur && (cur.updatedAt || 0) >= (rec.updatedAt || 0)) continue;
        const { password, ...rest } = rec; const n = { ...rest, host: hostOf(rec.host), method: METHODS[rec.method] ? rec.method : 'other', lastUsed: cur ? cur.lastUsed : (rec.lastUsed || 0) };
        if (n.method === 'password' && typeof password === 'string' && password) { if (!io.canEncrypt()) continue; const e = io.enc(clip(password, 200)); if (!e) continue; n.secret = e; } else if (cur && cur.secret && n.method === 'password' && password === undefined) n.secret = cur.secret; else delete n.secret;
        byId.set(n.id, n); cur ? updated++ : added++;
      }
      o.items = [...byId.values()]; o.tombs = [...(o.tombs || []), ...(tombs || [])].reduce((m, t) => (m.some((x) => x.id === t.id && x.at >= t.at) ? m : [...m.filter((x) => x.id !== t.id), t]), []).slice(-500);
      o.keypad = [...new Set([...(o.keypad || []), ...(keypad || []).filter((h) => hostOf(h))])].slice(-300);
      save(o); return { added, updated, removed };
    },
    /** "이 사이트는 저장을 묻지 않기" */
    isIgnored(host) { return (load().ignored || []).includes(host); },
    ignore(host) { const o = load(); o.ignored = [...new Set([...(o.ignored || []), host])].slice(-200); save(o); },
    /** 보안 키패드를 쓰는 사이트로 기록 — 자동 입력이 안 되므로 로그인 승인을 묻지 않고 직접 로그인하도록 안내한다 */
    markKeypad(host) { const o = load(); if (!(o.keypad || []).includes(host)) { o.keypad = [...(o.keypad || []), host].slice(-300); save(o); return true; } return false; },
    isKeypad(host) { return (load().keypad || []).some((h) => hostMatches(h, host) || hostMatches(host, h)); },
    hasRecord(host) { return load().items.some((r) => hostMatches(r.host, host)); },
    /** 로그인된 것을 확인했을 때: 기록이 있으면 마지막 로그인 시각을 갱신하고, 없고 방식을 알면 새로 기록한다 */
    noteLogin(host, method) {
      const o = load(); let r = o.items.find((x) => x.host === host) || o.items.find((x) => hostMatches(x.host, host));
      if (r) { if (!r.lastLoginAt || io.now() - r.lastLoginAt > 300000) { r.lastLoginAt = io.now(); save(o); } return { ok: true, id: r.id, created: false }; }
      if (!METHODS[method]) return { ok: false };
      r = { id: io.id(), host, label: host, method, username: '', loginUrl: '', createdAt: io.now(), updatedAt: io.now(), lastLoginAt: io.now() }; o.items.push(r); save(o); return { ok: true, id: r.id, created: true };
    },
    /** 로그인 상태(세션)를 오래 유지할 사이트 — 비밀번호를 저장하지 않고 직접 로그인하는 방식(인증서·문자·간편·기타)과 보안 키패드 사이트 */
    keepHosts() { const o = load(); return [...new Set([...o.items.filter((r) => r.method !== 'password' || r.keepSession === true).map((r) => r.host), ...(o.keypad || [])])]; },
    touch(id) { const o = load(), r = o.items.find((x) => x.id === id); if (r) { r.lastUsed = io.now(); save(o); } },
  };
}
module.exports = { createVault, METHODS, hostOf, hostMatches, maskId };
