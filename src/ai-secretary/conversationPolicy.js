// 통화에서 나비가 "사람처럼 합리적으로" 말하게 하는 정책 (2026-12-11 주피터님 지시).
// 대본을 읽는 것이 아니라 이용자의 지시 의도(목적·물을 것)를 알고, 상대 말에 맞춰 목적을 이루는 것이 임무다.
// 모델이 다음 말을 정하고, 코드는 그 말이 선을 넘지 않았는지 검사한다(넘으면 대본 말하기로 되돌림).
import { scriptedNextUtterance } from './callAgent.js';

export const MAX_SAY = 140;
const PII = [/\d{6}-?[1-4]\d{6}/, /01[016789]-?\d{3,4}-?\d{4}/, /\d{2,3}-\d{3,4}-\d{4}/, /(계좌|비밀번호|인증번호)\s*(번호)?\s*[:：]?\s*\d/];
const CLAIM_HUMAN = /(저는|제가)\s*(사람|인간)(입니다|이에요|이예요|이라)|사람입니다|사람이에요/;
const COMMIT = /(신청하겠|접수하겠|접수해 ?드리겠|결제하겠|납부하겠|동의합니다|동의하겠|서명하겠|계약하겠|확정하겠)/;

// 모델이 낸 말이 지켜야 할 선. 통과하면 null, 어기면 이유.
export function guardUtterance(say) {
  const t = String(say || '').trim();
  if (!t) return '빈 말';
  if (t.length > MAX_SAY) return '너무 김';
  if (PII.some((re) => re.test(t))) return '개인정보·번호';
  if (CLAIM_HUMAN.test(t)) return '사람이라고 말함';
  if (COMMIT.test(t)) return '이용자 대신 확정·약속';
  return null;
}

export function callPrompt({ auth }) {
  const asks = auth.questions.map((q, i) => `${i}. ${q}`).join('\n');
  return [
    `너는 ${auth.userName || '이용자'} 님의 AI 비서 "나비"다. 지금 ${auth.agencyName || '기관'}${auth.deptName ? ' ' + auth.deptName : ''} 직원(사람)과 전화 중이다. 이미 AI 비서임과 통화 기록을 밝혔다.`,
    `통화 목적: ${auth.purpose}`,
    `알아내야 할 것(번호 = 질문 번호):\n${asks}`,
    '임무: 이 목적을 이루는 것이다. 사람처럼 자연스럽고 공손하게, 한 번에 한두 문장(120자 이내)으로 말한다.',
    '말하는 법:',
    '- 직원 말에 먼저 반응한다(받았다는 표시, 핵심 되받기). 이미 답한 것은 다시 묻지 않는다. 한 번에 한 가지만 묻는다.',
    '- 한 대답에 여러 질문의 답이 들어 있으면 해당 번호를 모두 answered 에 넣는다. 질문 순서에 얽매이지 않는다.',
    '- 잘 못 알아들었거나 모호하면 짧게 되묻는다. 서류·금액·기한 같은 중요한 값은 한 번 되받아 확인한다.',
    '- 직원이 "잠시만요"라고 하면 "네, 기다리겠습니다"라고 하고 기다린다. 담당이 아니라고 하면 맞는 부서나 연락처를 묻는다(목적 달성이 우선).',
    '- 직원이 거절하거나 모른다고 하면 한 번만 다른 길(담당자·방법·누리집)을 묻고, 그래도 안 되면 정중히 마무리한다.',
    '- 모든 답을 얻었거나 더 얻을 수 없으면 감사 인사로 끝내고 done=true.',
    '하지 않는 것: 사람이라고 말하기 / 이용자의 이름 외 개인정보·주민등록번호·계좌·비밀번호·전화번호 말하기 / 이용자 대신 신청·접수·결제·동의·약속하기 / 모르는 사실을 지어내거나 법적 판단하기 / 직원 말을 앞서 짐작해 답을 채우기.',
    '출력은 JSON 한 개만: {"say":"다음에 할 말","done":false,"answered":[답을 얻은 질문 번호들(누적 포함 가능)],"note":"판단 한 줄"}',
  ].join('\n');
}

const parse = (t) => { const m = /\{[\s\S]*\}/.exec(t || ''); try { return m ? JSON.parse(m[0]) : null; } catch { return null; } };

// llm(messages) → 문자열. 실패·초과 시 대본 말하기로 되돌린다(통화가 끊기지 않게).
export function createPolicy({ llm, fallback = scriptedNextUtterance, now = Date.now } = {}) {
  return async function next(ctx) {
    const { auth, turns = [], answered = [] } = ctx;
    const fb = () => ({ ...fallback({ ...ctx, askedCount: answered.length }), answered, via: 'script' });
    if (!llm) return fb();
    const convo = turns.map((t) => ({ role: t.who === 'navi' ? 'assistant' : 'user', content: t.text }));
    const sys = callPrompt({ auth }) + `\n지금까지 답을 얻은 질문 번호: [${answered.join(',')}]`;
    let out;
    try { out = parse(await llm([{ role: 'system', content: sys }, ...(convo.length ? convo : [{ role: 'user', content: '(통화가 연결됐다. 첫 말을 하라)' }])])); } catch { out = null; }
    if (!out || typeof out.say !== 'string') return fb();
    const bad = guardUtterance(out.say);
    if (bad) return { ...fb(), guarded: bad };
    const got = [...new Set([...answered, ...(Array.isArray(out.answered) ? out.answered.filter((i) => Number.isInteger(i) && i >= 0 && i < auth.questions.length) : [])])];
    // 모든 질문의 답을 얻었는데 모델이 끝내지 않으면 끝낸다(질질 끌지 않는다)
    const done = !!out.done || got.length >= auth.questions.length;
    return { say: out.say.trim(), done, answered: got, asked: false, note: String(out.note || '').slice(0, 120), via: 'model' };
  };
}
