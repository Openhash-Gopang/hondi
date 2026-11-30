/**
 * pdv/pdv-auth.js — PDV 보고(/pdv/report)에 붙이는 로그인 증명 (2026-11-30)
 *
 * 서버는 기록의 주인(who.ipv6)과 증명의 계정이 같은지 확인한다. 가진 증명을 모두 보낸다.
 *  ① 공유 로그인 쿠키 hondi_pvt
 *  ② 지갑 서명으로 받은 토큰(/auth/issue, svc='p2p-signal', 55분 캐시)
 * 증명을 만들지 못해도 보고는 그대로 보낸다(받을지는 서버가 정한다). 서명 창을 띄우지 않는다.
 * 이미 캐시된 옛 모듈과 섞여도 깨지지 않도록 별도 파일로 둔다.
 */
import { PROXY } from '../core/state.js';

const C = { tok: '', exp: 0, guid: '', failUntil: 0, pending: null, pendingGuid: '' };

function readCookie(name) {
  try { const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : ''; } catch { return ''; }
}
function cookieToken() {
  const t = readCookie('hondi_pvt'), e = Number(readCookie('hondi_pvt_exp') || 0);
  return t && (!e || Date.now() < e - 30000) ? t : '';
}
function walletToken(guid) {
  if (C.tok && C.guid === guid && C.exp > Date.now() + 60000) return Promise.resolve(C.tok);
  const w = (typeof window !== 'undefined') ? window.gopangWallet : null;
  // 공용 PC 의 대리 서명(_isSessionProxy)은 서명할 때 팝업이 뜨므로 쓰지 않는다
  if (!w || w._isSessionProxy || !w.publicKeyB64u || typeof w.signPayload !== 'function' || !guid || Date.now() < C.failUntil) return Promise.resolve('');
  if (!C.pending || C.pendingGuid !== guid) {
    const ts = Date.now();
    C.pendingGuid = guid;
    C.pending = Promise.resolve(w.signPayload(`auth-issue:${guid}:${w.publicKeyB64u}:p2p-signal:${ts}`))
      .then((signature) => fetch(`${PROXY}/auth/issue`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guid, pubkey: w.publicKeyB64u, signature, ts, level: 'L0', svc: 'p2p-signal' }),
      }))
      .then((r) => r.json())
      .then((d) => {
        if (!d || !d.token) { C.failUntil = Date.now() + 60000; return ''; }
        C.tok = d.token; C.guid = guid; C.exp = Date.now() + 55 * 60 * 1000; return d.token;
      })
      .catch(() => { C.failUntil = Date.now() + 60000; return ''; })
      .then((t) => { C.pending = null; return t; });
  }
  // 기록이 늦어지지 않게 오래 기다리지 않는다
  return Promise.race([C.pending, new Promise((res) => setTimeout(() => res(''), 2500))]);
}

/** @returns {Promise<{phone_verify_token?: string, gopang_token?: string}>} */
export async function pdvProof(guid) {
  const proof = {};
  const pvt = cookieToken();
  if (pvt) proof.phone_verify_token = pvt;
  try { const wt = await walletToken(guid); if (wt) proof.gopang_token = wt; } catch { /* 증명 없이 보낸다 */ }
  return proof;
}
