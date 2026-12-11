// install-gate.js — 도우미 패널처럼 다른 화면 안에 들어 있을 때는 설치 안내창을 만들지 않는다(2026-12-11)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../src/pwa/install-gate.js', import.meta.url), 'utf8');

function run({ embedded }) {
  const added = []; const classes = new Set();
  const body = { classList: { contains: () => true }, appendChild: (e) => added.push(e) };
  const win = { matchMedia: () => ({ matches: false }), addEventListener() {}, naviCanInstall: () => false };
  win.self = win; win.top = embedded ? {} : win;
  const doc = { documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } }, head: { appendChild() {} }, body, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, querySelector() {} }), getElementById: () => null, addEventListener() {} };
  const nav = { userAgent: 'Mozilla/5.0 (Linux; Android 16; moto edge 70) Chrome/140 Mobile Safari/537.36' };
  const store = new Map(); const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  new Function('window', 'document', 'navigator', 'location', 'sessionStorage', 'localStorage', 'setTimeout', src)(win, doc, nav, { search: '' }, ls, ls, () => 0);
  return { classes };
}
test('최상위 폰 탭에서는 설치 안내창을 준비한다(기존 동작)', () => { assert.ok(run({ embedded: false }).classes.has('navi-need-pwa')); });
test('패널처럼 iframe 안에서는 만들지 않는다', () => { assert.ok(!run({ embedded: true }).classes.has('navi-need-pwa')); });
