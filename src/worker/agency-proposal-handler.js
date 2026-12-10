// 기관·부서 SP 갱신 제안 API — 컬렉션 agency_proposals(L1 PocketBase, 규칙 전부 null; Worker 만 관리자 토큰으로 읽고 쓴다)
//   POST /agency-proposals/submit        로그인 사용자. multipart(파일 첨부) 또는 JSON. 작성자는 로그인 정보로 서버가 정한다(본문의 이름은 무시).
//   POST /agency-proposals/list          로그인 사용자. { code } → 그 기관의 제안 이력(작성자는 가린 이름, 제출·검토·갱신 날짜)
//   GET  /admin/agency-proposals         관리자 Bearer. ?status=submitted — 실명·근거 포함
//   POST /admin/agency-proposals/verify  관리자 Bearer. { id } — 사실 확인 SP 실행(제출 직후 자동으로도 돈다)
//   GET  /admin/agency-proposals/file    관리자 Bearer. ?id=&name= — 첨부 파일 내려받기
//   POST /admin/agency-proposals/review  관리자 Bearer. { id, status, note?, applied_ver? } — 검증 SP/검토자 결과 기록. 검토일·갱신일은 서버가 찍는다
//   POST /agency-proposals/my-sanctions  로그인 사용자. 본인 제재 목록(사유·기한·이의 신청 가능 여부)
//   POST /agency-proposals/appeal        로그인 사용자. { id, text } — 제재 한 건에 1회, 통지일부터 14일 이내
//   GET  /admin/proposer-sanctions       관리자. ?appeal=pending 이면 이의 접수 중인 것만
//   POST /admin/proposer-sanctions/impose  관리자. { proposal_id, reason, grave? } — 단계는 서버가 정한다(경고→정지 30일→제명, 중대 사유는 바로 제명)
//   POST /admin/proposer-sanctions/decide  관리자. { id, result:'upheld'|'lifted', note } — 이의 신청 결과
// 제안은 검토 대기(submitted)로만 쌓이며 SP·agency-duties.json 에 자동 반영하지 않는다.
import { sanitizeProposal, checkFiles, listView, REVIEW_STATUSES, MAX_PER_DAY } from './agency-proposal.js';
import { nextKind, activeBlock, buildSanction, canAppeal, sanctionView, fmt, KINDS } from './agency-sanction.js';

const json = (body, status, cors = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
const err = (status, code, message, cors) => json({ ok: false, code, message }, status, cors);
const quote = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function sha256Hex(s) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function makeAgencyProposalHandler({ kAuth, requireAdmin, base, getToken, now = () => Date.now(), fetchImpl = (...a) => fetch(...a), verify = null, afterSubmit = null }) {
  const col = `${base}/api/collections/agency_proposals/records`;
  const scol = `${base}/api/collections/proposer_sanctions/records`;
  const auth_h = async (json_ = true) => ({ 'Authorization': 'Bearer ' + (await getToken()), ...(json_ ? { 'Content-Type': 'application/json' } : {}) });

  async function readBody(request) {
    const ct = request.headers.get('content-type') || '';
    if (ct.includes('multipart/form-data')) {
      const fd = await request.formData();
      const fields = {}, files = [];
      for (const [k, v] of fd.entries()) {
        if (typeof v === 'string') fields[k] = v;
        else if (k === 'files' && v && v.size > 0) files.push(v);
      }
      return { fields, files };
    }
    const b = await request.json().catch(() => null);
    return b ? { fields: b, files: [] } : null;
  }
  async function realName(guid) {
    try {
      const r = await fetchImpl(`${base}/api/collections/profiles/records?filter=${encodeURIComponent(`guid='${quote(guid)}'`)}&perPage=1`, { headers: await auth_h() });
      const p = r.ok ? (await r.json()).items?.[0] : null;
      return String(p?.real_name || p?.name || p?.extra?.core?.name || '').slice(0, 40);
    } catch { return ''; }
  }

  async function sanctionsOf(by) {
    const r = await fetchImpl(`${scol}?perPage=50&sort=-created&filter=${encodeURIComponent(`by='${quote(by)}'`)}`, { headers: await auth_h() });
    if (!r.ok) throw new Error('SANCTIONS_UNAVAILABLE');
    return (await r.json()).items || [];
  }
  const byOf = async (guid) => (await sha256Hex('agency-proposal:' + guid)).slice(0, 32);

  async function submit(request, env, cors) {
    const got = await readBody(request);
    if (!got) return err(400, 'INVALID_BODY', '요청 본문이 올바르지 않습니다', cors);
    const { fields, files } = got;
    const auth = await kAuth.resolveGuid(env, fields, { sigMsg: `agency-proposal:${fields.guid}:${fields.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const s = sanitizeProposal(fields);
    if (!s.ok) return err(400, s.code, s.message, cors);
    const f = checkFiles(files);
    if (!f.ok) return err(400, f.code, f.message, cors);
    const by = (await sha256Hex('agency-proposal:' + auth.guid)).slice(0, 32);
    const blk = activeBlock(await sanctionsOf(by), now());
    if (blk) {
      const v = sanctionView(blk, now());
      return json({ ok: false, code: 'SANCTIONED', message: blk.kind === 'expel' ? '제안 제출이 영구 제한되어 있습니다. 이의 신청은 제안 페이지에서 할 수 있습니다.' : `제안 제출이 ${v.ends_at}까지 정지되어 있습니다.`, sanction: v }, 403, cors);
    }
    const since = new Date(now() - 24 * 3600 * 1000).toISOString().replace('T', ' ');
    const cnt = await fetchImpl(`${col}?perPage=1&filter=${encodeURIComponent(`by='${by}' && created>='${since}'`)}`, { headers: await auth_h() });
    if (cnt.ok && ((await cnt.json()).totalItems || 0) >= MAX_PER_DAY) return err(429, 'DAILY_LIMIT', `하루에 ${MAX_PER_DAY}건까지 제출할 수 있습니다`, cors);
    const fd = new FormData();
    const v = s.value;
    fd.set('code', v.code); fd.set('change_type', v.change_type); fd.set('target', v.target);
    fd.set('before_text', v.before_text); fd.set('after_text', v.after_text); fd.set('reason', v.reason);
    fd.set('evidence_urls', JSON.stringify(v.evidence_urls)); fd.set('effective_date', v.effective_date ? v.effective_date + ' 00:00:00.000Z' : '');
    fd.set('base_ver', v.base_ver); fd.set('warn_ver', v.warn_ver); fd.set('consented_at', new Date(now()).toISOString().replace('T', ' '));
    fd.set('status', 'submitted'); fd.set('by', by); fd.set('by_name', await realName(auth.guid));
    for (const file of files) fd.append('attachments', file, String(file.name || 'file').replace(/[^\w.\-가-힣]/g, '_').slice(0, 80));
    const res = await fetchImpl(col, { method: 'POST', headers: await auth_h(false), body: fd });
    if (!res.ok) return err(502, 'SAVE_FAILED', '제안서를 저장하지 못했습니다', cors);
    const rec = await res.json();
    if (afterSubmit) { try { afterSubmit(rec.id, verifyOne); } catch { /* 검증은 나중에 관리자가 다시 돌릴 수 있다 */ } }
    return json({ ok: true, id: rec.id, status: 'submitted', submitted_at: String(rec.created || '').slice(0, 10) }, 200, cors);
  }

  async function list(request, env, cors) {
    const got = await readBody(request);
    if (!got) return err(400, 'INVALID_BODY', '요청 본문이 올바르지 않습니다', cors);
    const auth = await kAuth.resolveGuid(env, got.fields, { sigMsg: `agency-proposal-list:${got.fields.guid}:${got.fields.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const code = String(got.fields.code || '');
    if (!/^0\d{9}$/.test(code)) return err(400, 'BAD_CODE', '기관·부서 코드가 올바르지 않습니다', cors);
    const by = (await sha256Hex('agency-proposal:' + auth.guid)).slice(0, 32);
    const res = await fetchImpl(`${col}?perPage=100&sort=-created&filter=${encodeURIComponent(`code='${code}'`)}`, { headers: await auth_h() });
    if (!res.ok) return err(502, 'LIST_FAILED', '제안 이력을 불러오지 못했습니다', cors);
    const items = ((await res.json()).items || []).map((r) => listView(r, by));
    return json({ ok: true, code, items }, 200, cors);
  }

  async function mySanctions(request, env, cors) {
    const got = await readBody(request);
    if (!got) return err(400, 'INVALID_BODY', '요청 본문이 올바르지 않습니다', cors);
    const auth = await kAuth.resolveGuid(env, got.fields, { sigMsg: `agency-proposal-sanctions:${got.fields.guid}:${got.fields.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const items = (await sanctionsOf(await byOf(auth.guid))).map((x) => sanctionView(x, now()));
    return json({ ok: true, items }, 200, cors);
  }
  async function appeal(request, env, cors) {
    const got = await readBody(request);
    if (!got) return err(400, 'INVALID_BODY', '요청 본문이 올바르지 않습니다', cors);
    const auth = await kAuth.resolveGuid(env, got.fields, { sigMsg: `agency-proposal-appeal:${got.fields.guid}:${got.fields.ts}` });
    if (!auth.ok) return err(auth.status, auth.code, auth.message, cors);
    const id = String(got.fields.id || ''), text = String(got.fields.text || '').trim();
    if (!/^[a-z0-9]{15}$/.test(id)) return err(400, 'BAD_ID', '제재 번호가 올바르지 않습니다', cors);
    if (text.length < 10) return err(400, 'TEXT_REQUIRED', '이의 사유를 10자 이상 적어 주세요', cors);
    const g = await fetchImpl(`${scol}/${id}`, { headers: await auth_h() });
    if (!g.ok) return err(404, 'NOT_FOUND', '제재를 찾지 못했습니다', cors);
    const rec = await g.json();
    if (rec.by !== await byOf(auth.guid)) return err(404, 'NOT_FOUND', '제재를 찾지 못했습니다', cors);   // 남의 제재는 있는지조차 알려 주지 않는다
    const c = canAppeal(rec, now());
    if (!c.ok) return err(409, c.code, c.message, cors);
    const w = await fetchImpl(`${scol}/${id}`, { method: 'PATCH', headers: await auth_h(), body: JSON.stringify({ appeal_text: text.slice(0, 2000), appeal_at: fmt(now()) }) });
    if (!w.ok) return err(502, 'SAVE_FAILED', '이의 신청을 저장하지 못했습니다', cors);
    return json({ ok: true, id, appealed_at: fmt(now()).slice(0, 10) }, 200, cors);
  }
  async function adminSanctions(url, cors) {
    const pend = url.searchParams.get('appeal') === 'pending';
    const f = pend ? "&filter=" + encodeURIComponent("appeal_at!='' && appeal_result=''") : '';
    const r = await fetchImpl(`${scol}?perPage=100&sort=-created${f}`, { headers: await auth_h() });
    if (!r.ok) return err(502, 'LIST_FAILED', '제재 목록을 불러오지 못했습니다', cors);
    return json({ ok: true, items: (await r.json()).items || [] }, 200, cors);
  }
  async function impose(request, who, cors) {
    const b = await request.json().catch(() => null);
    if (!b || !/^[a-z0-9]{15}$/.test(String(b.proposal_id || ''))) return err(400, 'BAD_ID', '제안 번호가 올바르지 않습니다', cors);
    const reason = String(b.reason || '').trim();
    if (reason.length < 5) return err(400, 'REASON_REQUIRED', '제출자에게 알릴 사유를 적어 주세요', cors);
    const g = await fetchImpl(`${col}/${b.proposal_id}`, { headers: await auth_h() });
    if (!g.ok) return err(404, 'NOT_FOUND', '제안을 찾지 못했습니다', cors);
    const by = (await g.json()).by;
    const hist = await sanctionsOf(by);
    if (hist.some((x) => x.proposal_id === b.proposal_id && x.status !== 'lifted')) return err(409, 'ALREADY_SANCTIONED', '이 제안에는 이미 제재가 있습니다', cors);
    const kind = nextKind(hist, b.grave === true);
    const rec = buildSanction({ by, kind, reason, proposal_id: b.proposal_id, nowMs: now() });
    const w = await fetchImpl(scol, { method: 'POST', headers: await auth_h(), body: JSON.stringify({ ...rec, decided_by: String(who).slice(0, 100) }) });
    if (!w.ok) return err(502, 'SAVE_FAILED', '제재를 저장하지 못했습니다', cors);
    return json({ ok: true, kind, kind_label: KINDS[kind], ends_at: rec.ends_at.slice(0, 10), appeal_deadline: rec.appeal_deadline.slice(0, 10) }, 200, cors);
  }
  async function decide(request, who, cors) {
    const b = await request.json().catch(() => null);
    if (!b || !/^[a-z0-9]{15}$/.test(String(b.id || ''))) return err(400, 'BAD_ID', 'id 가 올바르지 않습니다', cors);
    if (!['upheld', 'lifted'].includes(b.result)) return err(400, 'BAD_RESULT', '결과는 유지(upheld) 또는 해제(lifted)입니다', cors);
    const note = String(b.note || '').trim();
    if (note.length < 5) return err(400, 'NOTE_REQUIRED', '제출자에게 알릴 결정 사유를 적어 주세요', cors);
    const g = await fetchImpl(`${scol}/${b.id}`, { headers: await auth_h() });
    if (!g.ok) return err(404, 'NOT_FOUND', '제재를 찾지 못했습니다', cors);
    const cur = await g.json();
    if (!cur.appeal_at) return err(409, 'NO_APPEAL', '이의 신청이 없습니다', cors);
    if (cur.appeal_result) return err(409, 'ALREADY_DECIDED', '이미 결정했습니다', cors);
    const patch = { appeal_result: b.result, appeal_note: note.slice(0, 1000), decided_by: String(who).slice(0, 100), decided_at: fmt(now()) };
    if (b.result === 'lifted') patch.status = 'lifted';
    const w = await fetchImpl(`${scol}/${b.id}`, { method: 'PATCH', headers: await auth_h(), body: JSON.stringify(patch) });
    if (!w.ok) return err(502, 'SAVE_FAILED', '결정을 저장하지 못했습니다', cors);
    return json({ ok: true, id: b.id, ...patch }, 200, cors);
  }

  // 사실 확인 SP 실행 → 결과를 기록(verified_at 은 이때 찍힌다). 모델이 통과라 해도 규칙으로 낮출 수 있고, 반영(published)은 하지 않는다.
  async function verifyOne(id) {
    if (!verify) return { ok: false, code: 'VERIFY_UNAVAILABLE' };
    const g = await fetchImpl(`${col}/${id}`, { headers: await auth_h() });
    if (!g.ok) return { ok: false, code: 'NOT_FOUND' };
    const rec = await g.json();
    if (!['submitted', 'hold'].includes(rec.status)) return { ok: false, code: 'ALREADY_REVIEWED' };
    const by = rec.by;
    let history = {};
    try {
      const h = await fetchImpl(`${col}?perPage=50&filter=${encodeURIComponent(`by='${quote(by)}'`)}`, { headers: await auth_h() });
      const items = h.ok ? (await h.json()).items || [] : [];
      history = { 제출_수: items.length, 반려_수: items.filter((x) => x.status === 'rejected').length, 서로_다른_기관_수: new Set(items.map((x) => x.code)).size };
    } catch { /* 이력 없이 진행 */ }
    const out = await verify({ proposal: rec, history, fileCount: (rec.attachments || []).length, files: rec.attachments || [] });
    const stamp = new Date(now()).toISOString().replace('T', ' ');
    const patch = { status: out.status, verdict_note: out.note, verdict_json: out.verdict_json, verified_at: stamp, reviewed_by: 'AGENCY-PROPOSAL-VERIFY v1.0' };
    if (out.classified && rec.change_type === 'correction' && rec.target === 'other') { patch.change_type = out.classified.change_type; patch.target = out.classified.target; patch.verdict_json = { ...(out.verdict_json || {}), auto_classified: true }; }   // 사용자가 고르지 않은 제안: 모델의 분류를 저장
    const w = await fetchImpl(`${col}/${id}`, { method: 'PATCH', headers: await auth_h(), body: JSON.stringify(patch) });
    if (!w.ok) return { ok: false, code: 'SAVE_FAILED' };
    return { ok: true, id, status: out.status, note: out.note, verified_at: stamp };
  }
  async function fileToken() {
    const r = await fetchImpl(`${base}/api/files/token`, { method: 'POST', headers: await auth_h() });
    return r.ok ? (await r.json()).token : null;
  }

  async function adminList(url, cors) {
    const st = String(url.searchParams.get('status') || '').replace(/[^a-z_]/g, '');
    const res = await fetchImpl(`${col}?perPage=100&sort=-created${st ? '&filter=' + encodeURIComponent(`status='${st}'`) : ''}`, { headers: await auth_h() });
    if (!res.ok) return err(502, 'LIST_FAILED', '목록을 불러오지 못했습니다', cors);
    return json({ ok: true, items: (await res.json()).items || [] }, 200, cors);
  }

  async function review(request, who, cors) {
    const b = await request.json().catch(() => null);
    if (!b || !/^[a-z0-9]{15}$/.test(String(b.id || ''))) return err(400, 'BAD_ID', 'id 가 올바르지 않습니다', cors);
    if (!REVIEW_STATUSES.includes(b.status)) return err(400, 'BAD_STATUS', '허용하지 않는 상태입니다', cors);
    const stamp = new Date(now()).toISOString().replace('T', ' ');
    const patch = { status: b.status, verdict_note: String(b.note || '').slice(0, 1000), reviewed_by: String(who).slice(0, 100) };
    if (['verified', 'hold', 'rejected', 'reviewed'].includes(b.status)) {   // 사실 확인 날짜: 이미 있으면(검증 SP가 먼저 돌았으면) 그대로 둔다
      const cur = await fetchImpl(`${col}/${b.id}`, { headers: await auth_h() });
      if (!cur.ok) return err(404, 'NOT_FOUND', '제안을 찾지 못했습니다', cors);
      if (!(await cur.json()).verified_at) patch.verified_at = stamp;
    }
    if (b.status === 'published') { patch.applied_at = stamp; patch.applied_ver = /^v\d+\.\d+$/.test(String(b.applied_ver || '')) ? b.applied_ver : ''; }
    const res = await fetchImpl(`${col}/${b.id}`, { method: 'PATCH', headers: await auth_h(), body: JSON.stringify(patch) });
    if (!res.ok) return err(res.status === 404 ? 404 : 502, 'REVIEW_FAILED', '검토 결과를 저장하지 못했습니다', cors);
    return json({ ok: true, id: b.id, ...patch }, 200, cors);
  }

  return {
    async handle(request, url, env, cors) {
      const p = url.pathname, m = request.method;
      try {
        if (p === '/agency-proposals/submit' && m === 'POST') return await submit(request, env, cors);
        if (p === '/agency-proposals/list' && m === 'POST') return await list(request, env, cors);
        if (p === '/agency-proposals/my-sanctions' && m === 'POST') return await mySanctions(request, env, cors);
        if (p === '/agency-proposals/appeal' && m === 'POST') return await appeal(request, env, cors);
        if (p === '/admin/proposer-sanctions' || p.startsWith('/admin/proposer-sanctions/')) {
          const admin = await requireAdmin(request, env);
          if (!admin) return err(401, 'ADMIN_AUTH_REQUIRED', '관리자 인증이 필요합니다(/admin/login)', cors);
          const who = String(admin?.admin || admin?.email || 'admin');
          if (p === '/admin/proposer-sanctions' && m === 'GET') return await adminSanctions(url, cors);
          if (p === '/admin/proposer-sanctions/impose' && m === 'POST') return await impose(request, who, cors);
          if (p === '/admin/proposer-sanctions/decide' && m === 'POST') return await decide(request, who, cors);
        }
        if (p === '/admin/agency-proposals' || p.startsWith('/admin/agency-proposals/')) {
          const admin = await requireAdmin(request, env);
          if (!admin) return err(401, 'ADMIN_AUTH_REQUIRED', '관리자 인증이 필요합니다(/admin/login)', cors);
          if (p === '/admin/agency-proposals' && m === 'GET') return await adminList(url, cors);
          if (p === '/admin/agency-proposals/verify' && m === 'POST') {
            const b = await request.json().catch(() => null);
            if (!b || !/^[a-z0-9]{15}$/.test(String(b.id || ''))) return err(400, 'BAD_ID', 'id 가 올바르지 않습니다', cors);
            const r = await verifyOne(b.id);
            return r.ok ? json(r, 200, cors) : err(r.code === 'NOT_FOUND' ? 404 : r.code === 'ALREADY_REVIEWED' ? 409 : 502, r.code, '사실 확인을 실행하지 못했습니다(' + r.code + ')', cors);
          }
          if (p === '/admin/agency-proposals/file' && m === 'GET') {
            const id = String(url.searchParams.get('id') || ''), name = String(url.searchParams.get('name') || '');
            if (!/^[a-z0-9]{15}$/.test(id) || !/^[\w.\-가-힣]{1,120}$/.test(name)) return err(400, 'BAD_FILE', '파일 지정이 올바르지 않습니다', cors);
            const tk = await fileToken(); if (!tk) return err(502, 'FILE_TOKEN_FAILED', '파일 열람 토큰을 받지 못했습니다', cors);
            const f = await fetchImpl(`${base}/api/files/agencyprop00001/${id}/${encodeURIComponent(name)}?token=${encodeURIComponent(tk)}`);
            if (!f.ok) return err(404, 'FILE_NOT_FOUND', '파일을 찾지 못했습니다', cors);
            return new Response(f.body, { status: 200, headers: { 'Content-Type': f.headers.get('content-type') || 'application/octet-stream', 'Content-Disposition': 'attachment', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...cors } });
          }
          if (p === '/admin/agency-proposals/review' && m === 'POST') return await review(request, String(admin?.admin || admin?.email || 'admin'), cors);
        }
        return err(404, 'NOT_FOUND', '없는 경로입니다', cors);
      } catch {
        return err(503, 'STORE_UNAVAILABLE', '제안 저장소를 사용할 수 없습니다(컬렉션 미생성 또는 L1 오류)', cors);
      }
    },
  };
}
