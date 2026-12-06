/* assets/navi-pinch.js — 두 손가락으로 벌리면 글자가 커지고 오므리면 작아진다(2026-12-07, 주피터 지시).
 * 값은 hondi-fontscale.js 의 --hondi-fs (80~200%)와 같고, 손을 떼는 순간 저장한다.
 * 브라우저 자체 확대는 막고(touch-action), 레이아웃은 그대로 둔 채 글자 크기만 바꾼다. */
(function () {
  'use strict';
  var d = document, root = d.documentElement;
  if (typeof window.getHondiFontScale !== 'function') return;
  var start = null, last = 0, raf = 0, pending = 0, toastT = 0;
  function dist(t) { var dx = t[0].clientX - t[1].clientX, dy = t[0].clientY - t[1].clientY; return Math.sqrt(dx * dx + dy * dy); }
  function toast(p) {
    var s = d.getElementById('m3-snack');
    if (!s) { s = d.createElement('div'); s.id = 'm3-snack'; s.setAttribute('role', 'status'); s.setAttribute('aria-live', 'polite'); d.body.appendChild(s); }
    s.textContent = '글자 크기 ' + p + '%'; s.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { s.classList.remove('show'); }, 900);
  }
  function paint() { raf = 0; if (!pending) return; last = window.previewHondiFontScale(pending); toast(last); }
  d.addEventListener('touchstart', function (e) {
    if (e.touches.length === 2) { start = { d: dist(e.touches), s: window.getHondiFontScale() }; last = start.s; }
  }, { passive: true });
  d.addEventListener('touchmove', function (e) {
    if (!start || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    var k = dist(e.touches) / Math.max(start.d, 1);
    pending = start.s * Math.pow(k, 0.9);          /* 손가락 간격 변화보다 살짝 완만하게 */
    if (!raf) raf = requestAnimationFrame(paint);
  }, { passive: false });
  function end(e) {
    if (!start || (e.touches && e.touches.length >= 2)) return;
    start = null; pending = 0;
    if (last) window.setHondiFontScale(last);
    last = 0;
  }
  d.addEventListener('touchend', end, { passive: true });
  d.addEventListener('touchcancel', end, { passive: true });
  /* iOS 사파리의 쪽 확대 제스처는 끈다. */
  ['gesturestart', 'gesturechange'].forEach(function (n) { d.addEventListener(n, function (e) { e.preventDefault(); }); });
  root.classList.add('navi-pinch');
})();
