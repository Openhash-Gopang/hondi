/* 일정 저장소 — 원본은 이 기기(IndexedDB)에만 둔다. 서버로 보내지 않는다(2026-11-30).
   보관 사본은 내 데이터 금고의 클라우드 백업(폰에서 암호화)에 함께 담긴다.
   일정은 혼자 하는 기록이라 오픈해시 거래가 아니다. */
(function (global) {
  'use strict';
  const DB_NAME = 'navi_schedule', STORE = 'items', BACKUP_TYPE = 'schedule_item';
  const ID_RE = /^[A-Za-z0-9-]{1,64}$/; // id 는 화면의 버튼에 들어가므로 백업에서 온 값도 검사한다
  const STATUS = ['upcoming', 'done', 'cancelled'];

  // 공용 PC 세션에는 아무것도 남기지 않는다
  function isShared() {
    try { return global.sessionStorage.getItem('gopang_pc_session_mode') === 'shared'; } catch (e) { return false; }
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(STORE, { keyPath: ['guid', 'id'] }); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function run(mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req && req.result); // 저장이 끝난 뒤에 알린다
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('저장하지 못했습니다.'));
    });
  }

  function clean(x) {
    if (!x || typeof x !== 'object' || !ID_RE.test(String(x.id || ''))) return null;
    const title = String(x.title || '').trim();
    if (!title || !x.scheduled_at || isNaN(new Date(x.scheduled_at))) return null;
    return {
      id: String(x.id), title, description: String(x.description || '').trim(),
      scheduled_at: String(x.scheduled_at), status: STATUS.includes(x.status) ? x.status : 'upcoming',
      created_at: String(x.created_at || ''), updated_at: String(x.updated_at || x.created_at || ''),
    };
  }
  function need(guid) {
    if (!guid) throw new Error('지갑 정보가 없습니다.');
    if (isShared()) throw new Error('공용 PC에서는 일정을 저장하지 않습니다.');
  }

  async function list(guid) {
    if (!guid || isShared()) return [];
    const all = await run('readonly', (s) => s.getAll());
    return all.filter((r) => r.guid === guid).sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
  }
  async function add(guid, input) {
    need(guid);
    const now = new Date().toISOString();
    const item = clean({ ...input, id: global.crypto.randomUUID(), status: 'upcoming', created_at: now, updated_at: now });
    if (!item) throw new Error('제목과 일시를 확인해 주세요.');
    await run('readwrite', (s) => s.put({ ...item, guid }));
    try { await global.navigator.storage?.persist?.(); } catch (e) { /* 지원하지 않는 브라우저 */ }
    return item;
  }
  async function markDone(guid, id) {
    need(guid);
    const cur = (await list(guid)).find((r) => r.id === id);
    if (!cur) throw new Error('일정을 찾을 수 없습니다.');
    await run('readwrite', (s) => s.put({ ...cur, status: 'done', updated_at: new Date().toISOString() }));
  }
  async function remove(guid, id) {
    need(guid);
    await run('readwrite', (s) => s.delete([guid, id]));
  }

  // 백업에 담을 항목 / 백업에서 꺼낸 목록을 기록과 일정으로 나누기
  async function exportBackup(guid) {
    return (await list(guid)).map(({ guid: _g, ...item }) => ({ type: BACKUP_TYPE, item }));
  }
  function splitBackup(entries) {
    const records = [], schedules = [];
    for (const e of Array.isArray(entries) ? entries : []) {
      if (e && e.type === BACKUP_TYPE) schedules.push(e.item); else records.push(e);
    }
    return { records, schedules };
  }
  // 같은 일정은 더 나중에 고친 쪽을 남긴다
  async function importItems(guid, items) {
    need(guid);
    const have = new Map((await list(guid)).map((r) => [r.id, r]));
    let added = 0;
    for (const raw of items) {
      const item = clean(raw);
      if (!item) continue;
      const cur = have.get(item.id);
      if (cur && String(cur.updated_at) >= item.updated_at) continue;
      await run('readwrite', (s) => s.put({ ...item, guid }));
      have.set(item.id, item); added++;
    }
    return added;
  }

  global.NaviSchedule = { isShared, list, add, markDone, remove, exportBackup, splitBackup, importItems };
})(typeof window !== 'undefined' ? window : globalThis);
