#!/usr/bin/env node
// 업무 정보(assets/agency-duties.json) 점검 — 사실을 새로 만들지 않고, 비어 있거나 근거가 약한 항목만 센다 (2026-12-10).
// 사용: node tools/audit-agency-duties.cjs [--json]
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const duties = JSON.parse(fs.readFileSync(path.join(root, 'assets/agency-duties.json'), 'utf8'));
const codes = JSON.parse(fs.readFileSync(path.join(root, 'assets/agency-codes.json'), 'utf8'));
const out = { total: 0, byStatus: {}, problems: { noCode: [], okNoSource: [], partialNoSource: [], emptyDuties: [], nameMismatch: [] /* 안내용: 업무 정보 쪽 이름과 목록 이름이 다른 항목 */ }, codesWithoutDuties: 0, tempWithoutDuties: 0 };
for (const [c, e] of Object.entries(duties)) {
  if (c.startsWith('_')) continue;
  out.total++; out.byStatus[e.st] = (out.byStatus[e.st] || 0) + 1;
  if (!codes[c]) out.problems.noCode.push(c);
  else if (e.n && codes[c].n && e.n !== codes[c].n) out.problems.nameMismatch.push(c + ' ' + e.n + ' ≠ ' + codes[c].n);
  const hasSrc = Array.isArray(e.s) && e.s.some((s) => s && s.u);
  if (e.st === 'ok' && !hasSrc) out.problems.okNoSource.push(c);
  if (e.st === 'partial' && !hasSrc) out.problems.partialNoSource.push(c);
  if ((e.st === 'ok' || e.st === 'partial') && !(e.d && e.d.length)) out.problems.emptyDuties.push(c);
}
for (const c of Object.keys(codes)) if (!duties[c]) { out.codesWithoutDuties++; if (codes[c].tmp) out.tempWithoutDuties++; }
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
else {
  console.log('업무 정보', out.total, '건', JSON.stringify(out.byStatus));
  for (const [k, v] of Object.entries(out.problems)) console.log(' ', k, v.length, v.slice(0, 5).join(' | '));
  console.log('업무 정보가 없는 기관', out.codesWithoutDuties, '(그중 임시 번호', out.tempWithoutDuties + ')');
}
