// 2026-12-07 — 데스크톱 앱: 새 창도 내장 도우미·같은 로그인(세션)으로 열고, 내려받은 업데이트는 쓰는 중이 아닐 때 저절로 적용한다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const main = readFileSync(new URL('../ops/naviweb-desktop/src/main.js', import.meta.url), 'utf8');

test('새 창은 본창과 같은 세션(persist:naviweb)·같은 preload 로 열린다', () => {
  const i = main.indexOf('setWindowOpenHandler');
  const h = main.slice(i, i + 1800);
  assert.match(h, /overrideBrowserWindowOptions:[\s\S]*webPreferences: \{ preload: path\.join\(__dirname, 'preload\.js'\)[^}]*partition: 'persist:naviweb'/);
});
test('새 창의 사용자 에이전트에도 나비웹 데스크톱 표식을 건다', () => {
  assert.match(main, /on\('did-create-window', \(child\) => \{ try \{ child\.webContents\.setUserAgent\(_ua\)/);
});
test('내려받은 업데이트는 쓰는 중이 아닐 때 저절로 적용한다(도우미 작업창이 열려 있으면 미룬다)', () => {
  assert.match(main, /setTimeout\(autoApplyUpdate, 5000\);/);
  assert.match(main, /const AUTO_APPLY_IDLE_MS = 10 \* 60 \* 1000;/);
  assert.match(main, /function helperBusy\(\) \{[^\n]*_tabs[^\n]*t\.size > 0/);
  assert.match(main, /if \(\(visible && !idle\) \|\| helperBusy\(\)\) \{ setTimeout\(autoApplyUpdate, 60 \* 1000\); return; \}/);
  assert.match(main, /updater\.quitAndInstall\(true, true\)/);
});
