// sp-strip.js — SP 원문에서 이력만 걸러내는지, 그리고 공통층 크기가 예산 안에 있는지 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripSpHistory, findSpHistory } from '../gopang/ai/sp-strip.js';

const PROMPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../prompts');

test('변경 이력 절은 다음 같은 수준 제목 앞까지만 빠진다', () => {
  const src = ['# 제목', '', '## 규칙', '지켜라.', '', '## 변경 이력', '- v1.1 수정', '### 세부', '- 더', '', '## 부록', '남는다.', ''].join('\n');
  const out = stripSpHistory(src);
  assert.ok(!out.includes('변경 이력') && !out.includes('v1.1') && !out.includes('세부'));
  assert.ok(out.includes('지켜라.') && out.includes('## 부록') && out.includes('남는다.'));
});

test('문서 끝의 변경 이력은 앞의 구분선까지 정리된다', () => {
  const out = stripSpHistory(['# T', '본문', '', '---', '', '## 변경 이력', '- a', ''].join('\n'));
  assert.equal(out, '# T\n본문\n');
});

test('버전·날짜로 시작하는 인용문 단락만 빠지고 규칙 인용문은 남는다', () => {
  const src = [
    '# T', '',
    '> **v1.4 (2026-12-11, 지시)**: 신설했다.', '> 두 번째 줄.', '',
    '> **2026-10-15 보완 (지시)**: 추가.', '',
    '> **적용 대상**: 모든 페르소나.', '',
    '본문.', '',
  ].join('\n');
  const out = stripSpHistory(src);
  assert.ok(!out.includes('v1.4') && !out.includes('두 번째 줄') && !out.includes('보완'));
  assert.ok(out.includes('> **적용 대상**: 모든 페르소나.') && out.includes('본문.'));
});

test('코드 울타리 안은 건드리지 않는다', () => {
  const src = ['# T', '```', '## 변경 이력', '> **v1.0 (2026-01-01)**: 예시', '```', '끝', ''].join('\n');
  assert.equal(stripSpHistory(src), src);
});

test('제목 끝의 순수 버전 꼬리표만 빠진다', () => {
  const out = stripSpHistory(['## C1. 정체성 (신규 v3.20)', '## C3. 출처 (신규 v3.20, 이후 모든 조항이 참조)', '## C5. 고위험 (2026-07-20 재구성)', ''].join('\n'));
  assert.ok(out.includes('## C1. 정체성\n'));
  assert.ok(out.includes('(신규 v3.20, 이후 모든 조항이 참조)'));
  assert.ok(out.includes('(2026-07-20 재구성)'));
});

test('이력이 없으면 입력을 그대로 돌려주고, 두 번 적용해도 같다', () => {
  const plain = '# T\n\n본문\n';
  assert.equal(stripSpHistory(plain), plain);
  const src = '# T\n\n> **v1.0 (2026-01-01)**: x\n\n## 변경 이력\n- a\n';
  const once = stripSpHistory(src);
  assert.equal(stripSpHistory(once), once);
  assert.equal(stripSpHistory(''), '');
  assert.equal(stripSpHistory(null), null);
});

const catalog = JSON.parse(fs.readFileSync(path.join(PROMPTS, 'sp-catalog.json'), 'utf8'));
const COMMON_KEYS = ['UNIVERSAL-INTEGRITY', 'CONTROL-TOWER-PRINCIPLE', 'UNIVERSAL-common', 'PROFESSIONAL-common', 'SP_common_guardrails', 'SP_EXPERT_BASE', 'SP_DOC_FORM'];

test('공통층 7개 문서: 제거 대상 외의 줄은 하나도 사라지지 않고, 이력 표지가 남지 않는다', () => {
  for (const key of COMMON_KEYS) {
    const file = catalog[key];
    assert.ok(file, `${key} 카탈로그 항목`);
    const text = fs.readFileSync(path.join(PROMPTS, file), 'utf8');
    const out = stripSpHistory(text);
    const h = findSpHistory(text);
    const dropped = new Set();
    for (const [a, b] of [...h.changelog, ...h.notes]) for (let k = a; k < b; k++) dropped.add(k);
    const kept = new Set(out.split('\n'));
    for (let k = 0; k < h.lines.length; k++) {
      if (dropped.has(k) || h.headingTails.includes(k) || h.lines[k].trim() === '') continue;
      assert.ok(kept.has(h.lines[k]), `${file} ${k + 1}번째 줄이 사라짐: ${h.lines[k].slice(0, 40)}`);
    }
    const after = findSpHistory(out);
    assert.equal(after.changelog.length + after.notes.length + after.headingTails.length, 0, `${file}에 이력이 남음`);
    assert.ok(Buffer.byteLength(out) <= Buffer.byteLength(text));
  }
});

test('토큰 예산: 모든 전문가 대화 앞에 붙는 공통층(이력 제거 후)이 345,000바이트를 넘지 않는다', () => {
  // 2026-12-12 기준 342,918바이트(334.9KiB). 새 조항을 넣어 이 값을 넘기면 먼저 다른 곳을 줄이거나(지식 DB로 이전),
  // 늘려야 하는 이유를 PR에 적고 이 숫자를 올린다. 숫자를 조용히 올리지 않는다.
  let total = 0;
  for (const key of COMMON_KEYS) {
    total += Buffer.byteLength(stripSpHistory(fs.readFileSync(path.join(PROMPTS, catalog[key]), 'utf8')));
  }
  assert.ok(total <= 345000, `공통층 ${total}바이트 — 예산 345000 초과`);
});
