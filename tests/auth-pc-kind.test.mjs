import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const s = readFileSync(new URL('../auth/k-service-auth-client.js', import.meta.url), 'utf8');

test('공용 PC 확인: 로그인 성공 두 경로(문자 인증·폰 승인)가 확인 창을 거쳐 대기 중인 호출을 이어 준다', () => {
  assert.equal((s.match(/askPcKind\(resolveWaiters\)/g) || []).length, 2);
  assert.ok(s.includes('공용 PC입니까?'));
  assert.ok(s.includes("writeCookie('hondi_pc', 'own'"));
});
test('공용 PC 확인: 내 PC면 비활동 자동 로그아웃을 끄고, 로그아웃하면 선택을 지워 다시 묻는다', () => {
  assert.match(s, /return IDLE_MS > 0 && !IS_MOBILE && hasValidLogin\(\) && !isTestToken\(token\) && !isOwnPc\(\);/);
  assert.ok(s.includes("clearCookie('hondi_pc')"));
  assert.ok(s.includes('if (isOwnPc() && token) maybeRefresh();'), '내 PC는 접속 때 토큰을 조용히 갱신한다');
});
test('공용 PC 확인: 갱신·어댑트(persist) 경로에서는 묻지 않고, 창을 닫으면 공용 PC로 본다', () => {
  assert.ok(!/persist\([^)]*\);\s*askPcKind/.test(s));
  assert.ok(s.includes("e.key === 'Escape'") && s.includes("finish('public')"));
});
