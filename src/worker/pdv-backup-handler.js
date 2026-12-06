// PDV 클라우드 백업(방식 C) 서버 측 — 기본 저장소 L1 PocketBase `pdv_backups` (2026-11-08 신설)
//
// 서버는 암호문(base64)만 보관한다. 복호화 키(DEK)는 사용자의 복구 문구로만 열린다.
// 인증: 본인만 자기 guid 의 객체를 읽고 쓴다(지갑 서명 또는 phone_verify_token — K-서비스 공용 게이트).
//
//   store.get(guid,name) → {data,ts,size}|null    store.put(guid,name,{data,size,ts})
//   store.list(guid,prefix) → string[]            store.remove(guid,name)    store.count(guid) → number
//   auth(body) → {ok:true,guid}|{ok:false,status,code,message}   (sigMsg 는 호출부가 op 별로 만든다)

export const NAME_RE = /^pdv\/[A-Za-z0-9._-]{1,100}$/;
export const GUID_RE = /^[A-Za-z0-9:._-]{3,100}$/;   // 계정 guid 는 2601:db80:xxxx:… 꼴이라 ':' 이 들어간다(2026-11-29: 빠져 있어 모든 요청이 BAD_GUID 였다)
export const MAX_OBJECT_B64 = 8_000_000; // base64 문자 수 (원본 약 6MB)
export const MAX_OBJECTS = 300;
// 변경 기록(2026-12-06): 어느 기기든 PDV 를 바꾸면 암호화한 변경 1건을 먼저 여기에 추가(append)하고, 다른 기기는 "번호 N 이후"(since)를 받아 반영한다.
// 서버가 순서 번호(seq)를 매겨 기기 시계와 무관한 순서를 만든다. 내용은 서버가 읽지 못한다(암호문만).
export const LOG_PREFIX = 'pdv/slog-';
export const LOG_RE = /^pdv\/slog-(\d{10})-([a-f0-9]{8,32})\.bin$/;
export const MAX_LOG_ENTRIES = 1500;     // 정리(스냅샷 뒤 삭제) 없이 쌓을 수 있는 변경 기록 수
export const MAX_LOG_B64 = 1_000_000;    // 변경 1건 크기
const SINCE_MAX_ENTRIES = 40, SINCE_MAX_B64 = 3_000_000;
const pad10 = (n) => String(n).padStart(10, '0');          // 사용자당 객체 수 (헤더·인덱스·스냅샷 포함)

const err = (status, code, message) => ({ status, json: { ok: false, code, message } });
const ok = (extra) => ({ status: 200, json: { ok: true, ...extra } });

function logSeqs(names) { const out = []; for (const n of names) { const m = LOG_RE.exec(n); if (m) out.push({ seq: Number(m[1]), nonce: m[2], name: n }); } return out; }

export function makePdvBackupServer({ auth, store, now = () => Date.now() }) {
  if (typeof auth !== 'function' || !store) throw new Error('makePdvBackupServer: auth, store 필요');
  // 변경 기록 조회 — 저장소가 전용 조회(logHead/logFind/logCount/logRows)를 주면 그것을 쓴다(워커의 요청당 외부 호출 한도 때문에 목록 전체를 읽지 않는다). 없으면 목록으로 대신한다.
  const logHead = async (g) => (store.logHead ? store.logHead(g) : logSeqs(await store.list(g, LOG_PREFIX)).reduce((m, x) => Math.max(m, x.seq), 0));
  const logFind = async (g, nonce) => { if (store.logFind) return store.logFind(g, nonce); const x = logSeqs(await store.list(g, LOG_PREFIX)).find((y) => y.nonce === nonce); return x ? x.name : null; };
  const logCount = async (g) => (store.logCount ? store.logCount(g) : logSeqs(await store.list(g, LOG_PREFIX)).length);
  const logRows = async (g, fromSeq, limit) => {
    if (store.logRows) return store.logRows(g, fromSeq, limit);
    const names = logSeqs(await store.list(g, LOG_PREFIX)).filter((x) => x.seq >= fromSeq).sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, limit); const out = [];
    for (const x of names) { const row = await store.get(g, x.name); if (row) out.push({ name: x.name, data: row.data, ts: row.ts }); }
    return out;
  };

  async function gate(body, needName) {
    if (!body || typeof body !== 'object') return { e: err(400, 'INVALID_JSON', 'JSON body 필수') };
    const a = await auth(body);
    if (!a.ok) return { e: err(a.status || 401, a.code || 'AUTH_REQUIRED', a.message || '본인 인증이 필요합니다') };
    if (!GUID_RE.test(String(a.guid))) return { e: err(400, 'BAD_GUID', 'guid 형식 오류') };
    if (needName && !NAME_RE.test(String(body.name || ''))) return { e: err(400, 'BAD_NAME', '객체 이름 형식 오류') };
    return { guid: String(a.guid) };
  }

  return {
    async put(body) {
      const g = await gate(body, true); if (g.e) return g.e;
      const data = body.data;
      if (typeof data !== 'string' || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) return err(400, 'BAD_DATA', 'data 는 base64 문자열이어야 합니다');
      if (data.length > MAX_OBJECT_B64) return err(413, 'TOO_LARGE', '백업 1건이 너무 큽니다');
      const existing = await store.get(g.guid, body.name);
      if (!existing && (await store.count(g.guid)) >= MAX_OBJECTS) return err(409, 'QUOTA', '백업 객체 수 한도를 넘었습니다');
      await store.put(g.guid, body.name, { data, size: data.length, ts: now() });
      return ok({ name: body.name, size: data.length });
    },
    async get(body) {
      const g = await gate(body, true); if (g.e) return g.e;
      const row = await store.get(g.guid, body.name);
      if (!row) return err(404, 'NOT_FOUND', '백업이 없습니다');
      return ok({ name: body.name, data: row.data, ts: row.ts });
    },
    async list(body) {
      const g = await gate(body, false); if (g.e) return g.e;
      const prefix = String(body.prefix || '');
      if (prefix && !/^pdv\/[A-Za-z0-9._-]{0,100}$/.test(prefix)) return err(400, 'BAD_NAME', 'prefix 형식 오류');
      return ok({ names: (await store.list(g.guid, prefix)).sort() });
    },
    async remove(body) {
      const g = await gate(body, true); if (g.e) return g.e;
      const lm = LOG_RE.exec(String(body.name));
      if (lm) {   // 가장 높은 번호의 기록은 지우지 못한다 — 다 지우면 번호가 처음부터 다시 매겨져 기기들이 새 기록을 놓친다
        const head = await logHead(g.guid);
        if (Number(lm[1]) >= head) return err(409, 'KEEP_HEAD', '가장 최근 변경 기록은 지울 수 없습니다');
      }
      await store.remove(g.guid, body.name);
      return ok({});
    },
    /** 변경 1건을 추가한다. body: {data(base64), nonce(hex 8~32자, 기기가 정함)}. 같은 nonce 를 다시 보내면(재시도) 기존 기록을 돌려준다. */
    async append(body) {
      const g = await gate(body, false); if (g.e) return g.e;
      const data = body.data, nonce = String(body.nonce || '');
      if (!/^[a-f0-9]{8,32}$/.test(nonce)) return err(400, 'BAD_NONCE', 'nonce 형식 오류');
      if (typeof data !== 'string' || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) return err(400, 'BAD_DATA', 'data 는 base64 문자열이어야 합니다');
      if (data.length > MAX_LOG_B64) return err(413, 'TOO_LARGE', '변경 1건이 너무 큽니다');
      const dupName = await logFind(g.guid, nonce);
      if (dupName) { const m = LOG_RE.exec(dupName); return ok({ seq: m ? Number(m[1]) : 0, name: dupName, dup: true }); }
      if ((await logCount(g.guid)) >= MAX_LOG_ENTRIES) return err(409, 'LOG_FULL', '변경 기록이 가득 찼습니다. 스냅샷을 만들고 오래된 기록을 정리해야 합니다');
      const seq = (await logHead(g.guid)) + 1;
      const name = `${LOG_PREFIX}${pad10(seq)}-${nonce}.bin`;
      await store.put(g.guid, name, { data, size: data.length, ts: now() });
      return ok({ seq, name, ts: now() });
    },
    /** 번호 N 이상의 변경 기록을 번호 순으로 돌려준다. 같은 번호가 둘 이상일 수 있다(동시에 추가된 경우) — 기기는 변경 id 로 중복을 걸러 반영한다. */
    async since(body) {
      const g = await gate(body, false); if (g.e) return g.e;
      const from = Math.max(0, Math.floor(Number(body.seq) || 0));
      const rows = await logRows(g.guid, from, SINCE_MAX_ENTRIES + 1);
      const head = await logHead(g.guid);
      const entries = []; let used = 0, more = false;
      for (const row of rows) {
        const m = LOG_RE.exec(row.name); if (!m) continue;
        if (entries.length >= SINCE_MAX_ENTRIES) { more = true; break; }
        if (entries.length && used + row.data.length > SINCE_MAX_B64) { more = true; break; }
        used += row.data.length; entries.push({ seq: Number(m[1]), name: row.name, data: row.data, ts: row.ts });
      }
      return ok({ head, entries, more });
    },
  };
}

// ── L1 PocketBase 저장소 ──
const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
export function makePocketBasePdvBackupStore({ base, getToken, fetchImpl = fetch }) {
  if (!base || typeof getToken !== 'function') throw new Error('makePocketBasePdvBackupStore: base, getToken 필요');
  const url = (p) => `${base}/api/collections/pdv_backups/records${p}`;
  const hdr = async () => ({ 'Authorization': `Bearer ${await getToken()}`, 'Content-Type': 'application/json' });
  async function find(guid, name, fields) {
    const f = `guid='${q(guid)}' && name='${q(name)}'`;
    const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&perPage=1${fields ? '&fields=' + fields : ''}`), { headers: await hdr() });
    if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
    return ((await r.json()).items || [])[0] || null;
  }
  return {
    async get(guid, name) { return find(guid, name); },
    async put(guid, name, { data, size, ts }) {
      const row = await find(guid, name, 'id');
      const body = JSON.stringify({ guid, name, data, size, ts });
      const r = row
        ? await fetchImpl(url(`/${row.id}`), { method: 'PATCH', headers: await hdr(), body })
        : await fetchImpl(url(''), { method: 'POST', headers: await hdr(), body });
      if (!r.ok) throw new Error(`L1 저장 실패 (HTTP ${r.status})`);
    },
    async list(guid, prefix = '') {
      const names = [];
      for (let page = 1; page <= 10; page++) {
        const f = `guid='${q(guid)}'` + (prefix ? ` && name~'${q(prefix)}'` : '');
        const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&fields=name&perPage=200&page=${page}`), { headers: await hdr() });
        if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
        const d = await r.json();
        for (const it of d.items || []) if (!prefix || it.name.startsWith(prefix)) names.push(it.name);
        if (page >= (d.totalPages || 1)) break;
      }
      return names;
    },
    async listMeta(guid, prefix = '') {
      const f = `guid='${q(guid)}'` + (prefix ? ` && name~'${q(prefix)}'` : '');
      const out = [];
      for (let page = 1; page <= 10; page++) {
        const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&fields=name,ts&perPage=200&page=${page}`), { headers: await hdr() });
        if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
        const d = await r.json();
        for (const it of d.items || []) if (!prefix || it.name.startsWith(prefix)) out.push({ name: it.name, ts: Number(it.ts) || 0 });
        if (page >= (d.totalPages || 1)) break;
      }
      return out;
    },
    /* 변경 기록 전용 조회 — 요청 1회씩(워커의 외부 호출 한도를 아끼려고 목록 전체를 읽지 않는다) */
    async logHead(guid) {
      const f = `guid='${q(guid)}' && name~'pdv/slog-'`;
      const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&fields=name&sort=-name&perPage=1`), { headers: await hdr() });
      if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
      const it = ((await r.json()).items || [])[0]; const m = it && LOG_RE.exec(it.name); return m ? Number(m[1]) : 0;
    },
    async logFind(guid, nonce) {
      const f = `guid='${q(guid)}' && name~'-${q(nonce)}.bin' && name~'pdv/slog-'`;
      const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&fields=name&perPage=1`), { headers: await hdr() });
      if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
      const it = ((await r.json()).items || [])[0]; return it && LOG_RE.test(it.name) ? it.name : null;
    },
    async logCount(guid) {
      const f = `guid='${q(guid)}' && name~'pdv/slog-'`;
      const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&fields=id&perPage=1`), { headers: await hdr() });
      if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
      return (await r.json()).totalItems || 0;
    },
    async logRows(guid, fromSeq, limit) {
      const f = `guid='${q(guid)}' && name~'pdv/slog-' && name>='pdv/slog-${pad10(fromSeq)}'`;
      const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&fields=name,data,ts&sort=name&perPage=${Math.min(200, limit)}`), { headers: await hdr() });
      if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
      return ((await r.json()).items || []).filter((it) => LOG_RE.test(it.name)).map((it) => ({ name: it.name, data: it.data, ts: Number(it.ts) || 0 }));
    },
    async remove(guid, name) {
      const row = await find(guid, name, 'id');
      if (!row) return;
      const r = await fetchImpl(url(`/${row.id}`), { method: 'DELETE', headers: await hdr() });
      if (!r.ok && r.status !== 404) throw new Error(`L1 삭제 실패 (HTTP ${r.status})`);
    },
    async count(guid) {
      const f = `guid='${q(guid)}' && name!~'pdv/tsync' && name!~'pdv/tdraft2-' && name!~'pdv/tblob2-' && name!~'pdv/slog-'`;   // 과제 동기화 객체는 한도가 따로다
      const r = await fetchImpl(url(`?filter=${encodeURIComponent(f)}&fields=id&perPage=1`), { headers: await hdr() });
      if (!r.ok) throw new Error(`L1 조회 실패 (HTTP ${r.status})`);
      return (await r.json()).totalItems || 0;
    },
  };
}
