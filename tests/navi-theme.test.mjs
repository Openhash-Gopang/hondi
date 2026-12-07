import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const rd = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function load(attrs = {}, saved = {}) {
  const store = { ...saved }, style = {}, classes = new Set();
  const ctx = {
    window: { addEventListener() {}, matchMedia: () => ({ matches: false }) },
    document: { documentElement: { style: { setProperty(k, v) { style[k] = v; } }, getAttribute: (k) => (k in attrs ? attrs[k] : null), classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } }, querySelector: () => null },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
  };
  vm.createContext(ctx); vm.runInContext(rd('assets/navi-theme.js'), ctx);
  return { T: ctx.window.NaviTheme, store, style, classes };
}

test('기본 테마는 슬레이트·앰버(첨부 이미지의 #344955·#FAAB1A)이고 어두운 표시가 켜진다', () => {
  const { T, style, classes } = load();
  assert.equal(T.mode(), 'slate'); assert.equal(T.current(), 'slate');
  assert.equal(style['--m3-primary'], '#FAAB1A'); assert.equal(style['--m3-surface-c'], '#344955');
  assert.equal(style['--m3-on-primary'], '#2A1F00'); assert.equal(style['--panel-me-bg'], '#FAAB1A');
  assert.ok(classes.has('navi-dark')); assert.equal(style.colorScheme, undefined);
  for (const k of ['--m3-primary-container', '--m3-surface', '--m3-on-surface', '--green', '--teal']) assert.match(style[k], /^#[0-9a-f]{6}$/i, k);
});
test('청색은 선택 옵션 1: 고르면 청색 Material 이고 어두운 표시가 꺼진다', () => {
  const { T, store, style, classes } = load();
  assert.ok(T.set('blue'));
  assert.equal(store.navi_theme, 'blue'); assert.equal(T.current(), 'blue');
  assert.equal(style['--m3-primary'], '#2563EB'); assert.equal(style['--m3-on-primary'], '#FFFFFF');
  assert.ok(!classes.has('navi-dark'));
  assert.ok(T.set('#2563eb')); assert.equal(store.navi_theme, 'blue');   // 같은 색 직접 입력도 청색
});
test('사용자가 고른 색을 저장·적용하고, 기본(슬레이트·앰버)으로 되돌릴 수 있다', () => {
  const { T, store, style } = load();
  assert.ok(T.set('#db2777'));
  assert.equal(store.navi_theme, 'custom'); assert.equal(store.navi_theme_hex, '#DB2777'); assert.equal(style['--m3-primary'], '#DB2777');
  assert.ok(!T.set('분홍'));
  T.reset(); assert.equal(store.navi_theme, undefined); assert.equal(store.navi_theme_hex, undefined); assert.equal(style['--m3-primary'], '#FAAB1A');
});
test('예전에 색(hex)만 저장한 사용자는 그 색을 그대로 쓴다', () => {
  const { T, style } = load({}, { navi_theme_hex: '#16A34A' });
  assert.equal(T.mode(), 'custom'); assert.equal(style['--m3-primary'], '#16A34A');
});
test('밝은 바탕 화면(data-navi="light")은 슬레이트 대신 청색으로 보인다', () => {
  const { T, style, classes } = load({ 'data-navi': 'light' });
  assert.equal(T.mode(), 'slate'); assert.equal(style['--m3-primary'], '#2563EB'); assert.ok(!classes.has('navi-dark'));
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
  assert.match(h, /data-key="blue"/); assert.match(h, /data-key="slate"/);
  assert.match(h, /id="navi-swatches"/); assert.match(h, /id="navi-color-input"/); assert.match(h, /id="navi-color-reset"/);
});
test('메뉴·금고 화면도 같은 색을 따른다', () => {
  for (const f of ['left-menu.html', 'right-menu.html', 'pdv.html']) assert.match(rd(f), /\/assets\/navi-theme\.js/, f);
});
test('밝은 PC·안내 화면은 data-navi="light" 로 청색을 유지한다', () => {
  for (const f of ['desktop', 'privacy', 'profile', 'usage', 'register-profile', 'integrated-system', 'terms-of-use', 'user-manual']) assert.match(rd(f + '.html'), /<html[^>]*data-navi="light"/, f);
});
