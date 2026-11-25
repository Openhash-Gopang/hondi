// 관리·색인용 경로 잠금과 /ai/chat 모델 제한 (2026-11-26)
// 배경: 아래 경로들은 화면에서 부르지 않고 운영 스크립트·정기 작업만 쓰는데 인증이 없었다(임베딩·LLM 비용, 색인 오염).
export const SYSTEM_ONLY_PATHS = new Set([
  '/embed-text',
  '/sp-updates/draft-patch',
  '/orchestration/benefit-embed-index',
  '/orchestration/entity-embed-index',
  '/orchestration/gov-fee-embed-index',
  '/gov-tree-instance/seed',
  '/sp-tree-guardian/audit',
]);

// 관리자(/admin/login 토큰) 또는 L1 PocketBase 서버 관리자 토큰(운영 스크립트·정기 작업)만 통과.
export async function isSystemCaller(request, env, { requireAdmin, l1Base, fetchImpl = fetch }) {
  if (await requireAdmin(request, env)) return true;
  const m = (request.headers.get('Authorization') || '').match(/^Bearer\s+(\S+)$/i);
  if (!m) return false;
  try {
    const res = await fetchImpl(`${l1Base}/api/admins/auth-refresh`, { method: 'POST', headers: { Authorization: `Bearer ${m[1]}` } });
    if (!res.ok) return false;
    const data = await res.json();
    return !!data?.admin?.id;
  } catch { return false; }   // 확인할 수 없으면 막는다
}

// /ai/chat 은 회사 키로 호출한다. 화면들이 실제로 쓰는 것은 DeepSeek 뿐이므로 다른 공급자·모델 지정과 과도한 출력 길이는 받지 않는다.
export const AI_CHAT_MAX_TOKENS = 8192;
const AI_CHAT_MODEL_RE = /^(deepseek\/)?deepseek-[a-z0-9.-]+(:free)?$/i;
export function checkAiChatRequest(bodyText) {
  let b; try { b = JSON.parse(bodyText); } catch { return { ok: true, bodyText }; }   // 형식 오류는 처리부가 400 으로 답한다
  if (!b || typeof b !== 'object') return { ok: true, bodyText };
  if (b.provider !== undefined && b.provider !== 'deepseek') return { ok: false, status: 403, code: 'PROVIDER_NOT_ALLOWED', message: '이 경로에서는 지정한 AI 공급자를 쓸 수 없습니다.' };
  if (b.model && !(typeof b.model === 'string' && AI_CHAT_MODEL_RE.test(b.model))) return { ok: false, status: 403, code: 'MODEL_NOT_ALLOWED', message: '이 경로에서는 지정한 모델을 쓸 수 없습니다.' };
  if (b.max_tokens !== undefined) {
    const n = Math.floor(Number(b.max_tokens));
    const capped = n > 0 ? Math.min(n, AI_CHAT_MAX_TOKENS) : 2000;
    if (capped !== b.max_tokens) return { ok: true, bodyText: JSON.stringify({ ...b, max_tokens: capped }) };
  }
  return { ok: true, bodyText };
}
