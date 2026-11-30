// 고위험 행위의 사용자 확인: WebAuthn assertion 검증. 질문값(challenge) = 사건 번호.
import { must, sha256, utf8, b64u, unb64u, unhex, concat } from './base.js';
const subtle = globalThis.crypto.subtle;
/** DER ECDSA 서명 → 64바이트 (r‖s) */
export function derToRaw(d) {
  let i = 0;
  const need = c => must(c, 'UV_DER');
  need(d.length >= 8 && d[i++] === 0x30); need(d[i++] === d.length - 2);
  const int = () => {
    need(d[i++] === 0x02); const n = d[i++]; need(n >= 1 && n <= 33 && i + n <= d.length);
    let v = d.slice(i, i + n); i += n;
    need(!(v[0] & 0x80)); if (v[0] === 0 && v.length > 1) { need(v[1] & 0x80); v = v.slice(1); }
    need(v.length <= 32); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o;
  };
  const r = int(), s = int(); need(i === d.length);
  return concat(r, s);
}
const importPasskey = pub => subtle.importKey('spki', unb64u(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
/** 등록할 때 확인: 쓸 수 없는 공개키가 들어가면 계정이 잠긴다 */
export async function checkPasskeyPub(pub) { try { await importPasskey(pub); } catch { must(false, 'BAD_PASSKEY'); } }
export async function verifyUv(uv, eventIdHex, passkeyPubs, rules) {
  must(uv && typeof uv === 'object', 'UV_REQUIRED');
  const ad = unb64u(uv.ad), cdj = unb64u(uv.cdj), sig = derToRaw(unb64u(uv.sig));
  let c; try { c = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(cdj)); } catch { must(false, 'UV_CLIENT_DATA'); }
  must(c && c.type === 'webauthn.get', 'UV_TYPE');
  must(c.challenge === b64u(unhex(eventIdHex)), 'UV_CHALLENGE');
  must(rules.origins.includes(c.origin) && c.crossOrigin !== true, 'UV_ORIGIN');
  must(ad.length >= 37, 'UV_AUTH_DATA');
  const rp = await sha256(utf8(rules.rpId));                    // 도메인은 사건이 아니라 규칙에서 가져온다
  must(rp.every((x, i) => ad[i] === x), 'UV_RPID');
  must((ad[32] & 0x01) && (ad[32] & 0x04), 'UV_NOT_VERIFIED');  // UP + UV
  const signed = concat(ad, await sha256(cdj));
  for (const pub of passkeyPubs) {
    const k = await importPasskey(pub);
    if (await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, sig, signed)) return;
  }
  must(false, 'UV_SIGNATURE');
}
