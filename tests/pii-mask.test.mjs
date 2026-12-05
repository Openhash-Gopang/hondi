import test from 'node:test';
import assert from 'node:assert/strict';
import { maskPII, hasPII, maskNotice } from '../src/worker/pii-mask.js';

test('N4 마스킹: 카드·비밀번호·계좌·전화·주민번호·인증번호', () => {
  const c = (t, kind) => { const r = maskPII(t); assert.ok(r.kinds.includes(kind), t + ' → ' + JSON.stringify(r)); assert.ok(r.text.includes('(가림)'), t); return r.text; };
  assert.equal(c('카드번호 1234-5678-9012-3456 으로 결제해 줘', 'card'), '카드번호 (가림) 으로 결제해 줘');
  assert.equal(c('카드 1234567890123456 결제', 'card'), '카드 (가림) 결제');
  assert.equal(c('비밀번호는 abc1234 야 로그인해 줘', 'secret'), '비밀번호는 (가림) 야 로그인해 줘');
  c('PW: Hunter2!', 'secret'); c('인증번호 123456 이야', 'secret'); c('핀번호 4821 입니다', 'secret');
  c('신한 110-123-456789 계좌로 5만원 송금', 'account'); c('계좌번호 1002 123 456789 로 보내', 'account');
  c('전화 010-1234-5678 로 인증', 'phone'); c('01012345678 로 연락', 'phone');
  c('주민번호 900101-1234567 입니다', 'rrn'); c('9001011234567', 'rrn');
});
test('마스킹: 서비스에 필요한 값·일반 문장은 그대로', () => {
  for (const t of ['사업자번호 123-45-67890 조회', 'email a@b.com 으로 보내 줘', '비밀번호 변경해 줘', 'pin reset 방법', '02-123-4567 로 전화', '2026-12-06 오전 10시', '소장 작성해 줘', '금액은 1,000,000원']) assert.equal(maskPII(t).text, t, t);
  assert.equal(hasPII('등본 발급해 줘'), false);
});
test('마스킹 알림 문구', () => {
  assert.equal(maskNotice(['card', 'secret']), '카드번호·비밀번호·인증번호는 AI 에 보내지 않고 가렸습니다.');
  assert.equal(maskNotice([]), '');
});

// mail agent-bridge.js maskInfo 의 사본과 같은 입력·같은 결과(mail tests/home-issue.test.mjs 의 MASK_CASES 와 동일 목록 — 한쪽을 바꾸면 다른 쪽도)
const MASK_CASES = [
  ['카드번호 1234-5678-9012-3456 으로 결제해 줘', '카드번호 (가림) 으로 결제해 줘', ['card']],
  ['카드 1234567890123456 결제', '카드 (가림) 결제', ['card']],
  ['비밀번호는 abc1234 야 로그인해 줘', '비밀번호는 (가림) 야 로그인해 줘', ['secret']],
  ['PW: Hunter2!', 'PW: (가림)', ['secret']],
  ['인증번호 123456 이야', '인증번호 (가림) 이야', ['secret']],
  ['신한 110-123-456789 계좌로 5만원 송금', '신한 (가림) 계좌로 5만원 송금', ['account']],
  ['계좌번호 1002 123 456789 로 보내', '계좌번호 (가림) 로 보내', ['account']],
  ['전화 010-1234-5678 로 인증', '전화 (가림) 로 인증', ['phone']],
  ['주민번호 900101-1234567 입니다', '주민번호 (가림) 입니다', ['rrn']],
  ['사업자번호 123-45-67890 조회', '사업자번호 123-45-67890 조회', []],
  ['비밀번호 변경해 줘', '비밀번호 변경해 줘', []],
  ['pin reset 방법', 'pin reset 방법', []],
  ['email a@b.com 으로 보내 줘', 'email a@b.com 으로 보내 줘', []],
  ['02-123-4567 로 전화', '02-123-4567 로 전화', []],
  ['2026-12-06 오전 10시', '2026-12-06 오전 10시', []],
];
test('서버·클라이언트 마스킹 사본 일치 벡터', () => {
  for (const [t, want, kinds] of MASK_CASES) { const r = maskPII(t); assert.equal(r.text, want, t); assert.deepEqual(r.kinds, kinds, t); }
});

test('worker.js: /kmail/assist 는 빠른 규칙·AI 호출보다 먼저 서버에서 가리고, 응답에 masked 종류를 싣는다', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /_maskPII\(clean\[i\]\.content\)[\s\S]{0,400}const last = clean\[clean\.length - 1\]\.content;[\s\S]{0,3000}_assistQuick\(last/);
  assert.ok((w.match(/\.\.\._mk/g) || []).length >= 4);
});
