// sp-modules.js — 대화에 필요 없는 절만 빠지는지, 나머지는 한 글자도 안 바뀌는지, 크기 예산을 지키는지 검증한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { trimGuardrails, trimDocForm, isIpChain, chainKeysOf, measureFull, applySpModules, DOC_FORM_NON_IP_NOTE } from '../gopang/ai/sp-modules.js';
import { stripSpHistory } from '../gopang/ai/sp-strip.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PROMPTS = path.join(ROOT, 'prompts');
const catalog = JSON.parse(fs.readFileSync(path.join(PROMPTS, 'sp-catalog.json'), 'utf8'));
const read = key => stripSpHistory(fs.readFileSync(path.join(PROMPTS, catalog[key]), 'utf8'));
const B = s => Buffer.byteLength(s);

test('가드레일: 저작용(C22·C28·C29)은 항상, C41은 하위 호출이 아닐 때 빠진다', () => {
  const src = ['# 머리', '## C21. 등급', '남는다', '## C22. 개정', '```', '## 가짜 제목', '```', '빠진다', '## C23. 경고문', '남는다2', '## C41. 하위 호출', '조건부', '## C42. 첨부', '남는다3', ''].join('\n');
  const direct = trimGuardrails(src, {});
  assert.ok(!direct.includes('C22') && !direct.includes('가짜 제목') && !direct.includes('C41'));
  assert.ok(direct.includes('## C21.') && direct.includes('## C23.') && direct.includes('## C42.') && direct.includes('남는다3'));
  const orch = trimGuardrails(src, { orchestration: true });
  assert.ok(orch.includes('## C41.') && !orch.includes('## C22.'));
});

test('서류 SP: 변리사 계열이 아니면 §9-2·9-2-2·9-3이 빠지고 안내 한 줄이 남는다', () => {
  const src = ['## 9. 서식', '### 9-1. 쓰는 법', '§9-2 색인을 본다', '### 9-2. 색인', '목록QQ1', '### 9-2-2. 상품류', '표QQ2', '### 9-3. 유사상품', '요지QQ3', '## 10. 다음', '남는다', ''].join('\n');
  const other = trimDocForm(src, {});
  assert.ok(other.includes('### 9-1.') && other.includes('## 10. 다음') && other.includes(DOC_FORM_NON_IP_NOTE));
  assert.ok(!other.includes('QQ1') && !other.includes('QQ2') && !other.includes('QQ3'));
  assert.equal(trimDocForm(src, { ip: true }), src);
});

test('변리사 계열 판정과 직역 체인', () => {
  assert.ok(isIpChain(['patent-attorney-trademark', 'patent-attorney']));
  assert.ok(isIpChain(['patent-attorney']));
  assert.ok(!isIpChain(['lawyer-it', 'lawyer']));
  assert.ok(!isIpChain(['judicial-scrivener']));
  const reg = { a: { key: 'a', parentKey: 'b' }, b: { key: 'b', parentKey: 'a' } };
  assert.deepEqual(chainKeysOf(reg.a, reg), ['a', 'b']);
});

test('되돌리기 스위치: sp_full=1 또는 localStorage sp_full=1이면 아무것도 빼지 않는다', () => {
  assert.equal(measureFull({ location: { search: '?persona=x&sp_full=1' } }), true);
  assert.equal(measureFull({ location: { search: '?persona=x' }, localStorage: { getItem: () => '1' } }), true);
  assert.equal(measureFull({ location: { search: '?persona=x' }, localStorage: { getItem: () => null } }), false);
  assert.equal(measureFull({}), false);
  const t = read('SP_common_guardrails');
  assert.equal(applySpModules('SP_common_guardrails', t, { full: true }), t);
  assert.equal(applySpModules('UNIVERSAL-common', 'x', {}), 'x');
});

test('실제 문서: 빠진 절 외의 줄은 하나도 사라지지 않는다', () => {
  for (const [key, fn, ctx] of [['SP_common_guardrails', trimGuardrails, {}], ['SP_DOC_FORM', trimDocForm, {}]]) {
    const full = read(key);
    const out = fn(full, ctx);
    assert.ok(B(out) < B(full), key + ' 줄어듦');
    const lines = full.split('\n');
    // 남은 줄은 원문의 부분수열이어야 한다(순서·내용 불변, 줄 삽입은 안내 한 줄뿐)
    const outLines = out.split('\n');
    let i = 0, inserted = 0;
    for (const l of outLines) {
      let j = i;
      while (j < lines.length && lines[j] !== l) j++;
      if (j === lines.length) { inserted++; continue; }
      i = j + 1;
    }
    assert.ok(inserted <= 2, `${key}: 원문에 없는 줄 ${inserted}개`);
  }
  const g = trimGuardrails(read('SP_common_guardrails'), {});
  for (const id of ['C1', 'C3', 'C5', 'C6', 'C23', 'C39', 'C42', 'C43', 'C45', 'C49', 'C50']) assert.ok(new RegExp('^## ' + id + '\\.', 'm').test(g), id + ' 유지');
  for (const id of ['C22', 'C28', 'C29', 'C41']) assert.ok(!new RegExp('^## ' + id + '\\.', 'm').test(g), id + ' 제거');
  const d = trimDocForm(read('SP_DOC_FORM'), {});
  assert.ok(/### 9-1\./.test(d) && /### 6-1\./.test(d) && /FORM_LOOKUP/.test(d));
  assert.ok(!/### 9-2-2\./.test(d) && !/### 9-3\./.test(d));
});

test('토큰 예산: 직접 상담·비변리사 서류 직역의 공통층이 312,000바이트를 넘지 않는다', () => {
  // 2026-12-12 기준 약 307,000바이트(이력 제거 342,919 → 가드레일 −12.3KB, 서류 SP −22.8KB).
  const keys = ['UNIVERSAL-INTEGRITY', 'CONTROL-TOWER-PRINCIPLE', 'UNIVERSAL-common', 'PROFESSIONAL-common', 'SP_common_guardrails', 'SP_EXPERT_BASE', 'SP_DOC_FORM'];
  let total = 0;
  for (const k of keys) total += B(applySpModules(k, read(k), { orchestration: false, ip: false }));
  assert.ok(total <= 312000, `공통층 ${total}바이트 — 예산 312000 초과`);
});

test('연결: 직접 상담 경로는 C41을 빼고, 하위 호출·자문 경로는 C41을 유지한다', () => {
  const page = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');
  const sess = fs.readFileSync(path.join(ROOT, 'src/gopang/ai/expert-session.js'), 'utf8');
  assert.ok(page.includes("const _modCtx = { orchestration: false"));
  assert.ok(page.includes("applySpModules(COMMON_GUARDRAILS_KEY, t, _modCtx)"));
  assert.ok(page.includes("applySpModules(COMMON_GUARDRAILS_KEY, t, { orchestration: true"));
  assert.ok(page.includes("applySpModules(DOC_FORM_KEY, t, _modCtx)"));
  assert.ok(sess.includes("{ orchestration: true, full: measureFull() }"));
  assert.ok(sess.includes("applySpModules(DOC_FORM_KEY"));
});
