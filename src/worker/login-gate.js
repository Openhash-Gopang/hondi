// 공통 로그인 확인 (2026-11-26, 주피터 지시: 모든 사용자는 나비웹 로그인 후 이용하고, 사용량을 재서 과금한다)
//
// AI 프록시 요청 본문의 로그인 증명 두 가지를 확인해, 확인된 계정 guid 로 본문의 guid 를 바꾼다.
//   ① phone_verify_token — 전화 인증 토큰
//   ② gopang_token      — 지갑 서명으로 /auth/issue 에서 받은 svc='ai' 토큰. 공개키가 고정(pubkey_ed25519)된 계정만 인정한다
//                          (/auth/issue 는 키가 아직 고정되지 않은 계정에는 아무 키로나 토큰을 내주기 때문).
// 증명 필드는 확인 여부·모드와 관계없이 항상 본문에서 지운다(AI 공급사로 넘어가면 안 된다).
//
// env.LOGIN_GATE_MODE            off | log(막지 않고 기록) | enforce(기본: 확인 안 되면 401) — 2026-11-30 기본을 차단으로 변경. off·log 는 되돌리기용
// env.LOGIN_GATE_UNVERIFIED_GUID ignore(기본: 대화 경로에서 확인 안 된 guid 는 버림 — 남의 계정에 과금되지 않음. 그 호출은 과금·한도 없이 처리된다)
//                                trust(되돌리기용: 본문 guid 를 그대로 과금에 씀)

export const LOGIN_PROOF_FIELDS = ['phone_verify_token', 'gopang_token'];
export const WALLET_SVC = 'ai';

// guid 를 버려도 동작하는 경로(과금·한도에만 guid 를 쓴다). /business/relay 는 guid 가 필수라 여기 넣지 않는다.
const GUID_OPTIONAL_PATH = p => p === '/chat/completions' || p.startsWith('/deepseek');

export function isLoginGatePath(p) {
  return GUID_OPTIONAL_PATH(p) || p === '/llm/relay' || p === '/business/relay' || p === '/ai/chat' || p.startsWith('/gemini/') || p === '/gov/task/registry/match';
}

const CACHE_MS = 60_000;     // 대화 한 번마다 L1 을 다시 조회하지 않도록 성공한 확인만 잠깐 기억한다
const CACHE_MAX = 500;
const cache = new Map();
export function _clearLoginGateCache() { cache.clear(); }

async function cached(key, now, fn) {
  const hit = cache.get(key);
  if (hit && hit.until > now) return hit.value;
  const value = await fn();
  if (value.ok) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { value, until: now + CACHE_MS });
  }
  return value;
}

async function byPhone(token, deps, now) {
  return cached('p:' + token, now, async () => {
    const r = await deps.resolvePhone(token);
    return r.ok ? { ok: true, guid: r.guid, method: 'phone' } : { ok: false, code: r.code || 'TOKEN_INVALID' };
  });
}

async function byWallet(token, deps, now) {
  const p = await deps.parseToken(token);            // 서명·만료는 매번 확인한다(싸다)
  if (!p || p.svc !== WALLET_SVC || !p.ipv6) return { ok: false, code: 'TOKEN_INVALID' };
  return cached('w:' + token, now, async () => {
    const prof = await deps.findProfile(p.ipv6);
    return prof && prof.pubkey_ed25519 ? { ok: true, guid: p.ipv6, method: 'wallet' } : { ok: false, code: 'KEY_NOT_PINNED' };
  });
}

// 증명 → { ok, guid, method } | { ok:false, code }. claimed(본문 guid)와 맞는 증명이 있으면 그것을 고른다.
export async function verifyLoginProof(body, claimed, deps, now = Date.now()) {
  let first = null, failCode = 'NO_PROOF';
  for (const [field, fn] of [['phone_verify_token', byPhone], ['gopang_token', byWallet]]) {
    const token = body[field];
    if (typeof token !== 'string' || !token) continue;
    let r;
    try { r = await fn(token, deps, now); } catch { r = { ok: false, code: 'VERIFY_ERROR' }; }
    if (!r.ok) { failCode = r.code; continue; }
    if (!claimed || r.guid === claimed) return r;
    first = first || r;
  }
  return first || { ok: false, code: failCode };
}

// → { ok:true, bodyText, mode, verified, method?, code?, claimed, mismatch, guidDropped } | { ok:false, status, code, message }
export async function checkLoginGate({ bodyText, pathname, env, deps, now = Date.now() }) {
  const rawMode = String(env?.LOGIN_GATE_MODE || 'enforce').toLowerCase();
  const mode = ['off', 'log', 'enforce'].includes(rawMode) ? rawMode : 'enforce';
  const none = { ok: true, bodyText, mode, verified: false, claimed: null, mismatch: false, guidDropped: false };
  let body;
  try { body = JSON.parse(bodyText); } catch { body = null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return mode === 'enforce' ? { ok: false, status: 400, code: 'INVALID_JSON', message: 'JSON 본문이 필요합니다.' } : none;
  }
  const claimed = typeof body.guid === 'string' && body.guid && body.guid !== 'anonymous' ? body.guid : null;
  const auth = mode === 'off' ? null : await verifyLoginProof(body, claimed, deps, now);
  let changed = false;
  for (const f of LOGIN_PROOF_FIELDS) if (f in body) { delete body[f]; changed = true; }

  let verified = false, guidDropped = false, mismatch = false;
  if (auth?.ok) {
    verified = true;
    mismatch = !!claimed && claimed !== auth.guid;
    if (body.guid !== auth.guid) { body.guid = auth.guid; changed = true; }
  } else if (mode === 'enforce') {
    return { ok: false, status: 401, code: 'LOGIN_REQUIRED', message: '나비웹에 로그인한 뒤 이용해 주세요.', reason: auth?.code };
  } else if (mode === 'log' && claimed && GUID_OPTIONAL_PATH(pathname)
    && String(env?.LOGIN_GATE_UNVERIFIED_GUID || '').toLowerCase() !== 'trust') {
    delete body.guid; changed = true; guidDropped = true;
  }
  return {
    ok: true, bodyText: changed ? JSON.stringify(body) : bodyText, mode, verified,
    method: auth?.ok ? auth.method : undefined, code: auth && !auth.ok ? auth.code : undefined,
    claimed, mismatch, guidDropped,
  };
}
