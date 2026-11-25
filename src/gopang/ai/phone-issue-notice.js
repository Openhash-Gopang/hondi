// 폰 화면의 서류 발급 지시 안내(2026-11-26). 폰에는 PC용 나비웹 도우미(Chrome 확장)가 없어 대신 발급할 수 없다.
// 지금 발급해 달라는 분명한 지시만 잡는다 — 질문·설명 요청·부정은 null(AI 가 답한다).
// PC 쪽 판별은 mail 저장소 agent-bridge.js 의 issueIntent 이다.
const DOCS = /주민\s*등록\s*(?:표\s*)?(?:등본|초본)|가족\s*관계\s*증명서|혼인\s*관계\s*증명서|기본\s*증명서|(?:납세|완납)\s*증명서?|소득\s*금액\s*증명|사업자\s*등록\s*증명|병적\s*증명서|건강\s*보험\s*자격\s*득실\s*확인서|국민\s*연금\s*가입\s*(?:자\s*)?증명|토지\s*대장|건축물\s*대장|등기(?:부\s*)?\s*(?:등본|사항\s*(?:전부\s*)?증명서)|등본|초본/;
const ORDER = /(?:발급|발행|출력)\s*(?:좀\s*)?(?:받아\s*)?(?:해\s*(?:줘|주세요|줄래|주라|주십시오|달라|라)?|해$|줘|주세요|부탁|신청해|받아\s*(?:줘|주세요|와)|받고\s*싶|받아야\s*(?:해|돼|함)|하자|$)|(?:발급|발행)\s*받아\s*$|(?:떼|뽑아)\s*(?:어\s*)?(?:좀\s*)?(?:줘|주세요|줄래|주라|와|달라)|떼\s*(?:야\s*(?:해|돼)|고\s*싶)/;
const NOT = /[?？]|어떻게|방법|뭐|무엇|무슨|얼마|수수료|비용|언제|어디|왜|차이|가능|안\s*(?:돼|되|나)|하지\s*마|말고|취소|메일|편지|보내|작성|위임/;
const PHONE_UA = /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|IEMobile|Opera Mini|webOS/i;
export const PHONE_ISSUE_TEXT = '폰에서는 아직 서류를 대신 발급해 드릴 수 없습니다. 실행한 작업은 없습니다. PC의 Chrome에서 나비웹 도우미를 켜고 naviweb.kr 에 로그인한 뒤 같은 말씀을 해 주시면, 로그인과 결제만 직접 하시면 되도록 진행합니다.';

export function phoneIssueNotice(text, { ua = '', search = '' } = {}) {
  if (!PHONE_UA.test(ua) || /[?&]embed=/.test(search)) return null;   // PC 화면·PC 에 끼워 넣은 대화창은 대상이 아니다
  const t = String(text || '').trim();
  if (!t || t.length > 80 || /\n/.test(t) || NOT.test(t) || !ORDER.test(t) || !DOCS.test(t)) return null;
  return PHONE_ISSUE_TEXT;
}
