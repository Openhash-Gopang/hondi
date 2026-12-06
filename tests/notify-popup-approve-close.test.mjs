// 2026-12-07 — 알림 허용 팝업(글자 1px 축소·'네' 기본 선택)과 폰 승인 완료 뒤 창 자동 닫기 회귀 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const gate = readFileSync(new URL('../src/gopang/ui/notify-gate.js', import.meta.url), 'utf8');
const approve = readFileSync(new URL('../auth/device-link-approve.html', import.meta.url), 'utf8');

test('알림 팝업 글자 크기가 1px 줄었다(제목 18, 버튼 15)', () => {
  assert.ok(!/font-size:19px/.test(gate), '옛 제목 크기 19px 가 남아 있다');
  assert.ok(!/font-size:16px;font-weight:700;cursor:pointer/.test(gate), '옛 버튼 크기 16px 가 남아 있다');
  assert.match(gate, /font-size:18px;font-weight:700/);
  assert.match(gate, /font-size:15px;font-weight:700;cursor:pointer/);
});
test("알림 팝업은 '네'가 기본 선택(포커스)이다", () => {
  assert.match(gate, /#notify-gate-go'\)\.focus\(/);
  assert.match(gate, /#nsg-yes'\)\.focus\(/);
});
test('폰 승인이 끝나면 완료 메시지 뒤 창을 스스로 닫는다', () => {
  assert.match(approve, /function _closeSelfSoon\(\)[\s\S]{0,200}window\.close\(\)/);
  const ok = approve.match(/function _onDeliverSuccess\(\) \{[\s\S]*?\n  \}/)[0];
  assert.match(ok, /_closeSelfSoon\(\)/);
});

test('데스크톱 앱(NaviwebDesktop UA)에서는 알림 등록 팝업을 띄우지 않는다', () => {
  const src = readFileSync(new URL('../src/gopang/ui/notify-gate.js', import.meta.url), 'utf8');
  assert.match(src, /_inDesktopApp = \(\) => \/NaviwebDesktop\\\//);
  assert.match(src, /if \(_inDesktopApp\(\) \|\| !_supported\(\)/);
});
