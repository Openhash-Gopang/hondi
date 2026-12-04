// 표준 업무 절차 API (2026-11-26) — 컬렉션 task_procedures(L1 PocketBase, 규칙 전부 null)
//   GET  /procedures/search?q=위치기반서비스 신고     승인된 절차만. 없으면 {status:'miss'}
//   POST /procedures/plan                           로그인 사용자. 승인된 절차가 있으면 돌려주고, 없으면 웹 검색으로 계획을 수립한다(저장하지 않는다)
//   POST /procedures/draft                          로그인 사용자(phone_verify_token 또는 서명). 항상 초안·검토 대기로 새 판을 만든다(덮어쓰기 없음)
//   POST /procedures/final                          로그인 사용자. 일을 마친 뒤 나비가 올리는 최종본 — 템플릿이 없으면 이것이 최초 템플릿(제1판)이 된다
//   POST /procedures/change                         로그인 사용자. 템플릿을 이용하다 생긴 수정 — 과제 SP 가 즉시 반영·추후 검증·무시를 정한다(서버가 위험한 쪽은 막는다)
//   POST /procedures/deviation                      로그인 사용자. 계획과 실제의 차이 한 건(개인 자료 없이)을 검토 대기로 남긴다. 같은 사용자의 같은 차이는 한 번만 센다
//   GET  /admin/procedures?approval=pending         관리자 Bearer
//   GET  /admin/procedures/deviations?review=pending 관리자 Bearer. 같은 차이를 서로 다른 사용자 수로 묶어 돌려준다
//   POST /admin/procedures/review                   관리자 Bearer. { id, approval, stage?, note? }
import { establishProcedure, taskInput } from './procedure-plan.js';
import { sanitizeDraft, sanitizeDeviation, groupDeviations, matchProcedures, publicView, taskStem, findPersonalData, PROMOTE_MIN_USERS, STAGES } from './task-procedure.js';
import { sanitizeChange, triageChange, applyChanges, changeKey, changeKind } from './task-change.js';

const json = (body, status, cors = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
const err = (status, code, message, cors) => json({ ok: false, code, message }, status, cors);
export const MAX_PENDING_PER_USER = 20;
export const MAX_DEVIATIONS_PER_USER = 50;

async function sha256Hex(s) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function makeTaskProcedureHandler({ kAuth, requireAdmin, base, getToken, now = () => Date.now(), research = null, promoteMin = PROMOTE_MIN_USERS, fetchImpl = (...a) => fetch(...a) }) {
  const col = `${base}/api/collections/task_procedures/records`;
  const dcol = `${base}/api/collections/plan_deviations/records`;
  const headers = async () => ({ 'Authorization': 'Bearer ' + (await getToken()), 'Content-Type': 'application/json' });
  const quote = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  async function list(filter, perPage = 200) {
    const res = await fetchImpl(`${col}?perPage=${perPage}&sort=-version&filter=${encodeURIComponent(filter)}`, { headers: await headers() });
    if (!res.ok) throw new Error('L1 ' + res.status);
    return (await res.json()).items || [];
  }

  async function search(url, cors) {
    const q = String(url.searchParams.get('q') || '').slice(0, 100);
    const stem = taskStem(q);
    if (stem.length < 2) return err(400, 'MISSING_QUERY', 'q(업무 이름)가 필요합니다', cors);
    // 줄기가 같거나 별칭에 줄기가 들어 있는 승인 기록만 가져온 뒤, 코드에서 정확히 맞춘다.
    const rows = await list(`(approval='approved' || approval='trial') && (task_stem='${quote(stem)}' || aliases~'${quote(stem.slice(0, 2))}')`);
    const found = matchProcedures(rows, q).map((r) => publicView(r, now()));
    return json({ ok: true, status: found.length ? 'hit' : 'miss', procedures: found }, 200, cors);
  }

  async function plan(request, env, cors) {
    const body = await request.json().catch(() => null);
    if (!body) return err(400, 'INVALID_JSON', 'JSON body 필수', cors);
    const auth = await kAuth.resolveGuid(env, body, { sigMsg: `procedure-plan:${body.guid}:${body.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const input = taskInput(body);
    if (!input.ok) return err(400, input.code, input.message, cors);
    // DB 를 먼저 본다. DB 가 안 되면 계획 수립은 계속한다(그 사실은 알린다).
    let dbError = false, hit = [];
    try {
      const stem = taskStem(input.task);
      if (stem.length >= 2) hit = matchProcedures(await list(`(approval='approved' || approval='trial') && (task_stem='${quote(stem)}' || aliases~'${quote(stem.slice(0, 2))}')`), input.task);
    } catch { dbError = true; }
    if (hit.length) return json({ ok: true, status: 'approved', procedures: hit.map((r) => publicView(r, now())) }, 200, cors);
    if (!research) return err(503, 'RESEARCH_UNAVAILABLE', '절차 조사를 사용할 수 없습니다', cors);
    // 승인된 절차를 DB에서 찾은 경우는 AI 원가가 없다. 새로 조사할 때만 잔액을 확인하고 과금한다.
    const blocked = await env.AI_METER?.bind(auth.guid, cors);
    if (blocked) return blocked;
    const made = await establishProcedure({ task: input.task, said: input.said, today: new Date(now()).toISOString().slice(0, 10), ...research(env) });
    return json({ ...made, ok: true, established: made.ok === true, db_error: dbError }, 200, cors);
  }

  async function draft(request, env, cors) {
    const body = await request.json().catch(() => null);
    if (!body) return err(400, 'INVALID_JSON', 'JSON body 필수', cors);
    const auth = await kAuth.resolveGuid(env, body, { sigMsg: `procedure-draft:${body.guid}:${body.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const made = sanitizeDraft(body.procedure, new Date(now()).toISOString().slice(0, 10));
    if (!made.ok) return err(400, made.code, made.message, cors);
    const by = (await sha256Hex('task-procedure:' + auth.guid)).slice(0, 32);   // 누구인지 알 수 없는 표식만 남긴다
    const mine = await list(`submitted_by='${by}' && approval='pending'`, MAX_PENDING_PER_USER);
    if (mine.length >= MAX_PENDING_PER_USER) return err(429, 'TOO_MANY_PENDING', '검토를 기다리는 초안이 너무 많습니다', cors);
    const same = await list(`task_stem='${quote(made.record.task_stem)}' && variant='${quote(made.record.variant)}'`, 1);
    const record = { ...made.record, version: (same[0]?.version || 0) + 1, submitted_by: by };
    const res = await fetchImpl(col, { method: 'POST', headers: await headers(), body: JSON.stringify(record) });
    if (!res.ok) return err(502, 'SAVE_FAILED', '저장하지 못했습니다', cors);
    const saved = await res.json();
    return json({ ok: true, id: saved.id, version: record.version, stage: 'draft', approval: 'pending' }, 200, cors);
  }

  // 일을 마친 뒤 나비(일머리 SP)가 올리는 최종본. 관리자 로그인 없이 서버가 저장한다.
  //  - 같은 업무·조건에 템플릿이 아직 없으면, 이 최종본이 최초 템플릿(제1판)이 된다.
  //  - 이미 템플릿이 있으면 새로 만들지 않는다. 고칠 점은 /procedures/change 로 올린다(SP 가 즉시 반영·추후 검증·무시를 정한다).
  async function final(request, env, cors) {
    const body = await request.json().catch(() => null);
    if (!body) return err(400, 'INVALID_JSON', 'JSON body 필수', cors);
    const auth = await kAuth.resolveGuid(env, body, { sigMsg: `procedure-final:${body.guid}:${body.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const made = sanitizeDraft(body.procedure, new Date(now()).toISOString().slice(0, 10));
    if (!made.ok) return err(400, made.code, made.message, cors);
    const by = (await sha256Hex('task-procedure:' + auth.guid)).slice(0, 32);
    const all = await list(`task_stem='${quote(made.record.task_stem)}' && variant='${quote(made.record.variant)}'`, 200);
    const have = all.find((r) => r.approval === 'approved');
    if (have) return json({ ok: true, status: 'template_exists', id: have.id, version: have.version }, 200, cors);
    const record = { ...made.record, stage: 'completed', approval: 'approved', version: (all[0]?.version || 0) + 1, submitted_by: by,
      reviewed_by: 'auto', review_note: '첫 사용자가 일을 마친 뒤 나비(과제 SP)가 올린 최종본으로 만든 최초 템플릿' };
    const res = await fetchImpl(col, { method: 'POST', headers: await headers(), body: JSON.stringify(record) });
    if (!res.ok) return err(502, 'SAVE_FAILED', '저장하지 못했습니다', cors);
    return json({ ok: true, status: 'template_created', id: (await res.json()).id, version: record.version }, 200, cors);
  }

  // 템플릿을 이용하다가 생긴 수정 사항. 각 건을 과제 SP 가 정한 결정(apply·verify·ignore)에 서버 제한을 걸어 처리한다.
  //  ignore → 저장하지 않음 / verify → plan_deviations 에 남기고 서로 다른 사용자 promoteMin 명이 같은 수정을 보고하면 반영
  //  apply  → 새 판(제N+1판)을 만들어 승인(옛 판은 그대로 남는다. 관리자는 retired 로 되돌릴 수 있다)
  async function change(request, env, cors) {
    const body = await request.json().catch(() => null);
    if (!body) return err(400, 'INVALID_JSON', 'JSON body 필수', cors);
    const auth = await kAuth.resolveGuid(env, body, { sigMsg: `procedure-change:${body.guid}:${body.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const id = String(body.template_id || '');
    if (!/^[A-Za-z0-9]{10,20}$/.test(id)) return err(400, 'INVALID_ID', 'template_id 가 필요합니다', cors);
    const rawList = Array.isArray(body.changes) ? body.changes.slice(0, 10) : [];
    if (!rawList.length) return err(400, 'MISSING_CHANGES', 'changes 가 필요합니다', cors);
    const tr = await fetchImpl(`${col}/${id}`, { headers: await headers() });
    if (!tr.ok) return err(404, 'NO_TEMPLATE', '템플릿을 찾지 못했습니다', cors);
    const tpl = await tr.json();
    if (tpl.approval !== 'approved') return err(409, 'NOT_APPROVED', '승인된 템플릿에 대해서만 수정을 올릴 수 있습니다', cors);
    const by = (await sha256Hex('task-procedure:' + auth.guid)).slice(0, 32);
    const dh = await headers();
    const today = new Date(now()).toISOString().slice(0, 10);
    const results = [], applyNow = [];
    for (const raw of rawList) {
      const s = sanitizeChange(raw);
      if (!s.ok) { results.push({ ok: false, code: s.code }); continue; }
      const c = s.change;
      const pii = findPersonalData({ set: c.set, step: c.step, reason: c.reason });
      if (pii) { results.push({ ok: false, code: 'PERSONAL_DATA' }); continue; }
      const t = triageChange(c, tpl);
      if (t.triage === 'ignore') { results.push({ triage: 'ignore', reason: t.reason }); continue; }
      if (t.triage === 'apply') { applyNow.push(c); results.push({ triage: 'apply', reason: t.reason }); continue; }
      const key = (await sha256Hex(changeKey(c))).slice(0, 32);
      const dup = await fetchImpl(`${dcol}?perPage=1&filter=${encodeURIComponent(`submitted_by='${by}' && task_stem='${quote(tpl.task_stem)}' && template_version=${tpl.version} && patch_key='${key}'`)}`, { headers: dh });
      if (dup.ok && ((await dup.json()).items || []).length) { results.push({ triage: 'verify', duplicate: true }); continue; }   // 같은 사용자의 같은 수정은 한 번만 센다
      const rec = { task_stem: tpl.task_stem, template_id: tpl.id, template_version: tpl.version, step_seq: c.seq || c.after_seq || 0, kind: changeKind(c), site: String(c.set?.site || c.step?.site || '').slice(0, 60),
        note: (c.reason || t.reason || '수정').slice(0, 300), review: 'pending', submitted_by: by, triage: 'verify', patch: c, patch_key: key };
      const res = await fetchImpl(dcol, { method: 'POST', headers: dh, body: JSON.stringify(rec) });
      if (!res.ok) { results.push({ ok: false, code: 'SAVE_FAILED' }); continue; }
      const mine = await res.json();
      // 서로 다른 사용자 promoteMin 명이 같은 수정을 보고했는가
      const same = await fetchImpl(`${dcol}?perPage=100&filter=${encodeURIComponent(`task_stem='${quote(tpl.task_stem)}' && template_version=${tpl.version} && patch_key='${key}' && review='pending'`)}`, { headers: dh });
      const rows = same.ok ? ((await same.json()).items || []) : [mine];
      const users = new Set(rows.map((r) => r.submitted_by));
      if (users.size >= promoteMin) { applyNow.push({ ...c, _promote: rows.map((r) => r.id) }); results.push({ triage: 'verify', users: users.size, promoted: true }); }
      else results.push({ triage: 'verify', users: users.size, need: promoteMin });
    }
    let applied = null;
    if (applyNow.length) {
      const made = applyChanges(tpl, applyNow.map(({ _promote, ...c }) => c), today);
      if (!made.ok) { for (const r of results) if (r.triage === 'apply') { r.triage = 'verify'; r.reason = made.message; } }
      else {
        const latest = (await list(`task_stem='${quote(tpl.task_stem)}' && variant='${quote(tpl.variant || '')}'`, 1))[0];
        const rec = { ...made.record, stage: tpl.stage, approval: 'approved', version: (latest?.version || tpl.version) + 1, submitted_by: tpl.submitted_by || by, reviewed_by: 'auto:sp',
          review_note: ('수정 반영: ' + applyNow.map((c) => `${c.op}${c.seq ? ' ' + c.seq + '단계' : ''}`).join(', ')).slice(0, 500) };
        const res = await fetchImpl(col, { method: 'POST', headers: dh, body: JSON.stringify(rec) });
        if (res.ok) {
          applied = { id: (await res.json()).id, version: rec.version };
          for (const c of applyNow) for (const rid of c._promote || []) await fetchImpl(`${dcol}/${rid}`, { method: 'PATCH', headers: dh, body: JSON.stringify({ review: 'merged' }) });
          for (const c of applyNow.filter((x) => !x._promote)) await fetchImpl(dcol, { method: 'POST', headers: dh, body: JSON.stringify({ task_stem: tpl.task_stem, template_id: tpl.id, template_version: tpl.version, step_seq: c.seq || 0, kind: changeKind(c), site: String(c.set?.site || '').slice(0, 60), note: (c.reason || '즉시 반영').slice(0, 300), review: 'merged', submitted_by: by, triage: 'apply', patch: c, patch_key: (await sha256Hex(changeKey(c))).slice(0, 32) }) });   // 감사 기록
        } else for (const r of results) if (r.triage === 'apply') { r.triage = 'verify'; r.reason = '새 판을 저장하지 못함'; }
      }
    }
    return json({ ok: true, results, applied }, 200, cors);
  }

  async function deviation(request, env, cors) {
    const body = await request.json().catch(() => null);
    if (!body) return err(400, 'INVALID_JSON', 'JSON body 필수', cors);
    const auth = await kAuth.resolveGuid(env, body, { sigMsg: `procedure-deviation:${body.guid}:${body.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const made = sanitizeDeviation(body.deviation);
    if (!made.ok) return err(400, made.code, made.message, cors);
    const by = (await sha256Hex('task-procedure:' + auth.guid)).slice(0, 32);
    const dh = await headers();
    const q = (f) => `${dcol}?perPage=${MAX_DEVIATIONS_PER_USER}&filter=${encodeURIComponent(f)}`;
    const pend = await fetchImpl(q(`submitted_by='${by}' && review='pending'`), { headers: dh });
    if (pend.ok && ((await pend.json()).items || []).length >= MAX_DEVIATIONS_PER_USER) return err(429, 'TOO_MANY_PENDING', '검토를 기다리는 차이 기록이 너무 많습니다', cors);
    const r = made.record;
    const dup = await fetchImpl(q(`submitted_by='${by}' && task_stem='${quote(r.task_stem)}' && template_version=${r.template_version} && step_seq=${r.step_seq} && kind='${r.kind}'`), { headers: dh });
    if (dup.ok && ((await dup.json()).items || []).length) return json({ ok: true, duplicate: true }, 200, cors);   // 이미 냈다 — 다시 세지 않는다
    const res = await fetchImpl(dcol, { method: 'POST', headers: dh, body: JSON.stringify({ ...r, submitted_by: by }) });
    if (!res.ok) return err(502, 'SAVE_FAILED', '저장하지 못했습니다', cors);
    return json({ ok: true, id: (await res.json()).id, review: 'pending' }, 200, cors);
  }

  async function adminDeviations(url, cors) {
    const rv = url.searchParams.get('review') || 'pending';
    if (!['pending', 'accepted', 'rejected', 'merged'].includes(rv)) return err(400, 'INVALID_REVIEW', 'review 값이 잘못되었습니다', cors);
    const res = await fetchImpl(`${dcol}?perPage=500&filter=${encodeURIComponent(`review='${rv}'`)}`, { headers: await headers() });
    if (!res.ok) throw new Error('L1 ' + res.status);
    return json({ ok: true, groups: groupDeviations((await res.json()).items || []) }, 200, cors);
  }

  async function reviewDeviations(request, who, cors) {
    const body = await request.json().catch(() => null);
    const ids = (Array.isArray(body?.ids) ? body.ids : []).filter((i) => /^[A-Za-z0-9]{10,20}$/.test(String(i))).slice(0, 100);
    if (!ids.length) return err(400, 'INVALID_ID', 'ids 가 필요합니다', cors);
    if (!['accepted', 'rejected', 'merged'].includes(body.review)) return err(400, 'INVALID_REVIEW', 'review 는 accepted·rejected·merged', cors);
    const h = await headers();
    for (const id of ids) {
      const res = await fetchImpl(`${dcol}/${id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ review: body.review }) });
      if (!res.ok) return err(502, 'REVIEW_FAILED', '검토 결과를 저장하지 못했습니다', cors);
    }
    return json({ ok: true, count: ids.length, review: body.review, by: who }, 200, cors);
  }

  async function adminList(url, cors) {
    const a = url.searchParams.get('approval') || 'pending';
    if (!['pending', 'approved', 'rejected', 'retired', 'trial'].includes(a)) return err(400, 'INVALID_APPROVAL', 'approval 값이 잘못되었습니다', cors);
    return json({ ok: true, items: await list(`approval='${a}'`) }, 200, cors);
  }

  async function review(request, who, cors) {
    const body = await request.json().catch(() => null);
    const id = String(body?.id || '');
    if (!/^[A-Za-z0-9]{10,20}$/.test(id)) return err(400, 'INVALID_ID', 'id 가 필요합니다', cors);
    if (!['approved', 'rejected', 'retired'].includes(body.approval)) return err(400, 'INVALID_APPROVAL', 'approval 은 approved·rejected·retired', cors);
    if (body.stage !== undefined && !STAGES.includes(body.stage)) return err(400, 'INVALID_STAGE', 'stage 는 draft·received·completed', cors);
    const note = String(body.note || '').slice(0, 500);
    if (findPersonalData(note)) return err(400, 'PERSONAL_DATA', '검토 메모에 개인 자료를 적을 수 없습니다', cors);
    const patch = { approval: body.approval, reviewed_by: who, review_note: note, ...(body.stage ? { stage: body.stage } : {}) };
    const res = await fetchImpl(`${col}/${id}`, { method: 'PATCH', headers: await headers(), body: JSON.stringify(patch) });
    if (!res.ok) return err(res.status === 404 ? 404 : 502, 'REVIEW_FAILED', '검토 결과를 저장하지 못했습니다', cors);
    return json({ ok: true, id, ...patch }, 200, cors);
  }

  return {
    async handle(request, url, env, cors) {
      const p = url.pathname, m = request.method;
      try {
        if (p === '/procedures/search' && m === 'GET') return await search(url, cors);
        if (p === '/procedures/plan' && m === 'POST') return await plan(request, env, cors);
        if (p === '/procedures/draft' && m === 'POST') return await draft(request, env, cors);
        if (p === '/procedures/final' && m === 'POST') return await final(request, env, cors);
        if (p === '/procedures/change' && m === 'POST') return await change(request, env, cors);
        if (p === '/procedures/deviation' && m === 'POST') return await deviation(request, env, cors);
        if (p === '/admin/procedures' || p.startsWith('/admin/procedures/')) {
          const admin = await requireAdmin(request, env);
          if (!admin) return err(401, 'ADMIN_AUTH_REQUIRED', '관리자 인증이 필요합니다(/admin/login)', cors);
          if (p === '/admin/procedures/deviations' && m === 'GET') return await adminDeviations(url, cors);
          if (p === '/admin/procedures/deviations/review' && m === 'POST') return await reviewDeviations(request, String(admin?.admin || admin?.email || 'admin').slice(0, 100), cors);
          if (p === '/admin/procedures' && m === 'GET') return await adminList(url, cors);
          if (p === '/admin/procedures/review' && m === 'POST') return await review(request, String(admin?.admin || admin?.email || 'admin').slice(0, 100), cors);
        }
        return err(404, 'NOT_FOUND', '없는 경로입니다', cors);
      } catch {
        return err(503, 'STORE_UNAVAILABLE', '절차 DB를 사용할 수 없습니다(컬렉션 미생성 또는 L1 오류)', cors);
      }
    },
  };
}
