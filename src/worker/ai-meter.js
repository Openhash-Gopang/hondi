// 사용자 AI 사용량 계량기 (2026-11-30, 주피터 지시: 단순 질문과 메일을 포함한 모든 사용은 과금한다)
//
// 요청 하나마다 계량기를 만들고, 처리부가 로그인을 확인한 뒤 bind(guid)한다. LLM·검색 호출은 env.AI_METER 로
// 원가를 쌓고, 요청이 끝나면 모델별로 한 번씩만 정산한다(호출마다 정산하면 요청당 하위 요청 수가 크게 늘어난다).
// flush 뒤에 들어온 사용량(응답 뒤 ctx.waitUntil 작업)은 바로 정산한다.

export const WEB_SEARCH_COST_KRW = 1.5;   // Serper 1,000건당 약 $1 × 1,500원

export function createAiMeter({ env, gate, costOf, settle, defer = () => {}, warn = () => {} }) {
  let guid = null, closed = false, items = [];

  async function drain() {
    if (!items.length) return;
    const batch = items; items = [];
    if (!guid) { warn({ tag: 'AI_USAGE_UNBOUND', calls: batch.length, krw: batch.reduce((s, i) => s + i.krw, 0) }); return; }
    const groups = new Map();
    for (const i of batch) {
      const g = groups.get(i.model) || { model: i.model, krw: 0, hit: 0, miss: 0, out: 0, calls: 0 };
      g.krw += i.krw; g.hit += i.hit; g.miss += i.miss; g.out += i.out; g.calls += 1;
      groups.set(i.model, g);
    }
    for (const g of groups.values()) await settle(guid, g);   // 순서대로 — 플랜 사용량(KV) 합산이 서로 덮어쓰지 않게
  }
  function add(item) {
    if (!(item.krw > 0)) return;
    items.push(item);
    if (closed) defer(drain());
  }

  const meter = {
    get guid() { return guid; },
    // 확인된 계정을 연결하고 잔액·플랜을 확인한다. 반환: null(통과) 또는 차단 응답
    async bind(g, corsHeaders) {
      if (!g) return null;
      guid = g;
      return gate ? await gate(g, corsHeaders) : null;
    },
    // 잔액 확인을 처리부가 이미 하는 경우
    attach(g) { if (g) guid = g; },
    // 한 호출의 usage(DeepSeek/OpenAI 형식). 긴 입력 단가가 호출 단위라 원가는 호출마다 계산한다
    usage(u, model) {
      if (!u) return;
      const hit = u.prompt_cache_hit_tokens || 0;
      add({ model: model || '', krw: costOf(u, model || ''), hit, miss: u.prompt_cache_miss_tokens ?? Math.max((u.prompt_tokens || 0) - hit, 0), out: u.completion_tokens || 0 });
    },
    cost(krw, model) { add({ model: model || '', krw: Number(krw) || 0, hit: 0, miss: 0, out: 0 }); },
    async flush() { closed = true; await drain(); },
  };
  meter.env = Object.create(env);
  meter.env.AI_METER = meter;
  return meter;
}
