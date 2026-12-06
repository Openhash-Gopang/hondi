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
function createVault(io) {
  const load = () => { const o = io.read(); return o && Array.isArray(o.items) ? o : { v: 1, items: [], ignored: [] }; };
  const save = (o) => io.write(o);
  const pub = (r) => ({ id: r.id, host: r.host, label: r.label, loginUrl: r.loginUrl, method: r.method, methodLabel: METHODS[r.method] || METHODS.other, username: r.username, hasSecret: !!r.secret, updatedAt: r.updatedAt, lastUsed: r.lastUsed || 0, noAsk: !!r.noAsk });
  return {
    METHODS,
    canStorePasswords: () => !!io.canEncrypt(),
    list() { return load().items.map(pub).sort((a, b) => a.host.localeCompare(b.host) || a.username.localeCompare(b.username)); },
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
      save(o); return { ok: true, id: r.id, created: isNew };
    },
    remove(id) { const o = load(), n = o.items.length; o.items = o.items.filter((x) => x.id !== id); save(o); return { ok: o.items.length < n }; },
    /** 같은 사이트·아이디의 비밀번호가 지금 값과 같은가 — 로그인 때 바뀐 비밀번호를 알아채는 데 쓴다. */
    sameSecret(host, username, password) { const r = load().items.find((x) => x.host === host && x.username === username && x.secret); if (!r) return null; try { return io.dec(r.secret) === password; } catch (e) { return false; } },
    find(host, username) { const r = load().items.find((x) => x.host === host && x.username === username && x.method === 'password'); return r ? pub(r) : null; },
    /** 앱 안에서 입력칸에 채울 때만 부른다. 값은 호출한 쪽이 곧바로 쓰고 버린다. */
    secretFor(id) { const r = load().items.find((x) => x.id === id); if (!r || !r.secret) return null; try { return { username: r.username, password: io.dec(r.secret) }; } catch (e) { return null; } },
    /** "이 사이트는 저장을 묻지 않기" */
    isIgnored(host) { return (load().ignored || []).includes(host); },
    ignore(host) { const o = load(); o.ignored = [...new Set([...(o.ignored || []), host])].slice(-200); save(o); },
    touch(id) { const o = load(), r = o.items.find((x) => x.id === id); if (r) { r.lastUsed = io.now(); save(o); } },
  };
}
module.exports = { createVault, METHODS, hostOf, hostMatches, maskId };
