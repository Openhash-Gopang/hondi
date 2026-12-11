// 사용자 폰에서 직접 건 통화의 녹음 파일을 받아 문자로 바꾸고, 사용자 쪽 학습안(나만의 SP 메모)을 만든다.
// - 녹음은 사용자 폰(전화 앱 통화 녹음 또는 스피커폰+녹음기)에서 만들어져 사용자가 직접 올린다. 서버는 오디오를 저장하지 않는다.
// - 전화 앱 녹음은 한 채널(섞인 음성)이라 화자 구분이 없다 → 문장 단위로 쪼갠 뒤 모델이 나비/직원을 나누고, 사용자가 확인한 뒤에만 저장한다(needsReview).
// - 이 경로는 사용자 쪽 갱신만 만든다. 기관 쪽(부서 SP → SP Author)은 기관이 자기 통화 기록에서 따로 갱신한다.
import { buildUserLearning } from '../ai-secretary/userLearning.js';
import { llmJson, modelUser } from './call-handler.js';

export const MAX_AUDIO_B64 = 14_000_000;      // base64 문자 수 ≈ 원본 10MB. 5~10분 통화(m4a/aac)에 충분
export const WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';
const json = (o, status, cors) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', ...(cors || {}) } });
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

// 전사 → 문장 조각. segments 가 있으면 그것을, 없으면 문장부호로 쪼갠다.
export function toPieces(res) {
  const segs = Array.isArray(res && res.segments) ? res.segments.map((x) => clip(x && x.text, 300)).filter(Boolean) : [];
  if (segs.length) return segs.slice(0, 400);
  const text = clip(res && res.text, 20000);
  return (text.match(/[^.!?。]+[.!?。]?/g) || []).map((x) => x.trim()).filter(Boolean).slice(0, 400);
}

// 화자 나누기: 모델이 조각마다 navi|staff 를 붙인다. 모델이 없거나 틀린 형식이면 unknown — 그러면 학습안을 만들지 않는다(지어내지 않음).
export async function labelPieces(pieces, { env, llm }) {
  const out = pieces.map((text) => ({ who: 'unknown', text }));
  const run = llm || ((system, user) => llmJson(env, system, user));
  const r = await run(
    '통화 전사를 조각 번호별로 화자를 나눈다. 화자는 "navi"(이용자의 AI 비서: 먼저 "AI 비서입니다/통화는 기록됩니다"라고 밝히고 질문하는 쪽) 또는 "staff"(기관 직원: 답하는 쪽). JSON 배열 [{"i":0,"who":"navi|staff"}] 만 출력. 모르면 해당 조각을 빼라.',
    JSON.stringify(pieces.map((t, i) => ({ i, t }))));
  if (Array.isArray(r)) for (const x of r) { const i = Number(x && x.i); if (Number.isInteger(i) && out[i] && (x.who === 'navi' || x.who === 'staff')) out[i].who = x.who; }
  return out;
}

export async function handleCallRecordingUpload(request, env, cors, deps = {}) {
  const body = await request.json().catch(() => null);
  if (!body) return json({ ok: false, error: 'INVALID_JSON' }, 400, cors);
  if (deps.resolveAuth) { const a = await deps.resolveAuth(body); if (!a || !a.ok) return json({ ok: false, error: (a && a.code) || 'UNAUTHORIZED', message: a && a.message }, (a && a.status) || 401, cors); }
  const audio = typeof body.audio === 'string' ? body.audio.replace(/^data:[^,]*,/, '') : '';
  if (!audio) return json({ ok: false, error: 'MISSING_AUDIO' }, 400, cors);
  if (audio.length > MAX_AUDIO_B64) return json({ ok: false, error: 'AUDIO_TOO_LARGE', message: '녹음이 너무 큽니다(약 10MB 이하)' }, 413, cors);
  const t = body.task || {};
  const asks = (Array.isArray(t.ask) ? t.ask : []).map((x) => clip(x, 120)).filter(Boolean).slice(0, 5);
  const call = { at: new Date().toISOString(), agencyCode: clip(t.agencyCode, 40) || null, agencyName: clip(t.agency, 60) || null, dept: clip(t.dept, 60) || null };
  const stt = deps.stt || (env.AI ? (b64) => env.AI.run(WHISPER_MODEL, { audio: b64, language: 'ko', task: 'transcribe' }) : null);
  if (!stt) return json({ ok: false, error: 'STT_UNAVAILABLE', message: '음성 인식(Workers AI) 바인딩이 없습니다' }, 503, cors);
  let res;
  try { res = await stt(audio); } catch (e) { return json({ ok: false, error: 'STT_FAILED', message: clip(e && e.message, 160) }, 502, cors); }
  const mask = deps.mask || ((s) => ({ text: s }));
  const pieces = toPieces(res).map((p) => mask(p).text);
  if (!pieces.length) return json({ ok: true, transcript: [], user: null, notice: '녹음에서 말소리를 찾지 못했습니다 — 녹음이 비어 있거나 상대 목소리가 담기지 않았을 수 있습니다' }, 200, cors);
  const transcript = await labelPieces(pieces, { env, llm: deps.llm });
  const known = transcript.some((x) => x.who === 'staff');
  const out = { ok: true, transcript, needsReview: true, user: null };
  // 웹에서 찾은 번호로 걸었고 직원 목소리가 확인됐으면(= 연결·녹음 성공) 그 번호를 기관 번호 기록에 남긴다
  if (known && body.phone && body.phoneSource === 'web' && deps.recordPhone) {
    try { out.phoneRecorded = !!(await deps.recordPhone({ agency: t.agency, dept: t.dept, phone: String(body.phone).slice(0, 20), title: body.phoneTitle, link: body.phoneLink })); } catch { out.phoneRecorded = false; }
  }
  if (!known) { out.notice = '직원 발화를 구분하지 못해 학습안을 만들지 않았습니다 — 전사를 직접 확인해 주세요'; return json(out, 200, cors); }
  try { out.user = await buildUserLearning({ asks, turns: transcript.filter((x) => x.who !== 'unknown'), extractUser: deps.extractUser || modelUser(env), call, lowConfidence: false }); }
  catch (e) { out.notice = '학습안 만들기에 실패했습니다: ' + clip(e && e.message, 120); }
  return json(out, 200, cors);
}
