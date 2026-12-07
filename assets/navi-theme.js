/* assets/navi-theme.js — 나비웹 기본 색(슬레이트·앰버)과 사용자 색 설정 (2026-12-07, 주피터 지시)
 * 테마는 세 가지다. 'slate' = 슬레이트·앰버(기본, 어두운 청회색 + 앰버 강조), 'blue' = 청색 Material(옵션 1),
 * 'custom' = 고른 강조색(hex) 하나에서 Material 3 색 이름들을 만든 밝은 테마.
 * 저장은 localStorage('navi_theme') + 'navi_theme_hex'(custom 일 때). 예전에 hex 만 저장한 사용자는 custom 으로 이어진다.
 * 같은 출처의 다른 문서(iframe)는 storage 이벤트로 바로 따라온다.
 * 처음 그리기 전에 적용하도록 <head> 에서 일반 스크립트로 불러온다. 아무것도 고르지 않았으면 슬레이트·앰버다. */
(function () {
  'use strict';
  var KEY = 'navi_theme_hex', MODE_KEY = 'navi_theme', BLUE = '#2563EB', DEFAULT = 'slate';
  /* 슬레이트·앰버: 첨부 이미지(#344955 · #FAAB1A · #C3CACF)에서 뽑은 어두운 테마 */
  var SLATE = {
    primary: '#FAAB1A', onPrimary: '#2A1F00', dark: '#E39A0A', container: '#5B5B49', onContainer: '#FFD98A',
    surface: '#2A3B46', surfaceC: '#344955', surfaceCh: '#3E5666', onSurface: '#F8FAFB', onSurfaceV: '#D3DBE0',
    outlineV: '#4A6472', border: '#6B7F8B', appbar: '#344955', meBg: '#FAAB1A', meTxt: '#2A1F00', aiBg: '#3E5666', dark_ui: true
  };
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function parse(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    var n = parseInt(m[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function toHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
    if (d) {
      s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
    }
    return [h, s, l];
  }
  function hex(h, s, l) {
    s = clamp(s, 0, 1); l = clamp(l, 0, 1);
    var c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    function p(v) { var t = Math.round((v + m) * 255).toString(16); return t.length < 2 ? '0' + t : t; }
    return '#' + p(r) + p(g) + p(b);
  }
  function lum(rgb) {
    var a = rgb.map(function (v) { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); });
    return .2126 * a[0] + .7152 * a[1] + .0722 * a[2];
  }
  function tokens(seed) {
    var rgb = parse(seed) || parse(BLUE), p = toHsl(rgb[0], rgb[1], rgb[2]), h = p[0], s = clamp(p[1], .3, .95);
    var light = lum(rgb) > .42;   /* 아주 밝은 색(연두·노랑)은 글자를 어둡게 */
    var primary = '#' + ((1 << 24) + (rgb[0] << 16) + (rgb[1] << 8) + rgb[2]).toString(16).slice(1);
    var surf = hex(h, .6, .988);
    return {
      appbar: surf,
      primary: primary.toUpperCase(),
      onPrimary: light ? '#1B1F2A' : '#FFFFFF',
      dark: hex(h, s, clamp(p[2] - .09, .12, .6)),
      container: hex(h, clamp(s * .85, .3, .9), .91),
      onContainer: hex(h, clamp(s, .4, .95), .17),
      surface: surf,
      surfaceC: hex(h, .32, .955),
      surfaceCh: hex(h, .26, .925),
      onSurface: hex(h, .22, .11),
      onSurfaceV: hex(h, .12, .32),
      outlineV: hex(h, .16, .82),
      border: hex(h, clamp(s * .7, .3, .8), .78)
    };
  }
  function resolve(mode, hexv) {
    /* 밝은 바탕의 PC·안내 화면(<html data-navi="light">)은 어두운 테마를 쓰지 않고 청색 Material 로 보인다 */
    if (mode === 'slate' && document.documentElement.getAttribute('data-navi') === 'light') mode = 'blue';
    if (mode === 'slate') return SLATE;
    var t = tokens(mode === 'blue' ? BLUE : hexv);
    t.meBg = t.container; t.meTxt = t.onContainer; t.aiBg = t.surfaceCh; t.dark_ui = false;
    return t;
  }
  /* 흰 바탕 위에 올리는 강조색 글자(탭·글자 버튼) — 앰버처럼 밝은 색은 4.5:1 이 되도록 어둡게 섞는다 */
  function ink(h) {
    var rgb = parse(h); if (!rgb) return h;
    for (var i = 0; i < 20 && lum(rgb) > .18; i++) rgb = rgb.map(function (v) { return Math.round(v * .94); });
    return '#' + rgb.map(function (v) { var t = v.toString(16); return t.length < 2 ? '0' + t : t; }).join('').toUpperCase();
  }
  function apply(mode, hexv) {
    var t = resolve(mode, hexv), st = document.documentElement.style, set = function (k, v) { st.setProperty(k, v); };
    set('--m3-primary', t.primary); set('--m3-on-primary', t.onPrimary); set('--m3-primary-dk', t.dark); set('--m3-primary-ink', ink(t.primary));
    set('--m3-primary-container', t.container); set('--m3-on-primary-container', t.onContainer);
    set('--m3-surface', t.surface); set('--m3-surface-c', t.surfaceC); set('--m3-surface-ch', t.surfaceCh);
    set('--m3-on-surface', t.onSurface); set('--m3-on-surface-v', t.onSurfaceV); set('--m3-outline-v', t.outlineV);
    set('--m3-ripple', 'color-mix(in srgb,' + t.primary + ' 14%,transparent)');
    set('--m3-appbar-bg', t.appbar); set('--m3-ai-bubble', t.aiBg); set('--panel-me-bg', t.meBg); set('--panel-me-txt', t.meTxt);
    st.colorScheme = t.dark_ui ? 'dark' : 'light';
    document.documentElement.classList.toggle('navi-dark', !!t.dark_ui);
    /* 옛 화면이 쓰는 강조색 이름도 같은 색을 따라가게 한다 */
    var dark = !!t.dark_ui; if (!dark) try { dark = document.documentElement.getAttribute('data-theme') === 'dark' || (document.documentElement.getAttribute('data-theme') !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { }
    ['--green', '--tint', '--accent-teal', '--brand-primary'].forEach(function (k) { set(k, t.primary); });
    ['--green-lt', '--accent-teal-lt', '--brand-primary-bg'].forEach(function (k) { set(k, t.container); });
    ['--green-dk', '--brand-primary-dark'].forEach(function (k) { set(k, t.dark); });
    set('--green-bd', t.border);
    if (!dark) { set('--teal', t.primary); set('--teal-d', t.dark); set('--teal-l', t.primary); set('--sky', t.container); set('--sky-l', t.surfaceC); }
    if (t.dark_ui) { set('--teal', t.primary); set('--teal-d', t.onContainer); set('--teal-l', t.primary); set('--sky', t.container); set('--sky-l', t.surfaceC); }   /* 금고(pdv.html)의 강조색 이름 */
    var meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', t.appbar);
  }
  function mode() {
    try {
      var m = localStorage.getItem(MODE_KEY);
      if (m === 'slate' || m === 'blue' || m === 'custom') return m;
      if (parse(localStorage.getItem(KEY))) return 'custom';   /* 예전에 색만 골라 둔 사용자 */
    } catch (e) { }
    return DEFAULT;
  }
  function get() { try { var v = localStorage.getItem(KEY); return parse(v) ? v.toUpperCase() : BLUE; } catch (e) { return BLUE; } }
  function current() { var m = mode(); return m === 'custom' ? get() : m; }
  function paint() { apply(mode(), get()); }
  function save(m, h) { try { localStorage.setItem(MODE_KEY, m); if (h) localStorage.setItem(KEY, h.toUpperCase()); } catch (e) { /* 저장 못 해도 이번 화면에는 적용 */ } }
  function set(seed) {   /* 색(hex) 또는 'slate' / 'blue' */
    if (seed === 'slate' || seed === 'blue') { save(seed); paint(); return true; }
    if (!parse(seed)) return false;
    if (seed.toUpperCase() === BLUE) { save('blue'); paint(); return true; }
    save('custom', seed); paint(); return true;
  }
  function reset() { try { localStorage.removeItem(MODE_KEY); localStorage.removeItem(KEY); } catch (e) { } paint(); }
  window.NaviTheme = { DEFAULT: DEFAULT, BLUE: BLUE, get: get, mode: mode, current: current, set: set, reset: reset, apply: paint, tokens: tokens, slate: SLATE };
  paint();
  window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === MODE_KEY) paint(); });
})();
