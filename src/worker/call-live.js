// src/worker/call-live.js — 나비 전화(실제 이용자 통화) 시작·조회 (2026-12-11 준비 단계 — 배포·연결 전, Cloudflare 설정은 건드리지 않는다)
// 시험 통화(call-handler.js 의 handleCallTestStart)와 같은 웹훅(/call/twiml·turn·status·recording)을 쓰되, 시작은 로그인한 이용자의 요청으로 하고
// 발신 대상을 안전장치로 좁힌다: ① 국내 유선·인터넷전화·대표번호만(긴급·휴대전화·유료·국제 제외) ② 이용자별 하루 한도 ③ 이용자가 "이 통화를 걸어도 좋다"고 확인한 요청만(confirm:true)
// ④ 첫마디에 AI 비서·기록 고지(AI_DISCLOSURE) ⑤ 결과는 만든 이용자만 조회. 발신번호(TWILIO_FROM)는 Twilio 에 인증된 번호(이용자 본인 번호 등)여야 한다.
// 실제 통화는 이 저장소에서 검증하지 못했다(시험은 가짜 Twilio·KV 로 한다).
export const DAILY_LIMIT = 5;
const nz = (s) => String(s == null ? '' : s).replace(/\D/g, '');
const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>{}\[\]"'&]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const json = (o, status, cors) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...(cors || {}) } });

/** 국내 전화번호를 +82 형식으로 바꾸고 걸어도 되는 번호인지 가린다 → { ok, e164, reason } */
export function checkDestination(phone) {
  const d = nz(phone);
  if (!d) return { ok: false, reason: '전화번호가 없습니다' };
  if (/^(0?(112|119|110|113|117|118|122|125|120|182)|0(112|119|113|117|118))$/.test(d) || /^1\d{2}$/.test(d)) return { ok: false, reason: '긴급·신고·안내 번호에는 걸지 않습니다' };
  if (/^(010|011|016|017|018|019)/.test(d)) return { ok: false, reason: '휴대전화에는 걸지 않습니다(기관 번호만)' };
  if (/^(060|080|700|00|0130)/.test(d)) return { ok: false, reason: '유료·수신자부담·국제 번호에는 걸지 않습니다' };
  const n = d.startsWith('82') && d.length >= 10 ? '0' + d.slice(2) : d;
  if (/^0(2|[3-6]\d|70)\d{7,8}$/.test(n) && n.length >= 9 && n.length <= 11) return { ok: true, e164: '+82' + n.slice(1) };
  if (/^1[5-8]\d{2}\d{4}$/.test(n)) return { ok: true, e164: '+82' + n };   // 대표번호(15xx-xxxx 등) — 국번 없는 8자리
  return { ok: false, reason: '기관 전화번호 형식이 아닙니다' };
}

/** 이용자별 하루 한도를 하나 쓴다 → { ok, used, limit }. KV 는 CALL_KV. */
export async function reserveCall(kv, guid, now = new Date(), limit = DAILY_LIMIT) {
  const day = new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);   // 한국 날짜
  const key = `q:${clean(guid, 80)}:${day}`;
  const used = Number(await kv.get(key)) || 0;
  if (used >= limit) return { ok: false, used, limit };
  await kv.put(key, String(used + 1), { expirationTtl: 2 * 86400 });
  return { ok: true, used: used + 1, limit };
}

const sid16 = () => [...crypto.getRandomValues(new Uint8Array(8))].map((x) => x.toString(16).padStart(2, '0')).join('');

/** POST /call/start { agency, dept, ask[], phone, purpose, userName, confirm:true } */
export async function handleCallLiveStart(request, env, cors, { resolveAuth, fetchFn = fetch, now = new Date() } = {}) {
  let body; try { body = await request.json(); } catch { return json({ ok: false, error: 'BAD_JSON' }, 400, cors); }
  const auth = await resolveAuth(body);
  if (!auth || !auth.ok || !auth.guid) return json({ ok: false, error: (auth && auth.code) || 'UNAUTHORIZED', message: (auth && auth.message) || '로그인이 필요합니다.' }, (auth && auth.status) || 401, cors);
  if (body.confirm !== true) return json({ ok: false, error: 'CONFIRM_REQUIRED', message: '이용자가 통화를 승인해야 합니다.' }, 400, cors);
  const miss = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'PUBLIC_BASE_URL'].filter((k) => !env[k]);
  if (miss.length || !env.CALL_KV) return json({ ok: false, error: 'CALL_NOT_CONFIGURED', missing: [...miss, ...(env.CALL_KV ? [] : ['CALL_KV'])] }, 503, cors);
  const dest = checkDestination(body.phone);
  if (!dest.ok) return json({ ok: false, error: 'BAD_DESTINATION', message: dest.reason }, 400, cors);
  const agency = clean(body.agency, 60), dept = clean(body.dept, 60);
  const asks = (Array.isArray(body.ask) ? body.ask : []).slice(0, 5).map((x) => clean(x, 120)).filter(Boolean);
  if (!agency || !asks.length) return json({ ok: false, error: 'BAD_REQUEST', message: '기관 이름과 물어볼 내용이 필요합니다.' }, 400, cors);
  const q = await reserveCall(env.CALL_KV, auth.guid, now);
  if (!q.ok) return json({ ok: false, error: 'DAILY_LIMIT', message: `하루 ${q.limit}건까지 걸 수 있습니다.` }, 429, cors);
  const id = sid16(), base = env.PUBLIC_BASE_URL.replace(/\/$/, '');
  const name = [agency, dept].filter(Boolean).join(' ');
  const callAuth = { agencyCode: nz(body.phone), deptCode: nz(body.phone), agencyName: name, deptName: dept || agency, purpose: clean(body.purpose, 80) || '문의', questions: asks, direct: true, userName: clean(body.userName, 20) || '이용자', live: true };
  await env.CALL_KV.put('s:' + id, JSON.stringify({ id, auth: callAuth, owner: auth.guid, turns: [], asked: 0, silent: 0, startedAt: now.getTime(), state: 'starting', approvedBy: 'user(confirm)' }), { expirationTtl: 3600 });
  const form = new URLSearchParams({ To: dest.e164, From: env.TWILIO_FROM, Url: `${base}/call/twiml?s=${id}`, Method: 'POST', StatusCallback: `${base}/call/status?s=${id}`, StatusCallbackEvent: 'completed', Record: 'true', RecordingChannels: 'dual', RecordingStatusCallback: `${base}/call/recording?s=${id}` });
  const res = await fetchFn(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Calls.json`, { method: 'POST', headers: { Authorization: 'Basic ' + btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  if (!res.ok) { const t = await res.text().catch(() => ''); return json({ ok: false, error: 'TWILIO_REJECTED', status: res.status, detail: t.slice(0, 200) }, 502, cors); }
  return json({ ok: true, session: id, remaining: q.limit - q.used }, 200, cors);
}

/** POST /call/result { session } — 통화를 시작한 이용자만 */
export async function handleCallLiveResult(request, env, cors, { resolveAuth } = {}) {
  let body; try { body = await request.json(); } catch { return json({ ok: false, error: 'BAD_JSON' }, 400, cors); }
  const auth = await resolveAuth(body);
  if (!auth || !auth.ok || !auth.guid) return json({ ok: false, error: 'UNAUTHORIZED' }, 401, cors);
  const id = /^[a-f0-9]{16}$/.test(String(body.session || '')) ? body.session : null;
  if (!id || !env.CALL_KV) return json({ ok: false, error: 'BAD_REQUEST' }, 400, cors);
  const raw = await env.CALL_KV.get('s:' + id); const s = raw ? JSON.parse(raw) : null;
  if (!s || s.owner !== auth.guid) return json({ ok: false, error: 'NOT_FOUND' }, 404, cors);   // 남의 통화는 있는지도 알려 주지 않는다
  return json({ ok: true, state: s.state, result: s.result || null }, 200, cors);
}
