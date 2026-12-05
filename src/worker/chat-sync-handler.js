// 폰↔PC 대화 동기화·원격 실행 서버 측 (2026-12-05)
//
// 하는 일 셋:
//  1) 기기 현황(presence): 폰·PC 가 열려 있는 동안 주기적으로 "나 여기 있음"을 알린다. 폰은 켜진 PC 가 있을 때만 지시를 올릴 수 있다.
//  2) 실행 대기열(cmd): 폰에서 한 지시를 PC 가 가져가(claim) 실행하고, 진행·결과·승인 요청을 되돌려 놓는다. 승인은 폰만 한다.
//  3) 대화 기록(log): 기기마다 자기 대화 기록 하나만 쓰고(서로 덮어쓰지 않는다) 다른 기기가 읽어 합친다. 합치기는 화면이 한다.
//
// 저장: L1 PocketBase `pdv_backups` 의 pdv/ccmd2-*·clog2-*·cpres2-*. 저장 전에 task-sync-handler.js 와 같은 방식(계정별 AES-GCM)으로 암호화한다.
// 인증: 전화번호 인증 로그인(phone_verify_token)만. 계정(guid)은 서버가 토큰에서 정하며 본문의 guid 는 쓰지 않는다.
// 안전: 지시는 켜진 PC 가 없으면 아예 받지 않는다(밀어 두었다가 나중에 실행하지 않는다). 대기 10분이 지나면 만료한다.
//       로그인·결제·제출·발급 같은 단계는 PC 가 approval 을 올려 멈추고, 폰에서 승인해야만 이어 간다.

import { GUID_RE } from './pdv-backup-handler.js';
import { seal, open, accountTag, MIN_KEY_CHARS } from './task-sync-handler.js';

export const CMD_PREFIX = 'pdv/ccmd2-';
export const LOG_PREFIX = 'pdv/clog2-';
export const PRES_PREFIX = 'pdv/cpres2-';
export const PHOTO_PREFIX = 'pdv/cpho2-';
export const ID_RE = /^[a-z0-9]{16,32}$/;
export const DEVICE_RE = /^[a-z0-9]{12,40}$/;
export const ENTRY_ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
export const ONLINE_MS = 120_000;          // 이 안에 알린 기기만 "켜져 있음"
export const QUEUE_TTL_MS = 10 * 60_000;   // 대기 중인 지시는 10분 뒤 만료
export const MAX_CMDS = 30;
export const MAX_TEXT = 4000;
export const MAX_NOTES = 20;
export const MAX_DEVICES = 20;
/** 사진 채널(2026-12-06): PC 대화창이 폰 카메라로 찍어 달라고 요청 → 폰이 사용자 조작(촬영 단추)으로 올림 → PC 가 한 번 가져가 대화에 쓴다. 암호화해 두고 10분 뒤 지운다. */
export const PHOTO_TTL_MS = 10 * 60_000;
export const MAX_PHOTOS = 5;
export const MAX_PHOTO_B64 = 900_000;   // 폰이 긴 변 1280px·JPEG 로 줄인 사진(보통 100~300KB)의 base64 상한
const PHOTO_MIME = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1 };
export const MAX_LOG_ENTRIES = 300;
export const MAX_LOG_CHARS = 600_000;
export const MAX_ENTRY_TEXT = 8000;
export const KINDS = { pc: 1, phone: 1 };
/** 기기에 설치된 나비웹 앱 종류(2026-12-06) — 나비웹 화면 맨 위 설치 배너를 계정 단위로 걷는 데 쓴다. 빈 값은 웹 브라우저. */
export const APPS = { desktop: 1, android: 1 };
export const FINAL = { done: 1, failed: 1, cancelled: 1, expired: 1 };
export const APPROVAL_KINDS = { login: 1, payment: 1, submit: 1, issue: 1, other: 1 };
const ROLES = { user: 1, assistant: 1, system: 1, cmd: 1 };

const err = (status, code, message) => ({ status, json: { ok: false, code, message } });
const ok = (extra) => ({ status: 200, json: { ok: true, ...extra } });
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const cmdName = (id) => `${CMD_PREFIX}${id}.bin`;
const logName = (dev) => `${LOG_PREFIX}${dev}.bin`;
const presName = (dev) => `${PRES_PREFIX}${dev}.bin`;
const photoName = (id) => `${PHOTO_PREFIX}${id}.bin`;
const idOf = (name, prefix) => { const m = new RegExp(`^${prefix.replace('/', '\\/')}([a-z0-9]{12,40})\\.bin$`).exec(name); return m ? m[1] : ''; };

function newId() {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return [...b].map((x) => (x % 36).toString(36)).join('');
}

export function makeChatSyncServer({ auth, store, secret, now = () => Date.now() }) {
  if (typeof auth !== 'function' || !store) throw new Error('makeChatSyncServer: auth, store 필요');

  async function gate(body) {
    if (!body || typeof body !== 'object') return { e: err(400, 'INVALID_JSON', 'JSON body 필수') };
    if (!body.phone_verify_token) return { e: err(400, 'LOGIN_REQUIRED', '전화번호 로그인이 필요합니다.') };
    if (body.v !== 2) return { e: err(426, 'CLIENT_OUTDATED', '화면이 예전 것입니다. 새로 고쳐 주십시오.') };
    const a = await auth({ phone_verify_token: body.phone_verify_token });
    if (!a.ok) return { e: err(a.status || 401, a.code || 'AUTH_REQUIRED', a.message || '본인 인증이 필요합니다') };
    if (!GUID_RE.test(String(a.guid))) return { e: err(400, 'BAD_GUID', 'guid 형식 오류') };
    const key = String(secret || '').trim();
    if (key.length < MIN_KEY_CHARS) return { e: err(503, 'SYNC_KEY_NOT_SET', '동기화 암호화 키가 서버에 설정되지 않았습니다.') };
    return { guid: String(a.guid), key };
  }
  async function readJson(g, name) {
    const row = await store.get(g.guid, name);
    if (!row) return null;
    try { return JSON.parse(await open(g.key, g.guid, name, row.data)); } catch { return null; }
  }
  async function writeJson(g, name, obj) {
    const data = await seal(g.key, g.guid, name, JSON.stringify(obj));
    await store.put(g.guid, name, { data, size: data.length, ts: now() });
  }
  const badDevice = (d) => !DEVICE_RE.test(String(d || ''));

  /** 기기 현황: [{id, kind, label, app, ts, online}] */
  async function devices(g) {
    const metas = (await store.listMeta(g.guid, PRES_PREFIX)).slice(0, MAX_DEVICES * 2);
    const t = now(), out = [];
    for (const m of metas) {
      const id = idOf(m.name, PRES_PREFIX); if (!id) continue;
      const p = await readJson(g, m.name); if (!p || !KINDS[p.kind]) continue;
      out.push({ id, kind: p.kind, label: clip(p.label, 40), app: APPS[p.app] ? p.app : '', ts: m.ts, online: t - m.ts <= ONLINE_MS });
    }
    return out.sort((a, b) => b.ts - a.ts);
  }
  const deviceKind = async (g, id) => (await devices(g)).find((d) => d.id === id) || null;

  /** 대기열(최대 MAX_CMDS)에서 since 보다 나중에 바뀐 것만 읽고 만료를 반영한다. 목록 조회 1번 + 바뀐 것만 읽기라 자주 불러도 가볍다. */
  async function loadCmdsSince(g, since = 0) {
    const metas = (await store.listMeta(g.guid, CMD_PREFIX)).slice(0, MAX_CMDS * 2);
    const t = now(), out = [];
    for (const m of metas) {
      if (!(m.ts > since)) continue;
      const c = await readJson(g, m.name); if (!c || !ID_RE.test(String(c.id))) continue;
      if (c.status === 'queued' && t - c.created > QUEUE_TTL_MS) {
        c.status = 'expired'; c.updated = t; c.note = '지시를 가져갈 PC 가 없어 만료되었습니다.';
        await writeJson(g, cmdName(c.id), c);
      }
      out.push(c);
    }
    return { cmds: out.sort((a, b) => b.created - a.created), ids: metas.map((m) => idOf(m.name, CMD_PREFIX)).filter(Boolean), maxTs: metas.reduce((x, m) => Math.max(x, m.ts), 0) };
  }
  const loadCmds = async (g) => (await loadCmdsSince(g, 0)).cmds;
  /** 사진 요청 전부(만료·끝난 지 오래된 것은 지우고 건너뛴다). */
  async function loadPhotos(g) {
    const metas = (await store.listMeta(g.guid, PHOTO_PREFIX)).slice(0, MAX_PHOTOS * 4), t = now(), out = [];
    for (const m of metas) {
      const r = await readJson(g, m.name);
      if (!r || !ID_RE.test(String(r.id)) || t - r.created > PHOTO_TTL_MS) { await store.remove(g.guid, m.name); continue; }
      out.push(r);
    }
    return out.sort((a, b) => b.created - a.created);
  }
  const pubPhoto = (r) => ({ id: r.id, from: r.from, status: r.status, created: r.created, updated: r.updated, note: r.note || '', mime: r.mime || '', size: r.data ? r.data.length : 0 });
  const pub = (c) => ({ id: c.id, text: c.text, from: c.from, target: c.target || '', status: c.status, created: c.created, updated: c.updated,
    claimedBy: c.claimedBy || '', notes: c.notes || [], result: c.result || '', note: c.note || '', approval: c.approval || null });

  return {
    /** 이 기기가 열려 있음을 알린다(폰·PC 모두, 30~60초마다). */
    async presence(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device)) return err(400, 'BAD_DEVICE', '기기 표시 형식 오류');
      if (!KINDS[body.kind]) return err(400, 'BAD_KIND', '기기 종류는 pc 또는 phone 입니다.');
      const metas = await store.listMeta(g.guid, PRES_PREFIX), name = presName(body.device);
      if (!metas.some((m) => m.name === name) && metas.length >= MAX_DEVICES) {
        for (const old of metas.sort((a, b) => a.ts - b.ts).slice(0, metas.length - MAX_DEVICES + 1)) await store.remove(g.guid, old.name);
      }
      await writeJson(g, name, { v: 1, kind: body.kind, label: clip(body.label, 40), app: APPS[body.app] ? body.app : '' });
      return ok({ account: await accountTag(g.key, g.guid), devices: await devices(g) });
    },
    async devices(body) {
      const g = await gate(body); if (g.e) return g.e;
      return ok({ devices: await devices(g) });
    },

    /** 폰: 지시를 올린다. 켜진 PC 가 없으면 받지 않는다. */
    async cmd_put(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device)) return err(400, 'BAD_DEVICE', '기기 표시 형식 오류');
      const text = clip(body.text, MAX_TEXT + 1).trim();
      if (!text) return err(400, 'EMPTY', '지시 내용이 비었습니다.');
      if (text.length > MAX_TEXT) return err(413, 'TOO_LARGE', '지시가 너무 깁니다.');
      const devs = await devices(g);
      const from = devs.find((d) => d.id === body.device);
      if (!from || from.kind !== 'phone') return err(403, 'NOT_PHONE', '폰으로 등록된 기기에서만 지시를 올릴 수 있습니다.');
      const target = body.target ? String(body.target) : '';
      const pcs = devs.filter((d) => d.kind === 'pc' && d.online && (!target || d.id === target));
      if (!pcs.length) return err(409, 'PC_OFFLINE', '지금 켜져 있는 PC 가 없습니다. PC 에서 나비웹을 연 뒤 다시 지시해 주십시오.');
      let all = await loadCmds(g);
      if (all.length >= MAX_CMDS) {
        for (const c of all.filter((x) => FINAL[x.status]).sort((a, b) => a.updated - b.updated).slice(0, all.length - MAX_CMDS + 1)) await store.remove(g.guid, cmdName(c.id));
        all = await loadCmds(g);
      }
      if (all.length >= MAX_CMDS) return err(429, 'TOO_MANY', '진행 중인 지시가 너무 많습니다. 먼저 끝내거나 취소해 주십시오.');
      const t = now(), c = { v: 1, id: newId(), text, from: body.device, target, status: 'queued', created: t, updated: t, notes: [], result: '', note: '', approval: null };
      await writeJson(g, cmdName(c.id), c);
      return ok({ cmd: pub(c) });
    },
    /** body.since 를 주면 그 뒤에 바뀐 지시만 돌려준다. 화면은 ids 에 없는 것은 지우고, maxTs 를 다음 since 로 쓴다. */
    async cmd_list(body) {
      const g = await gate(body); if (g.e) return g.e;
      const devs = await devices(g), since = Number.isFinite(body.since) ? body.since : 0;
      const r = await loadCmdsSince(g, since);
      return ok({ cmds: r.cmds.map(pub), ids: r.ids, maxTs: r.maxTs, pcOnline: devs.some((d) => d.kind === 'pc' && d.online) });
    },

    /** PC: 대기 중인 지시를 가져간다. 두 PC 가 동시에 가져가면 먼저 기록된 쪽만 이긴다. */
    async cmd_claim(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device) || !ID_RE.test(String(body.id || ''))) return err(400, 'BAD_NAME', '형식 오류');
      const me = await deviceKind(g, body.device);
      if (!me || me.kind !== 'pc' || !me.online) return err(403, 'NOT_PC', '켜져 있는 PC 로 등록된 기기만 가져갈 수 있습니다.');
      const c = await readJson(g, cmdName(body.id));
      if (!c) return err(404, 'NOT_FOUND', '없는 지시입니다.');
      if (c.status !== 'queued' || now() - c.created > QUEUE_TTL_MS) return err(409, 'NOT_QUEUED', '이미 가져갔거나 끝난 지시입니다.');
      if (c.target && c.target !== body.device) return err(409, 'OTHER_TARGET', '다른 PC 에 보낸 지시입니다.');
      c.status = 'running'; c.claimedBy = body.device; c.updated = now();
      await writeJson(g, cmdName(c.id), c);
      const back = await readJson(g, cmdName(c.id));
      if (!back || back.claimedBy !== body.device) return err(409, 'CLAIM_LOST', '다른 PC 가 먼저 가져갔습니다.');
      return ok({ cmd: pub(back) });
    },
    /** PC(가져간 기기만): 진행 메모·승인 요청·끝남·실패를 알린다. */
    async cmd_update(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device) || !ID_RE.test(String(body.id || ''))) return err(400, 'BAD_NAME', '형식 오류');
      const c = await readJson(g, cmdName(body.id));
      if (!c) return err(404, 'NOT_FOUND', '없는 지시입니다.');
      if (c.claimedBy !== body.device) return err(403, 'NOT_OWNER', '이 지시를 가져간 PC 만 바꿀 수 있습니다.');
      if (FINAL[c.status]) return err(409, 'FINISHED', '이미 끝난 지시입니다.');
      const to = body.status;
      if (to != null && !['running', 'waiting_approval', 'done', 'failed'].includes(to)) return err(400, 'BAD_STATUS', '바꿀 수 없는 상태입니다.');
      if (c.status === 'waiting_approval' && to && to !== 'failed' && to !== 'done') return err(409, 'AWAIT_APPROVAL', '폰의 승인을 기다리는 중입니다.');
      if (to === 'waiting_approval') {
        const a = body.approval;
        if (!a || typeof a !== 'object' || !APPROVAL_KINDS[a.kind]) return err(400, 'BAD_APPROVAL', '승인 요청 형식 오류');
        c.approval = { id: newId().slice(0, 12), kind: a.kind, title: clip(a.title, 120), detail: clip(a.detail, 600), at: now(), decision: '' };
      }
      if (to) c.status = to;
      if (body.note) { c.notes = [...(c.notes || []), { t: now(), text: clip(body.note, 300) }].slice(-MAX_NOTES); }
      if (body.result != null) c.result = clip(body.result, MAX_TEXT);
      c.updated = now();
      await writeJson(g, cmdName(c.id), c);
      return ok({ cmd: pub(c) });
    },
    /** 폰: 승인 요청에 답한다. 폰으로 등록된 기기만. */
    async cmd_decide(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device) || !ID_RE.test(String(body.id || ''))) return err(400, 'BAD_NAME', '형식 오류');
      if (body.decision !== 'approve' && body.decision !== 'reject') return err(400, 'BAD_DECISION', 'approve 또는 reject');
      const me = await deviceKind(g, body.device);
      if (!me || me.kind !== 'phone') return err(403, 'NOT_PHONE', '승인은 폰에서만 할 수 있습니다.');
      const c = await readJson(g, cmdName(body.id));
      if (!c) return err(404, 'NOT_FOUND', '없는 지시입니다.');
      if (c.status !== 'waiting_approval' || !c.approval || c.approval.id !== String(body.approval || '')) return err(409, 'NOT_WAITING', '지금 승인을 기다리는 단계가 아닙니다.');
      c.approval = { ...c.approval, decision: body.decision, decidedAt: now(), decidedBy: body.device };
      if (body.decision === 'approve') c.status = 'running';
      else { c.status = 'cancelled'; c.note = '승인하지 않아 중단했습니다.'; }
      c.updated = now();
      await writeJson(g, cmdName(c.id), c);
      return ok({ cmd: pub(c) });
    },
    /** 폰: 진행 중인 지시를 멈춘다. PC 는 목록을 읽을 때 cancelled 를 보고 멈춘다. */
    async cmd_cancel(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device) || !ID_RE.test(String(body.id || ''))) return err(400, 'BAD_NAME', '형식 오류');
      const me = await deviceKind(g, body.device);
      if (!me || me.kind !== 'phone') return err(403, 'NOT_PHONE', '폰으로 등록된 기기에서만 취소할 수 있습니다.');
      const c = await readJson(g, cmdName(body.id));
      if (!c) return err(404, 'NOT_FOUND', '없는 지시입니다.');
      if (FINAL[c.status]) return err(409, 'FINISHED', '이미 끝난 지시입니다.');
      c.status = 'cancelled'; c.note = '폰에서 취소했습니다.'; c.updated = now();
      await writeJson(g, cmdName(c.id), c);
      return ok({ cmd: pub(c) });
    },

    /** 이 기기의 대화 기록에 항목을 더한다(id 가 같으면 덮어쓰지 않고 건너뛴다). */
    async log_push(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device)) return err(400, 'BAD_DEVICE', '기기 표시 형식 오류');
      const account = await accountTag(g.key, g.guid);
      if (body.account && body.account !== account) return err(409, 'ACCOUNT_MISMATCH', '다른 계정의 자료입니다.');
      if (!Array.isArray(body.entries) || body.entries.length > 100) return err(400, 'BAD_ENTRIES', '대화 항목 형식 오류');
      const name = logName(body.device), cur = (await readJson(g, name)) || { v: 1, entries: [] };
      const have = new Set(cur.entries.map((e) => e.id));
      for (const e of body.entries) {
        if (!e || !ENTRY_ID_RE.test(String(e.id)) || !ROLES[e.role] || !Number.isFinite(e.ts)) return err(400, 'BAD_ENTRIES', '대화 항목 형식 오류');
        if (have.has(e.id)) continue;
        have.add(e.id);
        cur.entries.push({ id: e.id, ts: Math.floor(e.ts), role: e.role, text: clip(e.text, MAX_ENTRY_TEXT), thread: clip(e.thread, 40), cmd: ID_RE.test(String(e.cmd || '')) ? e.cmd : '' });
      }
      cur.entries.sort((a, b) => a.ts - b.ts);
      if (cur.entries.length > MAX_LOG_ENTRIES) cur.entries = cur.entries.slice(-MAX_LOG_ENTRIES);
      while (cur.entries.length > 1 && JSON.stringify(cur).length > MAX_LOG_CHARS) cur.entries.shift();
      await writeJson(g, name, cur);
      return ok({ account, count: cur.entries.length });
    },
    /** body.known = { 기기: ts } — 이미 가진 것과 시각이 같으면 내용을 다시 보내지 않는다. */
    async log_pull(body) {
      const g = await gate(body); if (g.e) return g.e;
      const known = body.known && typeof body.known === 'object' ? body.known : {};
      const metas = (await store.listMeta(g.guid, LOG_PREFIX)).filter((m) => idOf(m.name, LOG_PREFIX)).sort((a, b) => b.ts - a.ts).slice(0, MAX_DEVICES);
      const out = [];
      for (const m of metas) {
        const id = idOf(m.name, LOG_PREFIX);
        if (Number(known[id]) === m.ts) { out.push({ id, ts: m.ts, unchanged: true }); continue; }
        const l = await readJson(g, m.name);
        out.push(l ? { id, ts: m.ts, entries: l.entries } : { id, ts: m.ts, unreadable: true });
      }
      return ok({ account: await accountTag(g.key, g.guid), devices: out });
    },
    /** PC: 폰 카메라로 사진을 찍어 달라고 요청한다. 켜진 폰이 없으면 받지 않는다(요청을 밀어 두지 않는다). */
    async photo_req(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device)) return err(400, 'BAD_DEVICE', '기기 표시 형식 오류');
      const devs = await devices(g), from = devs.find((d) => d.id === body.device);
      if (!from || from.kind !== 'pc') return err(403, 'NOT_PC', 'PC 로 등록된 기기에서만 사진을 요청할 수 있습니다.');
      if (!devs.some((d) => d.kind === 'phone' && d.online)) return err(409, 'PHONE_OFFLINE', '지금 켜져 있는 폰이 없습니다. 폰에서 나비웹을 연 뒤 다시 요청해 주십시오.');
      const live = await loadPhotos(g);
      for (const x of live.filter((y) => y.status === 'asked' && y.from === body.device)) await store.remove(g.guid, photoName(x.id));   // 같은 PC 의 지난 요청은 거둔다
      if ((await loadPhotos(g)).length >= MAX_PHOTOS) return err(429, 'TOO_MANY', '처리 중인 사진 요청이 너무 많습니다. 잠시 뒤 다시 해 주십시오.');
      const t = now(), r = { v: 1, id: newId(), from: body.device, status: 'asked', created: t, updated: t, note: clip(body.note, 80), mime: '', data: '' };
      await writeJson(g, photoName(r.id), r);
      return ok({ photo: pubPhoto(r) });
    },
    /** 폰·PC: 사진 요청 현황(사진 내용은 싣지 않는다). 10분 지난 것은 이때 지운다. */
    async photo_list(body) {
      const g = await gate(body); if (g.e) return g.e;
      return ok({ photos: (await loadPhotos(g)).map(pubPhoto) });
    },
    /** 폰: 사용자가 찍은 사진을 올린다. 요청이 있는 것에만 올릴 수 있다. */
    async photo_put(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device) || !ID_RE.test(String(body.id || ''))) return err(400, 'BAD_NAME', '형식 오류');
      if (!PHOTO_MIME[body.mime]) return err(400, 'BAD_MIME', '사진은 JPEG·PNG·WebP 만 보낼 수 있습니다.');
      const data = String(body.data || '');
      if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) return err(400, 'BAD_DATA', '사진 자료 형식 오류');
      if (data.length > MAX_PHOTO_B64) return err(413, 'TOO_LARGE', '사진이 너무 큽니다. 더 작게 줄여 보내 주십시오.');
      const me = await deviceKind(g, body.device);
      if (!me || me.kind !== 'phone') return err(403, 'NOT_PHONE', '폰으로 등록된 기기에서만 사진을 올릴 수 있습니다.');
      const r = await readJson(g, photoName(body.id));
      if (!r || now() - r.created > PHOTO_TTL_MS) return err(404, 'NO_REQUEST', '사진 요청이 없거나 만료되었습니다.');
      if (r.status !== 'asked') return err(409, 'NOT_ASKED', '이미 올렸거나 끝난 요청입니다.');
      r.status = 'ready'; r.updated = now(); r.mime = body.mime; r.data = data; r.by = body.device;
      await writeJson(g, photoName(r.id), r);
      return ok({ photo: pubPhoto(r) });
    },
    /** 폰: 요청을 사진 없이 거절·취소한다. */
    async photo_cancel(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device) || !ID_RE.test(String(body.id || ''))) return err(400, 'BAD_NAME', '형식 오류');
      const me = await deviceKind(g, body.device);
      if (!me) return err(403, 'NOT_DEVICE', '등록된 기기가 아닙니다.');
      const r = await readJson(g, photoName(body.id));
      if (!r) return ok({ photo: null });
      if (me.kind === 'pc' && r.from !== body.device) return err(403, 'NOT_YOURS', '다른 PC 의 요청입니다.');
      r.status = 'cancelled'; r.updated = now(); r.data = ''; r.mime = '';
      await writeJson(g, photoName(r.id), r);
      return ok({ photo: pubPhoto(r) });
    },
    /** PC: 올라온 사진을 한 번 가져간다. 가져가면 서버의 사진은 바로 지운다. */
    async photo_take(body) {
      const g = await gate(body); if (g.e) return g.e;
      if (badDevice(body.device) || !ID_RE.test(String(body.id || ''))) return err(400, 'BAD_NAME', '형식 오류');
      const me = await deviceKind(g, body.device);
      if (!me || me.kind !== 'pc') return err(403, 'NOT_PC', 'PC 로 등록된 기기만 가져갈 수 있습니다.');
      const r = await readJson(g, photoName(body.id));
      if (!r || now() - r.created > PHOTO_TTL_MS) return err(404, 'NO_PHOTO', '사진이 없거나 만료되었습니다.');
      if (r.from !== body.device) return err(403, 'NOT_YOURS', '다른 PC 가 요청한 사진입니다.');
      if (r.status !== 'ready' || !r.data) return err(409, 'NOT_READY', '아직 사진이 올라오지 않았습니다.');
      await store.remove(g.guid, photoName(r.id));
      return ok({ id: r.id, mime: r.mime, data: r.data });
    },
    /** 서버의 대화 기록·지시·기기 현황 전부 삭제 */
    async erase(body) {
      const g = await gate(body); if (g.e) return g.e;
      let removed = 0;
      for (const p of [CMD_PREFIX, LOG_PREFIX, PRES_PREFIX, PHOTO_PREFIX]) for (const m of await store.listMeta(g.guid, p)) { await store.remove(g.guid, m.name); removed++; }
      return ok({ removed });
    },
  };
}
