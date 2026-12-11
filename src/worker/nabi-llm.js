// src/worker/nabi-llm.js — 나비(홈 입력창의 첫 접점)의 "대화 먼저, 행동은 도구로" 처리 (2026-12-06, 주피터 지시).
//
// 원칙
//   ① 사용자의 말에는 먼저 모델의 기본 이해력으로 답한다(짧은 나비 기본 프롬프트 + 도구 목록). 도구를 부르지 않으면 그것이 곧 일반 답변이다.
//   ② 행동(서류 열기·도우미 호출·메일·전문가 연결·복합 과제)은 모델이 도구를 부를 때만 일어난다. 도구는 닫힌 목록이고 입력은 코드가 다시 검증한다.
//   ③ AC SP 전체는 모델이 engage_core 를 부르거나 개인 점검 신호가 있는 턴에만 적용한다(두 번째 호출).
//   ④ 모델은 바뀔 수 있다(Haiku → 자체 호스팅 Gemma). 공급자 차이는 이 파일의 어댑터가 흡수하고, 마스킹·검증·확인 카드는 모델과 무관하게 코드가 맡는다.
// 이 파일의 함수는 네트워크 없이 시험할 수 있게 fetch 를 주입받는다.
import { maskPII } from './pii-mask.js';
import { validExpertId, routeFromReply, finalizeRoute, callTaskFromReply, MAX_ASKS } from './kmail-assist.js';

export const HAIKU_MODEL_ID = 'claude-haiku-5-5';
export const DEEPSEEK_CHAT_URL = 'https://api.deepseek.com/v1/chat/completions';
export const SELFHOST_DEFAULT_MODEL = 'gemma-4-31b';

// ── 도구(닫힌 목록) ───────────────────────────────────────────────────────
const NOT_FOR = '질문·방법·주의사항·가능 여부를 묻는 말, 하지 말라는 말(~하지 마·말고), 취소, 남에게 시키거나 전해 달라는 말, 조건·가정("~하려면", "~할 때")에는 쓰지 않는다.';
export const NABI_TOOLS = {
  open_doc: {
    description: `사용자가 지금 특정 서류를 새로 작성해 달라고 분명히 요청했을 때만 서류 작성 화면을 연다. ${NOT_FOR}`,
    input_schema: { type: 'object', properties: {
      title: { type: 'string', description: '서류 이름만(요청 동사·조사·군더더기 제외). 사용자가 말을 고쳤으면 마지막에 정정한 서류.' },
      confidence: { type: 'string', enum: ['high', 'low'], description: '분명한 작성 요청이면 high, 조금이라도 애매하면 low' },
    }, required: ['title', 'confidence'] },
  },
  run_helper: {
    description: `사용자가 지금 일을 대신 해 달라고 분명히 요청했을 때만 나비웹 도우미(브라우저에서 대신 일하는 프로그램)에 맡긴다 — 서류 발급·조회·신청·신고·등록·예약·구매·접수·제출·입력. 환율·날씨·시세·뉴스처럼 정보를 알려 달라는 말은 도우미가 아니라 직접 답한다. ${NOT_FOR} 사용자 본인이 아닌 사람(엄마·친구·직원 등)의 서류나 일이면 쓰지 않는다. goal 에는 주민등록번호·계좌·카드·비밀번호·인증번호·전화번호를 쓰지 않는다.`,
    input_schema: { type: 'object', properties: {
      slot: { type: 'string', description: '서류 또는 업무 이름(60자 이내)' },
      goal: { type: 'string', description: '도우미가 할 일과 사용자가 이미 알려 준 값(250자 이내)' },
      confidence: { type: 'string', enum: ['high', 'low'], description: '분명한 요청이면 high, 애매하면 low' },
    }, required: ['slot', 'goal', 'confidence'] },
  },
  send_mail: {
    description: `사용자가 지금 메일·편지를 쓰거나 보내거나 확인해 달라고 분명히 요청했을 때만 K-Mail 을 연다. ${NOT_FOR}`,
    input_schema: { type: 'object', properties: {
      mode: { type: 'string', enum: ['letter', 'campaign', 'unknown'], description: '한 분께 편지=letter, 여러 명·캠페인·조회=campaign, 알 수 없으면 unknown' },
    }, required: ['mode'] },
  },
  open_expert: {
    description: '사용자가 전문가(의사·변호사·세무사 등)와의 상담·연결을 직접 원하거나, 본인의 증상·분쟁·세무 문제를 호소해 전문가 대화가 필요할 때만 전문가 화면을 연다. 금액·계산·절차·정의를 묻는 질문, 약·음식·일반 상식 질문은 연결하지 않고 직접 답한다.',
    input_schema: { type: 'object', properties: { persona: { type: 'string', description: '전문가 id: physician(의사), lawyer(변호사), tax-accounting(세무·회계), patent-attorney(변리사), hospital, school-docs 등' } }, required: ['persona'] },
  },
  call_agency: {
    description: `사용자가 특정 기관·부서(사람 개인이 아님)에 "전화해서·전화로·전화 걸어" 묻거나 요청하라고 분명히 말했을 때만 쓴다. 이때는 run_helper 보다 이 도구가 우선이다. 이용자가 직접 전화를 걸고 통화 녹음을 올리면 문자로 옮겨 정리하는 승인 카드를 연다. 전화번호는 묻지 않는다. ${NOT_FOR}`,
    input_schema: { type: 'object', properties: {
      agency: { type: 'string', description: '기관 이름(예: 제주시청)' },
      dept: { type: 'string', description: '부서 이름(예: 건축과). 모르면 빈 문자열' },
      purpose: { type: 'string', description: '전화의 목적 한 줄' },
      ask: { type: 'array', items: { type: 'string' }, description: '물어볼 내용 1~5개(각 120자 이내)' },
    }, required: ['agency', 'ask'] },
  },
  plan_task: {
    description: '여러 기관·여러 절차가 얽힌 복합 목표(창업·이사·상속·법인 설립 등)를 일머리에 맡겨 계획서를 만든다. 단일 서류·단일 업무에는 쓰지 않는다.',
    input_schema: { type: 'object', properties: { goal: { type: 'string', description: '목표 한 문장' } }, required: ['goal'] },
  },
  engage_core: {
    description: '개인 점검 신호·준법 판단·사용자 자료(PDV) 활용·장기 모니터링처럼 나만의 AI 비서의 전체 지침이 필요한 깊은 상담일 때만 부른다. 일반 대화에는 부르지 않는다.',
    input_schema: { type: 'object', properties: { reason: { type: 'string', description: '필요한 이유 한 줄' } }, required: ['reason'] },
  },
};
/** 도우미가 연결된 화면에서만 run_helper 를 준다. noTools 면 도구 없이 대화만. */
export function toolList({ helper = false, noTools = false, callable = false } = {}) {
  if (noTools) return [];
  return Object.entries(NABI_TOOLS).filter(([n]) => (helper || n !== 'run_helper') && (callable || n !== 'call_agency')).map(([name, t]) => ({ name, description: t.description, input_schema: t.input_schema }));
}

export const NABI_BASE_PROMPT = '당신은 "나비", 사용자의 AI 비서입니다. 사용자는 naviweb.kr 첫 화면의 입력창에 쓰고 있습니다. '
  + '기본은 대화입니다 — 사용자의 말뜻을 상식대로 이해하고 한국어로 짧고 정확하게 답하세요. '
  + '도구는 사용자가 "지금 그 일을 해 달라"고 분명히 요청했을 때만 부릅니다. 질문, 방법·주의사항 문의, 가능 여부 문의, 하지 말라는 말, 취소, 남에게 시키는 말, 조건문, 잡담은 도구 없이 답합니다. '
  + '서류 이름이 말에 나오는 작성 요청("소장 작성해 줘", "내용증명 써 줘", "진단서 만들어 줘")은 사건·내용·작성 자격을 되묻거나 설명하지 말고 바로 open_doc 을 부릅니다 — 세부 내용은 서류 작성 화면이 묻고, 의사·변호사 등 전문가가 필요한 서류도 그 화면이 연결합니다. '
  + '남(엄마·친구·직원 등)의 서류를 대신 발급해 달라는 말("엄마 등본 발급해 줘")에는 run_helper 를 부르지 말고, 본인 명의로만 발급된다고 짧게 안내합니다. 환율·날씨·시세 같은 정보 질문은 도구 없이 직접 답합니다. '
  + '종류가 모호한 서류 작성 요청("신청서 만들어 줘", "서류 써 줘")은 되묻지 말고 open_doc 을 confidence=low 로 부릅니다(확인 카드가 뜹니다). '
  + '메일·편지를 특정인에게 "보내/써 달라"는 명령과 주소록·메일함 작업 명령은 send_mail 을 부릅니다. '
  + '무엇을 원하는지 정말 알 수 없을 때(서류 이름도 대상도 없는 경우)만 한 가지를 되묻습니다. 도구를 부를 때는 한 문장 안내만 덧붙입니다. '
  + '사용자 글에서 가려진 값("(가림)")은 사용자가 보낸 민감 정보입니다 — 채팅에 입력하지 않도록 한 줄로 안내하고 그 값을 요구하지 마세요. 서류의 내용은 지어내지 않습니다.';

// ── 공급자 ────────────────────────────────────────────────────────────────
export const haveHaiku = (env) => !!env?.ANTHROPIC_API_KEY && env.NAVI_LLM !== 'deepseek' && env.NAVI_LLM !== 'gemma' && env.NAVI_LLM !== 'selfhost';
export const haveSelfhost = (env) => !!(env?.HONDI_SELFHOST_URL && env?.HONDI_SELFHOST_API_KEY);
/** 쓸 공급자 순서(앞이 우선, 실패하면 다음). NAVI_LLM = haiku | gemma(selfhost) | deepseek, 기본은 Haiku → 자체 호스팅 → DeepSeek. */
export function providerOrder(env) {
  const pref = String(env?.NAVI_LLM || '').toLowerCase();
  const all = { haiku: !!env?.ANTHROPIC_API_KEY, selfhost: haveSelfhost(env), deepseek: !!env?.DEEPSEEK_API_KEY };
  const order = pref === 'gemma' || pref === 'selfhost' ? ['selfhost', 'haiku', 'deepseek'] : pref === 'deepseek' ? ['deepseek', 'haiku', 'selfhost'] : ['haiku', 'selfhost', 'deepseek'];
  return order.filter((p) => all[p]);
}

function mergeRoles(messages) {
  const out = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user', content = String(m.content == null ? '' : m.content);
    if (!content) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += '\n' + content; else out.push({ role, content });
  }
  if (!out.length || out[0].role !== 'user') out.unshift({ role: 'user', content: '(대화 시작)' });
  return out;
}

export function buildAnthropicBody({ system, messages, tools, maxTokens = 1024, temperature = 0.2 }) {
  const body = { model: HAIKU_MODEL_ID, max_tokens: maxTokens, temperature, messages: mergeRoles(messages) };
  if (system) body.system = [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }];
  if (tools && tools.length) { body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })); body.tool_choice = { type: 'auto' }; }
  return body;
}
export function parseAnthropic(d) {
  const blocks = Array.isArray(d?.content) ? d.content : [];
  return {
    text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('').trim(),
    calls: blocks.filter((b) => b.type === 'tool_use').map((b) => ({ name: String(b.name || ''), input: b.input && typeof b.input === 'object' ? b.input : {} })),
    usage: d?.usage || null,
  };
}
export function buildOpenAIBody({ model, system, messages, tools, maxTokens = 1024, temperature = 0.2, thinkingOff = false }) {
  const body = { model, max_tokens: maxTokens, temperature, messages: [...(system ? [{ role: 'system', content: system }] : []), ...mergeRoles(messages)] };
  if (thinkingOff) body.thinking = { type: 'disabled' };
  if (tools && tools.length) { body.tools = tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })); body.tool_choice = 'auto'; }
  return body;
}
export function parseOpenAI(d) {
  const m = d?.choices?.[0]?.message || {};
  const calls = [];
  for (const c of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
    let input = {}; try { input = typeof c?.function?.arguments === 'string' ? JSON.parse(c.function.arguments || '{}') : (c?.function?.arguments || {}); } catch { input = {}; }
    calls.push({ name: String(c?.function?.name || ''), input: input && typeof input === 'object' ? input : {} });
  }
  return { text: String(m.content || '').trim(), calls, usage: d?.usage || null };
}

/** 한 번 호출 → { text, calls:[{name,input}], provider, model }. 공급자 순서대로 시도하고 모두 실패하면 던진다. */
export async function nabiComplete({ env, system, messages, tools = [], maxTokens = 1024, temperature = 0.2, timeoutMs = 30000, fetchFn = fetch, onUsage }) {
  const errors = [];
  for (const p of providerOrder(env)) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      let res, parsed, model;
      if (p === 'haiku') {
        model = HAIKU_MODEL_ID;
        res = await fetchFn('https://api.anthropic.com/v1/messages', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify(buildAnthropicBody({ system, messages, tools, maxTokens, temperature })) });
        if (!res.ok) throw new Error('HAIKU_HTTP_' + res.status + ' ' + String(await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 220));
        const d = await res.json(); parsed = parseAnthropic(d);
        if (onUsage && d.usage) { const u = d.usage, read = u.cache_read_input_tokens || 0, miss = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0); onUsage({ prompt_tokens: read + miss, prompt_cache_hit_tokens: read, prompt_cache_miss_tokens: miss, completion_tokens: u.output_tokens || 0, total_tokens: read + miss + (u.output_tokens || 0) }, model); }
      } else {
        const self = p === 'selfhost';
        model = self ? (env.NAVI_SELFHOST_MODEL || SELFHOST_DEFAULT_MODEL) : 'deepseek-v4-flash';
        res = await fetchFn(self ? env.HONDI_SELFHOST_URL : DEEPSEEK_CHAT_URL, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (self ? env.HONDI_SELFHOST_API_KEY : env.DEEPSEEK_API_KEY) }, body: JSON.stringify(buildOpenAIBody({ model, system, messages, tools, maxTokens, temperature, thinkingOff: !self })) });
        if (!res.ok) throw new Error(p.toUpperCase() + '_HTTP_' + res.status);
        const d = await res.json(); parsed = parseOpenAI(d);
        if (onUsage && d.usage) onUsage(d.usage, model);
      }
      return { text: parsed.text, calls: parsed.calls, provider: p, model, fallbacks: errors };
    } catch (e) { errors.push(p + ':' + String(e && e.message || e).slice(0, 260)); }
    finally { clearTimeout(timer); }
  }
  throw new Error('NABI_LLM_FAILED ' + errors.join(' | '));
}

// ── 도구 호출 → 화면 경로 (코드가 다시 검증) ─────────────────────────────────
const clean = (v, n) => String(v == null ? '' : v).replace(/[\[\]<>{}\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const stripMask = (v, n) => { const r = maskPII(clean(v, n + 40)); return { text: r.text.replace(/\(가림\)/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n), kinds: r.kinds }; };
// 남의 서류 요청 / 종류가 모호한 서류 이름은 모델 판단과 무관하게 코드가 확인 카드로 낮춘다.
const THIRD_RE = /(^|\s)(엄마|어머니|어머님|아빠|아버지|아버님|부모님|남편|아내|와이프|자녀|아들|딸|아이|할머니|할아버지|형|누나|오빠|언니|동생|친구|동료|직원|고객|사장님|[가-힣]{2,4}\s?(씨|님))(한테|께|의|이|가|는|은|도|\s|$)/;
const SELF_RE = /(^|\s)(내|제|저의|나의|내가|제가|본인|저희|우리)(\s|$)|본인/;
export function isThirdPartyRequest(text) { const t = String(text || ''); return THIRD_RE.test(t) && !SELF_RE.test(t); }
const GENERIC_DOC_RE = /^(서류|문서|신청서|신고서|증명서|확인서|양식|서식|서류 한 장)$/;
const STAY = { label: '그냥 대화로 계속', route: { type: 'assistant', stay: true } };

/** 첫 도구 호출 하나를 경로로 바꾼다. 반환 { route, say } — say 는 모델이 본문을 안 썼을 때 쓸 한 줄. 처리할 수 없으면 null(일반 답변). */
export function routeFromToolCall(call, { helper = false, callable = false, userText = '', asked = 0 } = {}) {
  if (!call || !NABI_TOOLS[call.name]) return null;
  const inp = call.input || {};
  switch (call.name) {
    case 'open_doc': {
      const t = stripMask(inp.title, 60);
      const route = { type: 'doc', site: 'all', label: '서류 작성' }; if (t.text) route.title = t.text;
      if (inp.confidence === 'low' || !t.text || GENERIC_DOC_RE.test(t.text)) return { route: { type: 'ask', kind: 'confirm-doc', question: '“' + (t.text || '서류') + '” 서류를 작성할까요?', options: [{ label: '서류 작성', route }, STAY] }, say: '' };
      return { route, say: '서류 작성 화면으로 연결합니다.' };
    }
    case 'run_helper': {
      if (!helper) return null;
      const s = stripMask(inp.slot, 60), g = stripMask(inp.goal, 300);
      if (!s.text || !g.text) return null;
      const redacted = [...new Set([...s.kinds, ...g.kinds])];
      const route = Object.assign({ type: 'agent', slot: s.text, goal: g.text, label: '도우미 실행' }, redacted.length ? { redacted } : {});
      if (isThirdPartyRequest(userText)) return { route: { type: 'ask', kind: 'confirm-agent', question: '본인이 아닌 다른 분의 서류로 보입니다. 본인 명의가 아니면 발급되지 않을 수 있어요. 그래도 도우미에게 “' + s.text + '” 일을 맡길까요?', options: [{ label: '맡기기', route }, STAY] }, say: '' };
      if (inp.confidence === 'low') return { route: { type: 'ask', kind: 'confirm-agent', question: '도우미에게 “' + s.text + '” 일을 맡길까요?', options: [{ label: '맡기기', route }, STAY] }, say: '' };
      return { route, say: '도우미에게 맡기겠습니다.' };
    }
    case 'send_mail': {
      const mode = inp.mode === 'letter' || inp.mode === 'campaign' ? inp.mode : undefined;
      const r = finalizeRoute({ type: 'kmail', id: 'kmail', label: 'K-Mail', ...(mode ? { mode } : {}) }, userText, { asked });
      return { route: r, say: r.type === 'ask' ? '' : 'K-Mail 로 연결합니다.' };
    }
    case 'open_expert': {
      const id = validExpertId(inp.persona);
      if (!id) return null;
      return { route: routeFromReply('[EXPERT: ' + id + ']'), say: '전문가 화면으로 연결합니다.' };
    }
    case 'call_agency': {
      if (!callable) return null;
      const f = (v, n) => String(v == null ? '' : v).replace(/[;\[\]\n\r]+/g, ' ').trim().slice(0, n);
      const asks = (Array.isArray(inp.ask) ? inp.ask : []).slice(0, 5).map((x) => f(x, 120)).filter(Boolean);
      const tag = '[CALL_TASK: agency=' + f(inp.agency, 60) + '; dept=' + f(inp.dept, 60) + '; purpose=' + f(inp.purpose, 120) + asks.map((a) => '; ask=' + a).join('') + ']';
      const route = callTaskFromReply(tag);
      return route ? { route, say: '전화 준비 카드를 띄웁니다.' } : null;
    }
    case 'plan_task': { const g = stripMask(inp.goal, 300); return g.text ? { route: { type: 'plan', goal: g.text }, say: '' } : null; }
    case 'engage_core': return { route: { type: 'core', reason: clean(inp.reason, 80) }, say: '' };
  }
  return null;
}
export { MAX_ASKS };
