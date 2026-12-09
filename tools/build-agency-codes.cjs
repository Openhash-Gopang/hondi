#!/usr/bin/env node
/* 기관·부서 숫자 코드 색인 생성 (2026-12-09)
 * 사용: node tools/build-agency-codes.cjs <jeju-sp-directory.json> <central-sp-directory.json> [다른 지역 목록(busan-sp-directory.json 등)...]
 *   두 목록은 나비웹(mail 저장소 manual/)의 'AI 정부' 화면 자료다. 결과: assets/agency-codes.json
 *   { "0647283400": { n, k(분류), t(대표 전화), a(주소), g(gov-agency 페이지 govCode 또는 null), sp(SP 문서 경로), tmp(임시 코드면 1) } }
 * 숫자 코드를 스캔하면 webapp.html 이 이 색인으로 기관을 찾아 pages/agency-profile.html 을 연다. */
const fs = require('fs'), path = require('path');
const [jf, cf, ...more] = process.argv.slice(2);   // more: 제주 외 지방 목록(같은 모양). 각 파일은 tools/build_busan_directory.py 같은 도구가 만든다
if (!jf || !cf) { console.error('사용: node tools/build-agency-codes.cjs <jeju.json> <central.json>'); process.exit(1); }
global.window = {}; require(path.join(__dirname, '..', 'assets', 'gov-agency-data.js'));
const G = window.GOV_AGENCIES, byPath = {};
for (const k in G) { const p = G[k][2]; if (p) (byPath[p] = byPath[p] || []).push(k); }
const out = {}, dup = [];
function add(e, kind) {
  if (!e.c) return;
  const ks = e.sp ? (byPath[e.sp] || []) : [];
  const rec = { n: e.n, k: kind, sp: e.sp || null, g: ks.length === 1 ? ks[0] : null };
  if (e.t) rec.t = e.t; if (e.a) rec.a = e.a; if (e.tmp) rec.tmp = 1;
  if (out[e.c]) { dup.push(e.c); return; }
  out[e.c] = rec;
}
const J = JSON.parse(fs.readFileSync(jf, 'utf8')), C = JSON.parse(fs.readFileSync(cf, 'utf8'));
J.cats.forEach(c => { c.items.forEach(e => add(e, c.name)); if (c.sub) c.sub.items.forEach(e => add(e, c.sub.name)); });
const KN = { min: '중앙정부 · 부', agy: '중앙정부 · 처·청', com: '중앙정부 · 위원회·직속기구', legis: '입법', judi: '사법', pub: '공공기관', ent: '공기업', oth: '기타공공기관' };
C.items.forEach(e => add(e, KN[e.g] || '중앙'));
for (const f of more) { const R = JSON.parse(fs.readFileSync(f, 'utf8')); R.cats.forEach(c => { c.items.forEach(e => add(e, c.name)); if (c.sub) c.sub.items.forEach(e => add(e, c.sub.name)); }); }
fs.writeFileSync(path.join(__dirname, '..', 'assets', 'agency-codes.json'), JSON.stringify(out));
console.log('코드', Object.keys(out).length, '· 페이지 연결(g)', Object.values(out).filter(r => r.g).length, '· 중복 코드', dup.length);
