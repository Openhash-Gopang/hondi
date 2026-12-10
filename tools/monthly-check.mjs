#!/usr/bin/env node
// AI 정부 - 지방 월간 점검 (읽기 전용, 2026-12-11) — 설계: 'AI 정부 - 지방 월간 점검 설계 제안서'
// 이 도구는 파일을 읽어 비교·보고서만 만든다. 목록 데이터(tools/region-data, assets)는 고치지 않는다. 고치는 일은 사람이 승인한 뒤 PR 로만 한다.
//   snapshot [--out tools/monthly/YYYY-MM.json]   현재 assets/agency-codes.json 을 저장(코드·이름·구분·임시 여부만)
//   report   [--prev tools/monthly/지난달.json] [--collected 수집.json] [--html out.html]   변경 요약 보고서
// collected 형식: { "<구분 k>": ["이름", …] } — 공식 출처에서 새로 읽은 이름 목록. 지난 스냅샷에 있던 이름이 collected 에 없으면
//   '삭제'가 아니라 '수집 실패 의심'으로 먼저 분류한다(출처 화면이 개편되면 조용히 빈 값이 올 수 있으므로). 삭제는 사람이 확인한 뒤에만.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const lite = (codes) => Object.fromEntries(Object.entries(codes).map(([c, v]) => [c, { n: v.n, k: v.k, tmp: v.tmp ? 1 : 0 }]));

export function diff(prev, cur) {
  const out = { added: [], removed: [], renamed: [], promoted: [], numberChanged: [] };
  const byNK = (m) => new Map(Object.entries(m).map(([c, v]) => [v.n + '|' + v.k, { c, ...v }]));
  const pn = byNK(prev), cn = byNK(cur);
  for (const [c, v] of Object.entries(cur)) {
    if (prev[c]) { if (prev[c].n !== v.n) out.renamed.push({ code: c, from: prev[c].n, to: v.n, k: v.k }); continue; }
    const old = pn.get(v.n + '|' + v.k);
    if (old) { (old.tmp && !v.tmp ? out.promoted : out.numberChanged).push({ n: v.n, k: v.k, from: old.c, to: c }); continue; }
    out.added.push({ code: c, n: v.n, k: v.k });
  }
  for (const [c, v] of Object.entries(prev)) if (!cur[c] && !cn.get(v.n + '|' + v.k)) out.removed.push({ code: c, n: v.n, k: v.k });
  return out;
}

export function compareCollected(snapshot, collected) {
  const res = { newInSource: [], missingInSource: [], checked: 0 };
  for (const [k, names] of Object.entries(collected || {})) {
    const have = new Set(Object.values(snapshot).filter((v) => v.k === k).map((v) => v.n));
    const got = new Set(names);
    res.checked += 1;
    for (const n of got) if (!have.has(n)) res.newInSource.push({ k, n });
    for (const n of have) if (!got.has(n)) res.missingInSource.push({ k, n, class: got.size ? '삭제 후보(사람 확인 필요)' : '수집 실패 의심' });
  }
  return res;
}

export function stats(m) {
  const all = Object.values(m), tmp = all.filter((v) => v.tmp).length;
  const byK = {}; for (const v of all) { const b = (byK[v.k] ||= { total: 0, tmp: 0 }); b.total++; b.tmp += v.tmp; }
  return { total: all.length, official: all.length - tmp, tmp, byK };
}

export function reportText({ prev, cur, collected, prevLabel = '지난달', curLabel = '이번 달' }) {
  const s1 = stats(cur), s0 = prev ? stats(prev) : null, L = [];
  const dl = (a, b) => (s0 ? ` (${b - a >= 0 ? '+' : ''}${b - a})` : '');
  L.push(`# AI 정부 - 지방 월간 점검 — ${curLabel}`, '', `- 전체 ${s1.total}곳${dl(s0?.total, s1.total)} · 공식 번호 ${s1.official}곳${dl(s0?.official, s1.official)} · 임시 번호 ${s1.tmp}곳${dl(s0?.tmp, s1.tmp)}`);
  if (prev) {
    const d = diff(prev, cur);
    L.push(`- ${prevLabel} 대비: 추가 ${d.added.length} · 삭제 ${d.removed.length} · 이름 변경 ${d.renamed.length} · 임시→공식 ${d.promoted.length} · 번호 변경 ${d.numberChanged.length}`);
    const sec = (t, a, f) => { if (a.length) { L.push('', `## ${t} (${a.length})`); a.slice(0, 50).forEach((x) => L.push('- ' + f(x))); if (a.length > 50) L.push(`- … 외 ${a.length - 50}건`); } };
    sec('삭제 — 사람 확인 후에만 반영', d.removed, (x) => `${x.n} [${x.k}] ${x.code}`);
    sec('이름 변경 — 사람 확인 후에만 반영', d.renamed, (x) => `${x.from} → ${x.to} [${x.k}]`);
    sec('추가', d.added, (x) => `${x.n} [${x.k}]`);
    sec('임시 → 공식 번호', d.promoted, (x) => `${x.n}: ${x.from} → ${x.to}`);
    sec('번호 변경', d.numberChanged, (x) => `${x.n}: ${x.from} → ${x.to}`);
  } else L.push('- 지난 스냅샷이 없어 이번 값을 기준으로 저장합니다.');
  if (collected) {
    const c = compareCollected(cur, collected);
    L.push('', `## 출처 대조 (${c.checked}개 구분)`, `- 출처에는 있고 목록에 없음 ${c.newInSource.length} · 목록에는 있고 출처에 없음 ${c.missingInSource.length}`);
    c.newInSource.slice(0, 30).forEach((x) => L.push(`  - 추가 후보: ${x.n} [${x.k}]`));
    c.missingInSource.slice(0, 30).forEach((x) => L.push(`  - ${x.class}: ${x.n} [${x.k}]`));
  }
  L.push('', '※ 이 보고서는 읽기 전용 점검 결과입니다. 삭제·통합·명칭 변경은 사람이 확인한 뒤에만 반영합니다.');
  return L.join('\n');
}

function main() {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const cmd = process.argv[2], root = new URL('..', import.meta.url).pathname;
  const cur = lite(JSON.parse(readFileSync(root + 'assets/agency-codes.json', 'utf8')));
  if (cmd === 'snapshot') {
    const out = arg('--out') || root + 'tools/monthly/' + new Date().toISOString().slice(0, 7) + '.json';
    mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(cur)); console.log('스냅샷 저장', out, Object.keys(cur).length + '곳');
  } else if (cmd === 'report') {
    const prev = arg('--prev') ? JSON.parse(readFileSync(arg('--prev'), 'utf8')) : null;
    const collected = arg('--collected') ? JSON.parse(readFileSync(arg('--collected'), 'utf8')) : null;
    const t = reportText({ prev, cur, collected });
    if (arg('--html')) writeFileSync(arg('--html'), `<!doctype html><meta charset="utf-8"><title>월간 점검</title><body style="font:14px/1.6 system-ui;max-width:760px;margin:24px auto"><pre style="white-space:pre-wrap">${t.replace(/[&<]/g, (c) => (c === '&' ? '&amp;' : '&lt;'))}</pre>`);
    console.log(t);
  } else { console.error('사용법: monthly-check.mjs snapshot|report [--prev …] [--collected …] [--html …]'); process.exit(2); }
}
if (import.meta.url === 'file://' + process.argv[1]) main();
