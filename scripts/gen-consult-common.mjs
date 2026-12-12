#!/usr/bin/env node
/**
 * 상담 모드 공통 SP(prompts/SP_consult_common_v1_0.md) 생성기 (2026-12-12 신설, 주피터 지시).
 *
 * 상담(비임베드) 모드는 INTEGRITY·UNIVERSAL-common·PROFESSIONAL-common·공통 가드레일·EXPERT_BASE 다섯 겹을 따로 받아 싣는다.
 * 이 파일은 그 다섯 겹에서 상담에 필요한 절을 글자 그대로 모은 한 파일이다(서류 작성 모드의 SP_DOCWRITE_COMMON과 같은 방식).
 * 서류 작성 모드보다 더 남기는 절: 헤징 균형(C11)·능동적 정보 수집(C43)·사용자 현황 파악(C44)·제도화된 확인(C48)·이원 확신도(U1),
 * EXPERT_BASE의 §1·§1-2-A·§1-2-B·§5-1(세부 전공 확인·동적 자문 호출).
 * 원문 층이 바뀌면 `--check`가 실패한다(src/tests/consult-common.test.mjs). 갱신: node scripts/gen-consult-common.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectLayer } from './gen-docwrite-common.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = path.join(ROOT, 'prompts');
export const OUT_KEY = 'SP_CONSULT_COMMON';
export const OUT_FILE = 'SP_consult_common_v1_0.md';
export const CTX = { docWrite: false, ip: false, orchestration: false };

export const PLAN = [
  {
    key: 'UNIVERSAL-INTEGRITY', dropH2: [/^U3\./],
    // U0의 범용 비서(AC) 전용 항목(정부24 안내·생태계 대안·전문가 AI 호출·형제 SP 호출)은 전문가 SP의 상담에도 해당하지 않아 뺀다.
    dropSpans: [[/^5\. \*\*정부·공공기관/, /^6\. \*\*"죄송합니다"/], [/^8\. \*\*직접 해법이 없을 때는/, /^이 원칙은 U2\(불확실 식별자 생성 차단\)와 긴장/]],
  },
  { key: 'UNIVERSAL-common', dropH2: [/^U0-1\./, /^U7\./, /^U11\./, /^U13\./] },
  { key: 'PROFESSIONAL-common', dropH2: [] },
  { key: 'SP_common_guardrails', dropH2: [/^C34\./, /^C40\./] },
  { key: 'SP_EXPERT_BASE', dropH2: [] },
];

export function build(promptDir = P) {
  const cat = JSON.parse(fs.readFileSync(path.join(promptDir, 'sp-catalog.json'), 'utf8'));
  const out = [
    '# SP_CONSULT_COMMON v1.0 — 상담 모드 공통 규칙',
    '',
    '> 상담(비임베드) 전용 공통 SP. 공통층 다섯 겹에서 상담에 필요한 절만 원문 그대로 모았다.',
    '> 생성: scripts/gen-consult-common.mjs (직접 고치지 않는다). `sp_full=1`은 원래 공통층을 그대로 쓴다.',
  ];
  for (const spec of PLAN) {
    const raw = fs.readFileSync(path.join(promptDir, cat[spec.key]), 'utf8');
    out.push('', '---', '', `<!-- ${spec.key} -->`, selectLayer(spec, raw, CTX));
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = build();
  const target = path.join(P, OUT_FILE);
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (cur !== text) { console.error('SP_consult_common이 원문과 어긋남 — node scripts/gen-consult-common.mjs 실행'); process.exit(1); }
    console.log('OK', Buffer.byteLength(text));
  } else {
    fs.writeFileSync(target, text);
    const catPath = path.join(P, 'sp-catalog.json');
    const catRaw = fs.readFileSync(catPath, 'utf8');
    if (!catRaw.includes(`"${OUT_KEY}"`)) {
      const cat = JSON.parse(catRaw);
      cat[OUT_KEY] = OUT_FILE;
      fs.writeFileSync(catPath, JSON.stringify(cat, null, 2) + '\n');
    }
    console.log('wrote', OUT_FILE, Buffer.byteLength(text));
  }
}
