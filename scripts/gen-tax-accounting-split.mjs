#!/usr/bin/env node
/**
 * 세무·회계 보조 SP(SP_tax-accounting-assistant)를 서류 작성용 두 SP로 나눈다(2026-12-12, 주피터 지시: 세무 SP와 회계 SP로 분리).
 *   SP_tax-accounting-tax-assistant_v1_0.md        세무 영역(A-1~A-19)
 *   SP_tax-accounting-accounting-assistant_v1_0.md 회계 영역(A-21~A-30)
 * 원본은 그대로 두고(세무·회계 화면이 쓴다), 서류 작성에 필요 없는 STEP L·T, 범위 확인 영역, 반대쪽 영역 서류를 뺀 사본을 만든다.
 * 직역 id가 tax-accounting-tax / tax-accounting-accounting 이라 서버 게이트(personaCovers의 '-' 접두 규칙)가 tax-accounting 인증으로 통과시킨다.
 * 갱신: node scripts/gen-tax-accounting-split.mjs   검사: --check
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trimTaxAccountingDocWrite } from '../src/gopang/ai/sp-modules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = path.join(ROOT, 'prompts');
export const SRC = 'SP_tax-accounting-assistant_v1_0.md';
export const VARIANTS = [
  { id: 'tax-accounting-tax', file: 'SP_tax-accounting-tax-assistant_v1_0.md', code: 'SP-FIN-11T', name: '세무',
    dropA: n => n >= 21, scope: '세무 영역(부록 A-1~A-19)', other: '회계 영역(공인회계사 업무, 감사·재무제표·평가 등) 서류', otherField: '회계' },
  { id: 'tax-accounting-accounting', file: 'SP_tax-accounting-accounting-assistant_v1_0.md', code: 'SP-FIN-11A', name: '회계',
    dropA: n => n <= 20, scope: '회계 영역(부록 A-21~A-30)', other: '세무 영역(세무사 업무, 신고·원천징수·양도·상속증여 등) 서류', otherField: '세무' },
];
const FENCE = /^\s*(```|~~~)/;

export function build(v, src = fs.readFileSync(path.join(P, SRC), 'utf8')) {
  let text = trimTaxAccountingDocWrite(src);
  const lines = text.split('\n');
  const drop = new Set();
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) fence = !fence;
    if (fence) continue;
    const m = /^### A-(\d+)\. /.exec(lines[i]);
    const div = /^### ── 회계 영역/.test(lines[i]);
    if (!m && !div) continue;
    if (m && !v.dropA(Number(m[1]))) continue;
    if (div) { /* 구분선 제목은 양쪽 모두 뺀다 */ }
    let j = i + 1;
    while (j < lines.length && !/^#{1,3} /.test(lines[j]) && !/^---\s*$/.test(lines[j])) j++;
    for (let k = i; k < j; k++) drop.add(k);
  }
  text = lines.filter((_, k) => !drop.has(k)).join('\n');
  text = text.replace(/^# SP-FIN-11 · 세무·회계 보조 AI v1\.0/m, `# ${v.code} · 세무·회계 보조 AI v1.0 (${v.name} 서류 작성)`);
  if (!text.includes(v.code)) throw new Error('제목 줄을 찾지 못함');
  const note = `\n> **${v.name} 서류 작성용 분리본(2026-12-12)**: 이 SP는 ${v.scope}만 다룬다. ${v.other} 요청이 오면 작성하지 않고 "${v.otherField} 서류는 ${v.otherField} 서류 작성 화면에서 작성하세요"로 한 줄 안내한다. 나머지 규칙은 세무·회계 보조 AI와 같다.\n`;
  text = text.replace(/(^# [^\n]*\n)/, `$1${note}`);
  text = text.replace(/\*\*세무 영역 1~20\(239종\)\*\*과 \*\*회계 영역 21~38\(143종\)\*\*, 모두 38개 영역 382종\./, `${v.scope}.`);
  return text;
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
