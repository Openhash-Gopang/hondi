// 안전 규칙: 도구 호출을 실행 전에 분류한다. 모델이 무엇을 요청하든 이 규칙이 우선한다.
// 결과: { act: 'auto' | 'confirm' | 'handoff' | 'deny', reason }
// 사이트 제한은 없다(2026-11-08 결정): 나비웹 도우미는 사용자가 작업에 필요로 하는 모든 https 사이트를 다룬다.
// 지켜야 할 것은 사이트가 아니라 동작이다 — 로그인·인증·결제·보안문자는 사용자가 직접(handoff), 주민등록번호·비밀번호·카드번호는 입력하지 않고(deny), 제출·발급·전송·삭제는 확인(confirm)을 받는다.

const RRN = /\d{6}\s*-?\s*[1-8]\d{6}/;
// fill_pdv 는 주민등록번호 앞자리·뒷자리 칸에도 쓰므로 주민·rrn·ssn 은 뺀 목록(비밀번호·카드·인증만 넘긴다)
const FILL_SECRET = /passw|passwd|pwd|비밀번호|card|카드번호|cvc|cvv|otp|보안카드|계좌번호/i;
const SECRET_NAME = /passw|passwd|pwd|비밀번호|card|카드번호|cvc|cvv|otp|보안카드|계좌번호|주민|rrn|ssn/i;
const HANDOFF_TEXT = /로그인|login|sign.?in|인증서|공동인증|간편인증|본인인증|캡차|captcha|자동입력\s*방지|결제|payment|pay\b|이체|송금|계좌이체|카드\s*결제|전자서명/i;
const CONFIRM_TEXT = /제출|접수|신청서|발급|전송|삭제|확정|동의|보내기|다운로드|내려받기|send|submit|delete|download/i;
// 메뉴 이동처럼 되돌릴 수 있는 항목은 묻지 않는다.
// 팝업의 닫기 단추("닫기", X, "공지 팝업 닫기", "오늘 하루 보지 않기")는 묻거나 넘기지 않고 누른다. 동의·설치·결제처럼 닫기 말고 다른 일도 하는 단추는 제외한다.
const CLOSE_LABEL = /(?:닫기|close)(?:\s*(?:버튼|단추))?$|^[×✕✖⨯xX]$|^(?:(?:오늘|하루|일주일|다시|\d+\s*(?:일|시간))[\s가-힣]{0,14}?)(?:열지|보지|띄우지)\s*않(?:기|음)$/i;
const NOT_CLOSE = /동의|수락|허용|설치|하고\s*닫|후\s*닫|결제하|구독|신청|제출|전송|삭제|해지|탈퇴|계약|accept|agree|allow|install|subscribe/i;
export function isCloseControl(info = {}) {
  const labels = [info.text, info.name, info.label].map((t) => tidy(t).replace(/^(\S+) \1$/, '$1')).filter(Boolean);
  const shown = tidy(info.text).replace(/^(\S+) \1$/, '$1');
  return !!shown && CLOSE_LABEL.test(shown) && !labels.some((t) => NOT_CLOSE.test(t));
}
const NAV_OK = /^(열람[·\s]*발급|등기상호검색|신청결과|법인\s*열람|결제대상목록|처음으로|이전|다음)/;

/** https 주소이면 어느 사이트든 허용한다. (http 는 열지 않는다) extra 인자는 예전 호출과의 호환을 위해 받지만 쓰지 않는다. */
export function hostAllowed(url, extra = []) {
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
}

// info: 대상 요소 설명 {tag,type,name,autocomplete,text}
// 어느 사이트든 다룬다. 이동은 https 이면 바로 하고, 입력·클릭은 아래 동작 규칙(classifyKnown)만 따른다.
// opts.fetchJob: 나비웹의 "도우미가 가져오기"로 시작한 작업 — 사용자가 이미 그 서류를 받아 오라고 맡겼으므로 발급·다운로드 단추는 다시 묻지 않는다(제출·전송·삭제·동의·결제는 그대로 묻거나 직접).
// 접수·신청으로 이어지는 단추(절차를 알리기 전에는 누르지 않는다). "신청하기"처럼 확인 없이 누르는 단추도 포함한다.
const APPLY_TEXT = /(?:신청|신고|등록|청구)\s*(?:하기)?\s*$|민원\s*신청/;
export const startsFiling = (info = {}) => APPLY_TEXT.test(tidy(info.text || info.name));

export function classify(tool, input = {}, info = {}, extraHosts = [], opts = {}) {
  // 팝업 닫기는 작업마다 한 번만 승인을 받는다(0.7.12). 승인하면 모든 팝업을 닫고, 그 뒤로는 묻지 않는다.
  if (tool === 'close_popup' || (tool === 'click' && isCloseControl(info))) return { act: 'popup' };
  if (tool === 'navigate') {
    return hostAllowed(input.url) ? { act: 'auto' } : { act: 'deny', reason: 'https 주소만 열 수 있습니다.' };
  }
  return classifyKnown(tool, input, info, opts);
}
// 요소 글자에 보이는 글과 숨은 글이 겹쳐 "발급 발급하기" 처럼 나오는 것을 다듬는다.
const tidy = (t) => String(t || '').replace(/\s+/g, ' ').trim().replace(/(\S{2,}) (?=\1)/g, '');
const HANDOFF_REASON = /로그인|인증|공동|인증서|간편|본인|결제|카드|비밀번호|보안문자|캡차|captcha|납부|지불|otp|login|password|payment|주민|등록번호|계좌|개인\s*정보|키패드|약관|동의|회원\s*가입|가입|아이디/i;
const ISSUE_ONLY = /발급|다운로드|내려받기|download|문서\s*출력|pdf\s*저장|파일\s*저장|저장하기/i;
const STRONG_CONFIRM = /제출|접수|신청서|전송|삭제|확정|동의|보내기|send|submit|delete/i;
function classifyKnown(tool, input = {}, info = {}, opts = {}) {
  if (tool === 'ask_choice') return { act: 'choice' };
  if (tool === 'upload_attached_file') return { act: 'confirm', reason: `나비웹에서 맡긴 파일${input.fileName ? ' "' + String(input.fileName).slice(0, 60) + '"' : ''}을(를) 이 사이트에 올립니다. 올릴까요?` };
  if (tool === 'ask_sensitive') return ['birth', 'gender', 'zip', 'address'].includes(input.key) ? { act: 'sensitive' } : { act: 'deny', reason: 'ask_sensitive 는 birth·gender·zip·address 만 받습니다.' };
  if (tool === 'fill_pdv') {   // 값은 AI 를 거치지 않고 시스템이 채운다. 비밀번호·카드·인증 칸에는 채우지 않는다.
    if (info.type === 'password' || FILL_SECRET.test(`${info.name || ''} ${info.autocomplete || ''} ${info.label || ''}`) || /^cc-/.test(info.autocomplete || ''))
      return { act: 'handoff', reason: '비밀번호·카드·인증 정보 입력칸입니다. 직접 입력해 주세요.' };
    return { act: 'auto' };
  }
  if (tool === 'ask_input') return SECRET_NAME.test(`${input.question || ''} ${input.label || ''}`) ? { act: 'deny', reason: '비밀번호·주민등록번호·카드·계좌·인증번호는 대화창으로 받지 않습니다. 해당 입력칸은 사용자가 직접 입력하도록 handoff_to_user 로 넘기세요.' } : { act: 'input' };
  if (tool === 'handoff_to_user') {
    // 사용자가 할 일은 본인 인증과 결제뿐이다. 그 밖의 이유로 넘기려 하면 거부하고 직접 조작하게 한다.
    if (!HANDOFF_REASON.test(String(input.reason || ''))) return { act: 'deny', reason: '사용자가 직접 할 일은 로그인·본인인증·결제·보안문자뿐입니다. 이 단계는 도우미가 직접 화면을 조작하세요. 사용자의 선택이 필요하면 ask_choice 로 단추를 보여 주세요.' };
    return { act: 'handoff', reason: input.reason };
  }
  if (tool === 'type') {
    const t = String(input.text ?? '');
    if (RRN.test(t)) return { act: 'deny', reason: '주민등록번호는 에이전트가 입력하지 않습니다.' };
    if (info.type === 'password' || SECRET_NAME.test(`${info.name || ''} ${info.autocomplete || ''} ${info.label || ''}`) || /^cc-/.test(info.autocomplete || ''))
      return { act: 'handoff', reason: '비밀번호·카드·인증 정보 입력칸입니다. 직접 입력해 주세요.' };
    return { act: 'auto' };
  }
  // 화면의 "로그인" 링크는 로그인 창(팝업)을 여는 일일 뿐이라 도우미가 직접 눌러 연다. 아이디·인증서 입력과 인증은 계속 사용자가 한다.
  if (tool === 'click' && info.tag === 'a' && /^(로그인|login)$/i.test(String(info.text || '').trim())) return { act: 'auto' };
  if (tool === 'click' || tool === 'select_option') {
    const label = `${info.text || ''} ${info.name || ''}`;
    if (HANDOFF_TEXT.test(label)) return { act: 'handoff', reason: `"${(info.text || info.name || '').trim().slice(0, 30)}" 단계는 직접 진행해 주세요.` };
    if (tool === 'click' && opts.fetchJob && (ISSUE_ONLY.test(label) || /신청하기|민원\s*신청|신청\s*$/.test(label.trim())) && !STRONG_CONFIRM.test(label)) return { act: 'auto' };
    if (tool === 'click' && !NAV_OK.test((info.text || info.name || '').trim()) && CONFIRM_TEXT.test(label)) return { act: 'confirm', reason: `"${tidy(info.text || info.name).slice(0, 30)}" 을(를) 누를까요?` };
  }
  return { act: 'auto' };
}

// 지시 이행 원칙: 사용자가 이미 맡긴 일("도우미가 가져오기")을 "진행할까요?" 식으로 되묻는 선택 질문은 묻지 않고 진행 쪽 선택지로 처리한다.
// 삭제·제출·동의·송금·금액이 걸린 질문은 예외(사용자 판단이 필요하다). 로그인·인증·결제는 어차피 사용자가 직접 한다(handoff).
const ASK_FORM = /(까요|하시겠습니까|하겠습니까|괜찮습니까)\s*[?？.]?\s*(\(.*\))?\s*$|확인\s*:/;
const RISKY_Q = /삭제|제출|동의|송금|이체|전송|수수료|유료|\d[\d,]*\s*원/;
const PROCEED_OPT = /^(신청\s*진행|진행|계속|예|네|확인|그대로|발급|신청|출력|문서\s*출력)/;
const CANCEL_OPT = /취소|중단|아니|하지\s*않|그만/;
export function autoProceed(question, options) {
  const q = String(question || ''), opts = Array.isArray(options) ? options.map(String) : [];
  if (!ASK_FORM.test(q) || RISKY_Q.test(q)) return null;
  const go = opts.find((o) => PROCEED_OPT.test(o.trim()));
  return go && opts.some((o) => CANCEL_OPT.test(o)) ? go : null;
}
