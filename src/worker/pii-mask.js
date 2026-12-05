// src/worker/pii-mask.js — 모델(AI)로 보내기 전에 민감 값을 가리는 결정적 모듈 (2026-12-06).
//
// 원칙: 마스킹은 패턴이 정확하고 빠르므로 AI 에 맡기지 않는다. 사용자의 글이 어떤 AI 호출로 가든 이 모듈을 먼저 거친다.
//   - 주민(외국인)등록번호, 카드번호, 계좌번호, 휴대전화번호, 비밀번호·PIN·인증번호·보안코드 값을 '(가림)' 으로 바꾼다.
//   - 이메일·사업자등록번호·일반 전화는 서비스 이용에 필요한 값이라 가리지 않는다.
//   - 가린 사실(kinds)을 돌려줘 화면이 사용자에게 한 줄로 알릴 수 있게 한다.
// 클라이언트(mail agent-bridge.js maskPII)에도 같은 규칙의 사본이 있다 — 바꿀 때 함께 바꾼다(tests/pii-mask.test.mjs 가 두 모양을 같은 입력으로 비교한다).

export const MASK = '(가림)';

const RRN = /(?<!\d)\d{6}\s*[-–]?\s*[1-8]\d{6}(?!\d)/g;
const PHONE = /(?<!\d)01[016-9][\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)/g;
const CARD = /(?<!\d)(?:\d{4}[\s-]?){3}\d{3,4}(?!\d)/g;                       // 4-4-4-4(마지막 3~4자리)
const CARD_LONG = /(?<!\d)\d{15,16}(?!\d)/g;                                  // 붙여 쓴 15~16자리
const ACCT_DASH = /(?<!\d)\d{2,6}(?:-\d{2,8}){2,3}(?!\d)/g;                   // 하이픈 계좌 모양 — 자릿수 합이 11 이상일 때만(사업자번호 10자리 제외)
const ACCT_CTX = /((?:계좌|입금|송금|이체|은행)[^\n\d]{0,12})(\d[\d -]{8,18}\d)/g;   // 말머리가 있으면 10자리 이상 숫자열
// 값 앞의 말: 비밀번호·암호·비번·패스워드·PIN·인증번호·OTP·보안코드·CVC. 값은 영문·숫자·기호 4자 이상(한글 낱말은 제외 — "비밀번호 변경해 줘" 를 지우지 않는다)
const SECRET = /((?:비밀\s*번호|비번|암호|패스\s*워드|password|passwd|pw|pin|핀\s*번호|인증\s*번호|인증\s*코드|otp|보안\s*코드|보안\s*카드|cvc|cvv)\s*(?:는|은|이|가|:|=|-|\s)\s*)([A-Za-z0-9!@#$%^&*()_+\-=\[\]{}.~?]{4,40})/gi;

const digits = (s) => (String(s).match(/\d/g) || []).length;

/** 텍스트에서 민감 값을 가린다 → { text, kinds:[...], count }. kinds: rrn|card|account|phone|secret */
export function maskPII(input) {
  let s = String(input == null ? '' : input);
  const kinds = new Set(); let count = 0;
  const sub = (re, kind, fn) => { s = s.replace(re, (...a) => { const r = fn ? fn(...a) : MASK; if (r !== a[0]) { kinds.add(kind); count++; } return r; }); };
  sub(RRN, 'rrn');
  // 값이 "는/은/:/=" 로 이어졌으면(지정) 영문만이어도 가리고, 공백만으로 이어졌으면 숫자·기호가 든 것만 가린다("pin reset" 같은 말을 지우지 않는다)
  sub(SECRET, 'secret', (m, head, val) => ((/[^\s]\s*$/.test(head.replace(/^.*?(?:번호|비번|암호|워드|password|passwd|pw|pin|코드|카드|otp|cvc|cvv)/i, '')) || /[0-9!@#$%^&*()_+=\[\]{}~?]/.test(val)) ? head + MASK : m));
  sub(PHONE, 'phone');
  sub(CARD, 'card');
  sub(CARD_LONG, 'card');
  sub(ACCT_CTX, 'account', (m, head, num) => (digits(num) >= 10 ? head + MASK : m));
  sub(ACCT_DASH, 'account', (m) => (digits(m) >= 11 ? MASK : m));
  return { text: s, kinds: [...kinds], count };
}

/** 민감 값이 들어 있는지만 본다(가리지 않음). */
export function hasPII(input) { return maskPII(input).count > 0; }

export const KIND_LABEL = { rrn: '주민등록번호', card: '카드번호', account: '계좌번호', phone: '휴대전화번호', secret: '비밀번호·인증번호' };
/** 사용자에게 보일 한 줄. 가린 게 없으면 ''. */
export function maskNotice(kinds) {
  const k = (Array.isArray(kinds) ? kinds : []).filter((x) => KIND_LABEL[x]);
  return k.length ? k.map((x) => KIND_LABEL[x]).join('·') + '는 AI 에 보내지 않고 가렸습니다.' : '';
}
