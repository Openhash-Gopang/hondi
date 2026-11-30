// 공용 기반: 정규화, 해시, 서명. WebCrypto 만 사용 → 브라우저·Worker·Node 에서 같은 코드가 돈다.
const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

export class Reject extends Error { constructor(code, detail) { super(detail ? `${code}: ${detail}` : code); this.code = code; } }
export const must = (cond, code, detail) => { if (!cond) throw new Reject(code, detail); };

// ── 정규화: RFC 8785 의 부분집합 (정수만, 널·불리언·문자열·배열·순수 객체) ──
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const str = s => { must(!LONE_SURROGATE.test(s), 'CANON_STRING'); return JSON.stringify(s); };
export function canon(v, depth = 0) {
  must(depth <= 8, 'CANON_DEPTH');
  if (v === null || v === true || v === false) return String(v);
  if (typeof v === 'string') return str(v);
  if (typeof v === 'number') { must(Number.isSafeInteger(v) && !Object.is(v, -0), 'CANON_NUMBER'); return String(v); }
  if (Array.isArray(v)) { let o = []; for (let i = 0; i < v.length; i++) o.push(canon(v[i], depth + 1)); return '[' + o.join(',') + ']'; }
  must(typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null), 'CANON_TYPE');
  return '{' + Object.keys(v).sort().map(k => { must(k !== '__proto__', 'CANON_KEY'); return str(k) + ':' + canon(v[k], depth + 1); }).join(',') + '}';
}
/** 전송 형식은 정규화 문자열 그 자체여야 한다 (중복 키·공백·다른 표기 거부). */
export function parseWire(text, max = 16384) {
  must(typeof text === 'string' && text.length <= max, 'WIRE_SIZE');
  let o; try { o = JSON.parse(text); } catch { throw new Reject('WIRE_JSON'); }
  must(canon(o) === text, 'WIRE_NOT_CANONICAL');
  return o;
}

// ── 바이트·인코딩 ──
export const utf8 = s => enc.encode(s);
export function concat(...parts) { const n = parts.reduce((a, p) => a + p.length, 0), o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; }
export const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
export function unhex(s) { must(typeof s === 'string' && s.length % 2 === 0 && /^[0-9a-f]*$/.test(s), 'BAD_HEX'); return Uint8Array.from(s.match(/../g) || [], x => parseInt(x, 16)); }
export const b64u = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function unb64u(s) {
  must(typeof s === 'string' && /^[A-Za-z0-9_-]*$/.test(s) && s.length % 4 !== 1, 'BAD_B64');
  const o = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  must(b64u(o) === s, 'BAD_B64');
  return o;
}
export const sha256 = async (...parts) => new Uint8Array(await subtle.digest('SHA-256', concat(...parts)));
export const message = (domain, obj) => concat(utf8(domain), new Uint8Array([0]), utf8(canon(obj)));
export const hashObj = async (domain, obj) => hex(await sha256(message(domain, obj)));

// ── Ed25519 (공개키 = 원시 32바이트의 base64url) ──
const PKCS8 = unhex('302e020100300506032b657004220420');
/** 32바이트 씨앗에서 열쇠 만들기 (복구 코드·시험 벡터용). 일상 기기 열쇠는 generateDeviceKey 를 쓴다. */
export async function keyFromSeed(seed) {
  must(seed.length === 32, 'BAD_SEED');
  const priv = await subtle.importKey('pkcs8', concat(PKCS8, seed), { name: 'Ed25519' }, true, ['sign']);
  const jwk = await subtle.exportKey('jwk', priv);
  return { priv, pub: jwk.x };
}
/** 기기 열쇠: 개인키는 밖으로 꺼낼 수 없다. */
export async function generateDeviceKey() {
  const k = await subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']);
  return { priv: k.privateKey, pub: b64u(new Uint8Array(await subtle.exportKey('raw', k.publicKey))) };
}
export const sign = async (domain, obj, key) => b64u(new Uint8Array(await subtle.sign({ name: 'Ed25519' }, key.priv, message(domain, obj))));

// 구현마다 판정이 갈릴 수 있는 입력은 라이브러리에서 먼저 거부한다: 작은 위수의 점, 정규형이 아닌 y, S ≥ L.
const P = (1n << 255n) - 19n;
const L = (1n << 252n) + 27742317777372353535851937790883648493n;
const le = b => b.reduceRight((a, x) => (a << 8n) | BigInt(x), 0n);
const Y8A = le(unhex('26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05'));
const Y8B = le(unhex('c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a'));
const SMALL_Y = new Set([0n, 1n, P - 1n, Y8A, Y8B]);
function goodPoint(b) { const y = le(b) & ((1n << 255n) - 1n); return y < P && !SMALL_Y.has(y); }
export function goodPublicKey(pub) { try { const b = unb64u(pub); return b.length === 32 && goodPoint(b); } catch { return false; } }
export async function verifySig(domain, obj, sig, pub) {
  try {
    const p = unb64u(pub), s = unb64u(sig);
    if (p.length !== 32 || s.length !== 64 || !goodPoint(p) || !goodPoint(s.slice(0, 32)) || le(s.slice(32)) >= L) return false;
    const k = await subtle.importKey('raw', p, { name: 'Ed25519' }, false, ['verify']);
    return await subtle.verify({ name: 'Ed25519' }, k, s, message(domain, obj));
  } catch { return false; }
}

/** 내용 약속값: SHA-256(구분자 ‖ 32바이트 소금 ‖ 원문). 원문과 소금은 기기에만 둔다. */
export async function commit(content, salt) {
  must(salt instanceof Uint8Array && salt.length === 32, 'BAD_SALT');
  return hex(await sha256(utf8('navi/v2/blob\0'), salt, typeof content === 'string' ? utf8(content) : content));
}
/** PDV 6하원칙 기록: 여섯 항목 전체의 약속값만 사건에 넣는다. */
export async function pdvCommit(sixW, salt) {
  must(canon(Object.keys(sixW).sort()) === canon(['how', 'what', 'when', 'where', 'who', 'why']), 'PDV_6W');
  return commit(canon(sixW), salt);
}

// ── 복구 코드 (128비트 난수) → 복구 열쇠. 서버는 코드를 보지 않는다. ──
export function newRecoveryCode() { return hex(globalThis.crypto.getRandomValues(new Uint8Array(16))); }
export async function recoveryKey(code) {
  const raw = unhex(String(code).replace(/[\s-]/g, '').toLowerCase()); must(raw.length === 16, 'BAD_RECOVERY_CODE');
  return keyFromSeed(await sha256(utf8('navi/v2/recovery\0'), raw));
}
