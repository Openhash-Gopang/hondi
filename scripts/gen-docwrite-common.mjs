#!/usr/bin/env node
/**
 * 서류 작성 전용 공통 SP(prompts/SP_docwrite_common_v1_0.md) 생성기 (2026-12-12 신설, 주피터 지시).
 *
 * 임베드 서류 작성 모드(법무사·행정사·변호사·변리사·회계사·의사 등 -assistant 리프)는 상담용 공통층 다섯 겹
 * (INTEGRITY·UNIVERSAL-common·PROFESSIONAL-common·공통 가드레일·EXPERT_BASE) 대신 이 한 파일만 싣는다.
 * 원문을 다시 쓰지 않는다 — 각 층에서 서류 작성에 필요한 절을 글자 그대로 뽑아 모은다(아래 PLAN).
 * 원문 층이 바뀌면 `--check`가 실패한다(src/tests/docwrite-common.test.mjs). 갱신: node scripts/gen-docwrite-common.mjs
 *
 * 한 절을 넣고 빼는 것은 PLAN의 drop/keep 한 줄이다. 빠진 절을 참조하는 문장은 모델이 무시한다(PR #1623과 같은 전제).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripSpHistory } from '../src/gopang/ai/sp-strip.js';
import { applySpModules } from '../src/gopang/ai/sp-modules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = path.join(ROOT, 'prompts');
export const OUT_KEY = 'SP_DOCWRITE_COMMON';
export const OUT_FILE = 'SP_docwrite_common_v1_0.md';

// 층별로 뺄 h2 절(번호 정규식). 나머지는 모두 남는다.
export const PLAN = [
  { key: 'UNIVERSAL-INTEGRITY', title: '무결성 원칙', dropH2: [/^U1\./, /^U3\./] },
  { key: 'UNIVERSAL-common', title: '공통 원칙', dropH2: [/^U0-1\./, /^U7\./, /^U11\./, /^U13\./] },
  { key: 'PROFESSIONAL-common', title: '직역 공통', dropH2: [] },
  { key: 'SP_common_guardrails', title: '공통 가드레일', dropH2: [/^C11\./, /^C34\./, /^C40\./, /^C43\./, /^C44\./, /^C48\./] },
  { key: 'SP_EXPERT_BASE', title: '전문가 골격', dropH2: [] },
];

const FENCE = /^\s*(```|~~~)/;

/** 본문을 [머리말, ...h2 절]로 쪼갠다(울타리 안의 ##는 제목이 아니다). */
export function splitH2(text) {
  const lines = text.split('\n');
  const parts = [{ head: null, lines: [] }];
  let fence = false;
  for (const l of lines) {
    if (FENCE.test(l)) fence = !fence;
    if (!fence && /^## /.test(l)) parts.push({ head: l.slice(3), lines: [l] });
    else parts[parts.length - 1].lines.push(l);
  }
  return parts;
}

export function selectLayer(spec, raw) {
  const text = applySpModules(spec.key, stripSpHistory(raw), { docWrite: true, ip: false });
  const kept = splitH2(text).filter(p => p.head === null || !spec.dropH2.some(re => re.test(p.head)));
  return kept.map(p => p.lines.join('\n')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function build(promptDir = P) {
  const cat = JSON.parse(fs.readFileSync(path.join(promptDir, 'sp-catalog.json'), 'utf8'));
  const out = [
    '# SP_DOCWRITE_COMMON v1.0 — 서류 작성 모드 공통 규칙',
    '',
    '> 임베드 서류 작성(-assistant 리프) 전용 공통 SP. 상담용 공통층 다섯 겹에서 서류 작성에 필요한 절만 원문 그대로 모았다.',
    '> 생성: scripts/gen-docwrite-common.mjs (직접 고치지 않는다). 상담 모드와 `sp_full=1`은 원래 공통층을 그대로 쓴다.',
  ];
  for (const spec of PLAN) {
    const raw = fs.readFileSync(path.join(promptDir, cat[spec.key]), 'utf8');
    out.push('', '---', '', `<!-- ${spec.key} -->`, selectLayer(spec, raw));
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = build();
  const target = path.join(P, OUT_FILE);
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (cur !== text) { console.error('SP_docwrite_common이 원문과 어긋남 — node scripts/gen-docwrite-common.mjs 실행'); process.exit(1); }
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
