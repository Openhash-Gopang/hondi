#!/usr/bin/env node
/**
 * 세무사 보조 SP(SP_tax-accountant-assistant v1.3, 96.5K 토큰)를 기능별로 둘로 나눈다(2026-12-12, 주피터 지시: 95K 상한·기능 분할).
 *   SP_tax-accountant-assistant_v1_4.md        서류 작성 — STEP T(절세 최적화 트랙)를 뺀다 (tax-accountant.html)
 *   SP_tax-accountant-saving-assistant_v1_0.md 절세 최적화 — 부록 A(서류 카탈로그)를 뺀다 (tax-optimizer.html, ktax-simulation.html)
 * 원본 v1_3은 그대로 둔다. 갱신: node scripts/gen-tax-accountant-split.mjs   검사: --check
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = path.join(ROOT, 'prompts');
export const SRC = 'SP_tax-accountant-assistant_v1_3.md';
export const VARIANTS = [
  { file: 'SP_tax-accountant-assistant_v1_4.md', drop: /^## STEP T /, title: ['# SP-FIN-09 · 세무사 보조 AI v1.3', '# SP-FIN-09 · 세무사 보조 AI v1.4'],
    note: '## STEP T (이 화면에서는 제공하지 않음)\n절세 최적화 트랙은 이 서류 작성 화면에서 하지 않는다. 그런 요청이 오면 세무사 절세 최적화 화면에서 진행하도록 한 줄로 안내하고, 이 화면에서는 서류 작성·상담을 진행한다.\n' },
  { file: 'SP_tax-accountant-saving-assistant_v1_0.md', drop: /^## 부록 A /, title: ['# SP-FIN-09 · 세무사 보조 AI v1.3', '# SP-FIN-09T · 세무사 보조 AI (절세 최적화) v1.0'],
    note: '## 부록 A — 문서 카탈로그 (이 화면에서는 제공하지 않음)\n개별 서류의 작성 규칙은 이 절세 최적화 화면에서 다루지 않는다. 서류 작성 요청이 오면 세무사 서류 작성 화면에서 작성하도록 한 줄로 안내하고, 이 화면에서는 STEP T(절세 최적화)와 STEP L을 진행한다.\n' },
];
const FENCE = /^\s*(```|~~~)/;

export function build(v, src = fs.readFileSync(path.join(P, SRC), 'utf8')) {
  const lines = src.split('\n');
  let fence = false, a = -1, b = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) fence = !fence;
    if (fence) continue;
    if (a < 0 && v.drop.test(lines[i])) a = i;
    else if (a >= 0 && /^## /.test(lines[i])) { b = i; break; }
  }
  if (a < 0) throw new Error('절을 찾지 못함 ' + v.drop);
  const out = [...lines.slice(0, a), v.note, ...lines.slice(b)].join('\n');
  if (!out.includes(v.title[0])) throw new Error('제목 줄을 찾지 못함');
  return out.replace(v.title[0], v.title[1]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let bad = false;
  for (const v of VARIANTS) {
    const out = build(v), f = path.join(P, v.file);
    if (process.argv.includes('--check')) {
      if (!fs.existsSync(f) || fs.readFileSync(f, 'utf8') !== out) { console.error('어긋남:', v.file); bad = true; } else console.log('OK', v.file, Buffer.byteLength(out));
    } else { fs.writeFileSync(f, out); console.log('wrote', v.file, Buffer.byteLength(out)); }
  }
  if (bad) process.exit(1);
}
