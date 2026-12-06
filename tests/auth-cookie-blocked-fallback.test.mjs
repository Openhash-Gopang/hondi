// 2026-12-07 — 쿠키 저장이 막힌 환경에서 폰 승인 직후 로그인 창이 또 뜨지 않게 하는 보강 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../auth/k-service-auth-client.js', import.meta.url), 'utf8');

test('persist 가 쿠키 저장 여부를 확인해 cookieBlocked 를 기록한다', () => {
  assert.match(src, /cookieBlocked = readCookie\(COOKIE_TOKEN\) !== t;/);
});
test('쿠키를 못 쓰는 환경에서는 syncFromCookie 가 유효한 메모리 토큰을 지우지 않는다', () => {
  assert.match(src, /if \(cookieBlocked && Date\.now\(\) < tokenExp - 30000\) return;/);
});
test('로그아웃(clear)은 cookieBlocked 를 되돌린다', () => {
  assert.match(src, /token = null; tokenExp = 0; cookieBlocked = false;/);
});
