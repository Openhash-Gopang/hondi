// 과제 동기화 서버 측 (2026-11-29) — 임시 개인 전용 공간 = L1 PocketBase `pdv_backups`
//
// 크롬 프로필(기기)마다 자기 상태 하나만 쓴다(pdv/tsync-<기기>.bin). 서로의 객체를 덮어쓰지 않으므로 버전 충돌이 없고,
// 합치기는 화면(mail 저장소 task-sync.js)이 한다. 서버는 합치지 않는다.
//
// 암호화: Worker 비밀값 TASK_SYNC_KEY 에서 계정(guid)별 AES-256-GCM 키를 만든다. L1 에는 암호문만 남는다.
//   사용자가 문구를 입력하지 않는 방식(주피터 선택, 2026-11-29)이므로 종단간 암호화가 아니다 —
//   Worker 를 운영하는 쪽과 유효한 로그인 토큰을 가진 쪽은 내용을 볼 수 있다.
//
// 인증: 전화번호 인증 로그인(phone_verify_token)만. 계정(guid)은 서버가 토큰에서 정하며 본문의 guid 는 쓰지 않는다.

import { GUID_RE, MAX_OBJECT_B64 } from './pdv-backup-handler.js';

export const SYNC_PREFIX = 'pdv/tsync-';
export const DEVICE_RE = /^[a-z0-9]{12,40}$/;
export const MAX_DEVICES = 30;
export const MAX_STATE_CHARS = 3_000_000;   // JSON 글자 수. 한글(UTF-8 3바이트)이어도 base64 뒤 L1 한도(8,000,000)를 넘지 않게 저장 직전에 한 번 더 본다.
export const MIN_KEY_CHARS = 32;

const enc = new TextEncoder(), dec = new TextDecoder();
const err = (status, code, message) => ({ status, json: { ok: false, code, message } });
const ok = (extra) => ({ status: 200, json: { ok: true, ...extra } });
const nameOf = (device) => `${SYNC_PREFIX}${device}.bin`;
const deviceOf = (name) => { const m = /^pdv\/tsync-([a-z0-9]{12,40})\.bin$/.exec(name); return m ? m[1] : ''; };

function toB64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(s) { const bin = atob(s); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; }

async function hkdfBits(secret, info) {
  const ikm = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('navi-task-sync-v1'), info: enc.encode(info) }, ikm, 256);
}
async function keyFor(secret, guid) {
  return crypto.subtle.importKey('raw', await hkdfBits(secret, `data:${guid}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** 화면이 "다른 계정의 자료"를 섞지 않도록 비교하는 표시. guid 자체는 내보내지 않는다. */
export async function accountTag(secret, guid) {
  return [...new Uint8Array(await hkdfBits(secret, `tag:${guid}`))].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function seal(secret, guid, name, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`${guid}|${name}`) }, await keyFor(secret, guid), enc.encode(text)));
  const out = new Uint8Array(1 + 12 + ct.length);
  out[0] = 1; out.set(iv, 1); out.set(ct, 13);
  return toB64(out);
}
export async function open(secret, guid, name, data) {
  const u8 = fromB64(data);
  if (u8[0] !== 1 || u8.length < 30) throw new Error('알 수 없는 형식');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(1, 13), additionalData: enc.encode(`${guid}|${name}`) }, await keyFor(secret, guid), u8.slice(13));
  return dec.decode(pt);
}

export function makeTaskSyncServer({ auth, store, secret, now = () => Date.now() }) {
  if (typeof auth !== 'function' || !store) throw new Error('makeTaskSyncServer: auth, store 필요');

  async function gate(body) {
    if (!body || typeof body !== 'object') return { e: err(400, 'INVALID_JSON', 'JSON body 필수') };
    if (!body.phone_verify_token) return { e: err(400, 'LOGIN_REQUIRED', '전화번호 로그인이 필요합니다.') };
    const a = await auth({ phone_verify_token: body.phone_verify_token });
    if (!a.ok) return { e: err(a.status || 401, a.code || 'AUTH_REQUIRED', a.message || '본인 인증이 필요합니다') };
    if (!GUID_RE.test(String(a.guid))) return { e: err(400, 'BAD_GUID', 'guid 형식 오류') };
    const key = String(secret || '').trim();
    if (key.length < MIN_KEY_CHARS) return { e: err(503, 'SYNC_KEY_NOT_SET', '과제 동기화 암호화 키가 서버에 설정되지 않았습니다.') };
    return { guid: String(a.guid), key };
  }

  return {
    /** body.known = { 기기: ts } — 이미 가진 것과 시각이 같으면 내용을 다시 보내지 않는다. */
    async pull(body) {
      const g = await gate(body); if (g.e) return g.e;
      const known = body.known && typeof body.known === 'object' ? body.known : {};
      const metas = (await store.listMeta(g.guid, SYNC_PREFIX)).filter((m) => deviceOf(m.name)).sort((a, b) => b.ts - a.ts).slice(0, MAX_DEVICES);
      const devices = [];
      for (const m of metas) {
        const id = deviceOf(m.name);
        if (Number(known[id]) === m.ts) { devices.push({ id, ts: m.ts, unchanged: true }); continue; }
        const row = await store.get(g.guid, m.name);
        if (!row) continue;
        try { devices.push({ id, ts: m.ts, state: JSON.parse(await open(g.key, g.guid, m.name, row.data)) }); }
        catch { devices.push({ id, ts: m.ts, unreadable: true }); }
      }
      return ok({ account: await accountTag(g.key, g.guid), devices });
    },
    async push(body) {
      const g = await gate(body); if (g.e) return g.e;
      const device = String(body.device || '');
      if (!DEVICE_RE.test(device)) return err(400, 'BAD_DEVICE', '기기 표시 형식 오류');
      const s = body.state;
      if (!s || typeof s !== 'object' || Array.isArray(s) || s.v !== 1) return err(400, 'BAD_STATE', '동기화 자료 형식 오류');
      const text = JSON.stringify(s);
      if (text.length > MAX_STATE_CHARS) return err(413, 'TOO_LARGE', '과제 자료가 동기화 한도를 넘었습니다.');
      const account = await accountTag(g.key, g.guid);
      if (body.account && body.account !== account) return err(409, 'ACCOUNT_MISMATCH', '다른 계정의 자료입니다.');
      const name = nameOf(device);
      const data = await seal(g.key, g.guid, name, text);
      if (data.length > MAX_OBJECT_B64) return err(413, 'TOO_LARGE', '과제 자료가 동기화 한도를 넘었습니다.');
      // 기기 수 한도: 오래 쓰지 않은 것부터 지운다. 화면은 올리기 전에 항상 내려받아 합치므로 그 내용은 이 기기의 상태에 들어 있다.
      const metas = (await store.listMeta(g.guid, SYNC_PREFIX)).filter((m) => deviceOf(m.name));
      if (!metas.some((m) => m.name === name) && metas.length >= MAX_DEVICES) {
        for (const old of metas.sort((a, b) => a.ts - b.ts).slice(0, metas.length - MAX_DEVICES + 1)) await store.remove(g.guid, old.name);
      }
      const ts = now();
      await store.put(g.guid, name, { data, size: data.length, ts });
      return ok({ ts, account });
    },
    /** 서버 사본 전부 삭제 */
    async erase(body) {
      const g = await gate(body); if (g.e) return g.e;
      const metas = (await store.listMeta(g.guid, SYNC_PREFIX)).filter((m) => deviceOf(m.name));
      for (const m of metas) await store.remove(g.guid, m.name);
      return ok({ removed: metas.length });
    },
  };
}
