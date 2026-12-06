/* assets/navi-theme.js — 나비웹 기본 색(청색 Material Design)과 사용자 색 설정 (2026-12-07, 주피터 지시)
 * 고른 강조색(hex) 하나에서 Material 3 의 색 이름들을 만들어 <html> 에 적용한다.
 * 저장은 localStorage('navi_theme_hex'). 같은 출처의 다른 문서(iframe)는 storage 이벤트로 바로 따라온다.
 * 처음 그리기 전에 적용하도록 <head> 에서 일반 스크립트로 불러온다. 아무것도 고르지 않았으면 기본 청색이다. */
(function () {
  'use strict';
  var KEY = 'navi_theme_hex', DEFAULT = '#2563EB';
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
    var rgb = parse(seed) || parse(DEFAULT), p = toHsl(rgb[0], rgb[1], rgb[2]), h = p[0], s = clamp(p[1], .3, .95);
    var light = lum(rgb) > .42;   /* 아주 밝은 색(연두·노랑)은 글자를 어둡게 */
    var primary = '#' + ((1 << 24) + (rgb[0] << 16) + (rgb[1] << 8) + rgb[2]).toString(16).slice(1);
    return {
      primary: primary.toUpperCase(),
      onPrimary: light ? '#1B1F2A' : '#FFFFFF',
      dark: hex(h, s, clamp(p[2] - .09, .12, .6)),
      container: hex(h, clamp(s * .85, .3, .9), .91),
      onContainer: hex(h, clamp(s, .4, .95), .17),
      surface: hex(h, .6, .988),
      surfaceC: hex(h, .32, .955),
      surfaceCh: hex(h, .26, .925),
      onSurface: hex(h, .22, .11),
      onSurfaceV: hex(h, .12, .32),
      outlineV: hex(h, .16, .82),
      border: hex(h, clamp(s * .7, .3, .8), .78)
    };
  }
  function apply(seed) {
    var t = tokens(seed), st = document.documentElement.style, set = function (k, v) { st.setProperty(k, v); };
    set('--m3-primary', t.primary); set('--m3-on-primary', t.onPrimary); set('--m3-primary-dk', t.dark);
    set('--m3-primary-container', t.container); set('--m3-on-primary-container', t.onContainer);
    set('--m3-surface', t.surface); set('--m3-surface-c', t.surfaceC); set('--m3-surface-ch', t.surfaceCh);
    set('--m3-on-surface', t.onSurface); set('--m3-on-surface-v', t.onSurfaceV); set('--m3-outline-v', t.outlineV);
    set('--m3-ripple', 'color-mix(in srgb,' + t.primary + ' 14%,transparent)');
    /* 옛 화면이 쓰는 강조색 이름도 같은 색을 따라가게 한다 */
    var dark = false; try { dark = document.documentElement.getAttribute('data-theme') === 'dark' || (document.documentElement.getAttribute('data-theme') !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { }
    ['--green', '--tint', '--accent-teal', '--brand-primary'].forEach(function (k) { set(k, t.primary); });
    ['--green-lt', '--accent-teal-lt', '--brand-primary-bg'].forEach(function (k) { set(k, t.container); });
    ['--green-dk', '--brand-primary-dark'].forEach(function (k) { set(k, t.dark); });
    set('--green-bd', t.border);
    if (!dark) { set('--teal', t.primary); set('--teal-d', t.dark); set('--teal-l', t.primary); set('--sky', t.container); set('--sky-l', t.surfaceC); }   /* 금고(pdv.html)의 강조색 이름 */
    var meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', t.surface);
  }
  function get() { try { var v = localStorage.getItem(KEY); return parse(v) ? v : DEFAULT; } catch (e) { return DEFAULT; } }
  function set(seed) {
    if (!parse(seed)) return false;
    try { localStorage.setItem(KEY, seed.toUpperCase()); } catch (e) { /* 저장 못 해도 이번 화면에는 적용 */ }
    apply(seed); return true;
  }
  function reset() { try { localStorage.removeItem(KEY); } catch (e) { } apply(DEFAULT); }
  window.NaviTheme = { DEFAULT: DEFAULT, get: get, set: set, reset: reset, apply: apply, tokens: tokens };
  apply(get());
  window.addEventListener('storage', function (e) { if (e.key === KEY) apply(get()); });
})();
