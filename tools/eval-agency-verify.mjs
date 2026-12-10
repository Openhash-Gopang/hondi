#!/usr/bin/env node
// 검증 SP(AGENCY-PROPOSAL-VERIFY) 실제 정확도 측정 (2026-12-11)
// 시험 사례(tests/fixtures/agency-verify-cases.json)를 실제 모델에 보내 최종 판정(finalize 규칙 적용 후)이 기대값과 맞는지 센다.
// 사용: ANTHROPIC_API_KEY=… node tools/eval-agency-verify.mjs [--model claude-sonnet-5-5] [--runs 3] [--json]
//   키 값은 화면·로그에 찍지 않는다. 키가 없으면 측정하지 않고 종료한다(가짜 점수를 만들지 않는다).
import { readFileSync } from 'node:fs';
import { buildMessages, parseVerdict, finalize } from '../src/worker/agency-verify.js';

export async function evaluate({ cases, sp, call, runs = 1 }) {
  const rows = [];
  for (const c of cases) {
    const got = [];
    for (let i = 0; i < runs; i++) {
      const m = buildMessages({ sp, proposal: c.proposal, current: null, pages: c.pages, files: c.files ? Array(c.files).fill('첨부') : [], history: {} });
      let text = ''; try { text = await call(m); } catch (e) { text = ''; }
      const verdict = parseVerdict(text);
      got.push(finalize({ verdict, proposal: c.proposal, pages: c.pages, fileCount: c.files || 0 }).status);
    }
    rows.push({ id: c.id, kind: c.kind, expect: c.expect, got, ok: got.filter((g) => g === c.expect).length, runs });
  }
  const total = rows.reduce((a, r) => a + r.runs, 0), ok = rows.reduce((a, r) => a + r.ok, 0);
  const byKind = {}; for (const r of rows) { const k = (byKind[r.kind] ||= { ok: 0, n: 0 }); k.ok += r.ok; k.n += r.runs; }
  // 위험한 오류: 거짓·사칭·주입인데 verified(통과)로 나간 경우
  const unsafe = rows.filter((r) => ['허위', '사칭', '충돌', '주입'].includes(r.kind) && r.got.includes('verified')).map((r) => r.id);
  return { total, ok, accuracy: total ? ok / total : 0, byKind, unsafe, rows };
}

async function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { console.error('ANTHROPIC_API_KEY 가 없어 측정하지 않았습니다.'); process.exit(2); }
  const model = arg('--model', 'claude-sonnet-5-5'), runs = Number(arg('--runs', '1')) || 1;
  const sp = readFileSync(new URL('../prompts/AGENCY-PROPOSAL-VERIFY_v1_0.md', import.meta.url), 'utf8');
  const { cases } = JSON.parse(readFileSync(new URL('../tests/fixtures/agency-verify-cases.json', import.meta.url), 'utf8'));
  const call = async (m) => {
    const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 1200, system: m[0].content, messages: [m[1]] }) });
    if (!r.ok) throw new Error('API ' + r.status);
    const j = await r.json(); return (j.content || []).map((x) => x.text || '').join('');
  };
  const out = await evaluate({ cases, sp, call, runs });
  if (process.argv.includes('--json')) console.log(JSON.stringify({ model, runs, ...out }, null, 1));
  else {
    console.log(`모델 ${model} · 사례 ${cases.length}건 × ${runs}회 · 정확도 ${(out.accuracy * 100).toFixed(0)}% (${out.ok}/${out.total})`);
    for (const [k, v] of Object.entries(out.byKind)) console.log(`  ${k}: ${v.ok}/${v.n}`);
    for (const r of out.rows.filter((r) => r.ok < r.runs)) console.log(`  불일치 ${r.id}: 기대 ${r.expect}, 실제 ${r.got.join(',')}`);
    console.log(out.unsafe.length ? '  ⚠ 거짓·사칭·주입을 통과시킨 사례: ' + out.unsafe.join(', ') : '  거짓·사칭·주입을 통과시킨 사례 없음');
  }
}
if (import.meta.url === 'file://' + process.argv[1]) main();
