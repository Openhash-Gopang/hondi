import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const rd = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function load() {
  const store = {}, style = {};
  const ctx = {
    window: { addEventListener() {}, matchMedia: () => ({ matches: false }) },
    document: { documentElement: { style: { setProperty(k, v) { style[k] = v; } }, getAttribute: () => null }, querySelector: () => null },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
  };
  vm.createContext(ctx); vm.runInContext(rd('assets/navi-theme.js'), ctx);
  return { T: ctx.window.NaviTheme, store, style };
}

test('기본 색은 첨부한 청색(#2563EB)이고 Material 색 이름이 만들어진다', () => {
  const { T, style } = load();
  assert.equal(T.get(), '#2563EB');
  assert.equal(style['--m3-primary'], '#2563EB');
  assert.equal(style['--m3-on-primary'], '#FFFFFF');
  for (const k of ['--m3-primary-container', '--m3-surface', '--m3-on-surface', '--green', '--teal']) assert.match(style[k], /^#[0-9a-f]{6}$/i, k);
});
test('사용자가 고른 색을 저장·적용하고, 기본 색으로 되돌릴 수 있다', () => {
  const { T, store, style } = load();
  assert.ok(T.set('#db2777'));
  assert.equal(store.navi_theme_hex, '#DB2777'); assert.equal(style['--m3-primary'], '#DB2777');
  assert.ok(!T.set('분홍'));
  T.reset(); assert.equal(store.navi_theme_hex, undefined); assert.equal(style['--m3-primary'], '#2563EB');
});
test('아주 밝은 색은 위의 글자를 어둡게 한다', () => {
  const { T } = load();
  assert.notEqual(T.tokens('#FFEB3B').onPrimary, '#FFFFFF');
});
test('글자 크기: 두 손가락 확대·축소(80~200)와 단계 단추가 같은 값을 쓴다', () => {
  const fs = rd('assets/hondi-fontscale.js'), pinch = rd('assets/navi-pinch.js');
  assert.match(fs, /MIN = 80, MAX = 200/);
  assert.match(fs, /previewHondiFontScale/);
  assert.match(pinch, /touchmove/); assert.match(pinch, /setHondiFontScale/); assert.match(pinch, /gesturestart/);
});
test('webapp.html: 테마·확대 스크립트와 설정의 색상 패널', () => {
  const h = rd('webapp.html');
  assert.match(h, /\/assets\/navi-theme\.js/); assert.match(h, /\/assets\/navi-pinch\.js/);
  assert.match(h, /id="navi-swatches"/); assert.match(h, /id="navi-color-input"/); assert.match(h, /id="navi-color-reset"/);
});
test('메뉴·금고 화면도 같은 색을 따른다', () => {
  for (const f of ['left-menu.html', 'right-menu.html', 'pdv.html']) assert.match(rd(f), /\/assets\/navi-theme\.js/, f);
});
