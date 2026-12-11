// src/worker/call-phone-search.js — 나비 전화: 기관 목록에 번호가 없을 때 웹 검색으로 대표 전화번호 후보를 찾는다(2026-12-11).
// 번호는 검색 결과에서 코드가 뽑는다(모델이 지어내지 않는다). 후보는 항상 "확인 필요" — 공식 사이트(go.kr 등) 여부를 함께 돌려준다.
const PHONE_RE = /(?<![\d-])(0(?:2|[3-6]\d))[-.\s)]{0,2}(\d{3,4})[-.\s](\d{4})(?![\d-])/g;   // 지역번호만(010 같은 휴대전화는 기관 번호가 아니다)
const OFFICIAL_RE = /(^|\.)(go\.kr|korea\.kr|gov\.kr|or\.kr|ac\.kr)$/i;
const nz = (s) => String(s == null ? '' : s).replace(/\s+/g, '');
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

export function hostOf(link) { try { return new URL(link).hostname; } catch { return ''; } }
export function phonesIn(text) {
  const out = []; const t = String(text || '');
  for (const m of t.matchAll(PHONE_RE)) out.push({ phone: `${m[1]}-${m[2]}-${m[3]}`, at: m.index });
  return out;
}
/** 검색 결과(_performWebSearchCore 의 반환)에서 후보를 뽑는다 → [{ phone, title, link, official, score }] 최대 3개 */
export function candidatesFromSearch(res, agency, dept) {
  const a = nz(agency), d = nz(dept); if (!res || !(a || d)) return [];
  const items = [];
  if (res.answer_box) items.push({ title: res.answer_box.title, text: res.answer_box.snippet, link: '' });
  if (res.knowledge_graph) items.push({ title: res.knowledge_graph.title, text: res.knowledge_graph.description, link: '' });
  (res.organic || []).forEach((o) => items.push({ title: o.title, text: o.snippet, link: o.link }));
  const best = new Map();
  items.forEach((it, i) => {
    const body = `${it.title || ''} ${it.text || ''}`, nzb = nz(body);
    const hasA = a && nzb.includes(a), hasD = d && nzb.includes(d);
    if (!hasA && !hasD) return;   // 찾는 기관·부서가 글에 없으면 다른 곳의 번호일 수 있다
    const host = hostOf(it.link), official = !!host && OFFICIAL_RE.test(host);
    phonesIn(body).forEach((p) => {
      // 번호 바로 앞(60자)에 부서 이름이 있으면 그 부서의 번호일 가능성이 높다
      const near = d && nz(body.slice(Math.max(0, p.at - 60), p.at)).includes(d);
      const score = (hasD ? 2 : 0) + (hasA ? 1 : 0) + (near ? 3 : 0) + (official ? 2 : 0) - i * 0.1;
      const cur = best.get(p.phone);
      if (!cur || score > cur.score) best.set(p.phone, { phone: p.phone, title: clean(it.title, 80), link: /^https?:\/\//.test(it.link || '') ? clean(it.link, 200) : '', official, score });
    });
  });
  return [...best.values()].sort((x, y) => y.score - x.score).slice(0, 3);
}

// ── 통화로 확인된 번호의 기록(2026-12-11) ─────────────────────────────
// 웹에서 찾은 번호로 통화가 연결되고 녹음에서 직원 목소리가 확인되면 GOV_DATA_KV 에 남긴다. 다음 조회는 웹 검색보다 먼저 이 기록을 보여 준다.
// 한 사람의 잘못된 보고가 모두에게 퍼지지 않도록 번호별 확인 횟수(n)를 세고, 많은 쪽을 앞에 둔다(기관 번호 형식만 받는다).
const KV_PREFIX = 'call-phone:v1:';
export const phoneKey = (agency, dept) => KV_PREFIX + nz(agency).slice(0, 60) + '|' + nz(dept).slice(0, 60);
export const validAgencyPhone = (p) => /^(?:02|0[3-6]\d)-\d{3,4}-\d{4}$/.test(String(p || ''));
export async function verifiedPhones(kv, agency, dept) {
  if (!kv || !nz(agency)) return [];
  let v; try { v = await kv.get(phoneKey(agency, dept), 'json'); } catch { return []; }
  const m = v && v.phones && typeof v.phones === 'object' ? v.phones : {};
  return Object.entries(m).filter(([p]) => validAgencyPhone(p)).map(([phone, e]) => ({ phone, n: Number(e && e.n) || 1, last: e && e.last || '', title: clean(e && e.title, 80), link: e && e.link || '' }))
    .sort((x, y) => y.n - x.n).slice(0, 3);
}
export async function recordVerifiedPhone(kv, { agency, dept, phone, title = '', link = '' }) {
  if (!kv || !nz(agency) || !validAgencyPhone(phone)) return false;
  const key = phoneKey(agency, dept);
  let v = null; try { v = await kv.get(key, 'json'); } catch { v = null; }
  const rec = v && v.phones ? v : { agency: clean(agency, 60), dept: clean(dept, 60), phones: {} };
  const cur = rec.phones[phone] || { n: 0 };
  rec.phones[phone] = { n: (Number(cur.n) || 0) + 1, last: new Date().toISOString().slice(0, 10), title: clean(title || cur.title, 80), link: /^https?:\/\//.test(link || cur.link || '') ? clean(link || cur.link, 200) : '' };
  const keep = Object.entries(rec.phones).sort((a, b) => b[1].n - a[1].n).slice(0, 5); rec.phones = Object.fromEntries(keep);
  await kv.put(key, JSON.stringify(rec));
  return true;
}

/** POST /call/find-phone  { agency, dept } → { ok, candidates, query } — 로그인한 사용자만(검색 비용·일일 한도) */
export async function handleFindPhone(request, env, cors, { resolveAuth, search, kv }) {
  const J = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', ...cors } });
  let body; try { body = await request.json(); } catch { return J({ ok: false, error: 'BAD_JSON', message: '요청 형식이 올바르지 않습니다.' }, 400); }
  const auth = await resolveAuth(body);
  if (!auth || !auth.ok) return J({ ok: false, error: (auth && auth.code) || 'UNAUTHORIZED', message: (auth && auth.message) || '로그인이 필요합니다.' }, (auth && auth.status) || 401);
  const agency = clean(body.agency, 60), dept = clean(body.dept, 60);
  if (!agency) return J({ ok: false, error: 'BAD_REQUEST', message: '기관 이름이 필요합니다.' }, 400);
  const known = await verifiedPhones(kv, agency, dept);   // 통화로 확인된 번호가 있으면 검색 비용 없이 먼저 돌려준다
  if (known.length) return J({ ok: true, via: 'verified', candidates: known.map((k) => ({ phone: k.phone, title: k.title, link: k.link, official: false, verified: true, n: k.n })) });
  const query = `${agency} ${dept} 전화번호`.replace(/\s+/g, ' ').trim();
  let res; try { res = await search(env, query); } catch (e) { return J({ ok: false, error: 'SEARCH_FAILED', message: '웹 검색에 실패했습니다.' }, 502); }
  if (!res || res.ok === false) return J({ ok: false, error: (res && res.error) || 'SEARCH_FAILED', message: (res && res.message) || '웹 검색에 실패했습니다.' }, (res && res.status) || 502);
  return J({ ok: true, query, candidates: candidatesFromSearch(res, agency, dept).map(({ score, ...c }) => c) });
}
