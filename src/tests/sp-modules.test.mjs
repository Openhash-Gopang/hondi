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
  const src = ['# 머리', '## C30. 경고문A', '남는다', '## C22. 개정', '```', '## 가짜 제목', '```', '빠진다', '## C30. 경고문', '남는다2', '## C41. 하위 호출', '조건부', '## C42. 첨부', '남는다3', ''].join('\n');
  const direct = trimGuardrails(src, {});
  assert.ok(!direct.includes('C22') && !direct.includes('가짜 제목') && !direct.includes('C41'));
  assert.ok(direct.includes('## C30. 경고문A') && direct.includes('## C30.') && direct.includes('## C42.') && direct.includes('남는다3'));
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
  for (const id of ['C1', 'C3', 'C39', 'C42', 'C43', 'C45', 'C49', 'C50']) assert.ok(new RegExp('^## ' + id + '\\.', 'm').test(g), id + ' 유지');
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

import { trimUniversalCommon, trimExpertBase } from '../gopang/ai/sp-modules.js';

test('UNIVERSAL-common: U0-3·U9·U10·U12·U15-2만 빠지고 처리되는 태그 절은 남는다', () => {
  const t = trimUniversalCommon(read('UNIVERSAL-common'));
  for (const gone of ['## U0-3.', '## U9.', '## U10.', '## U12.', '### U15-2.']) assert.ok(!t.includes(gone), gone);
  for (const kept of ['## U0.', '## U0-1.', '## U7.', '### U7-3.', '## U8.', '## U11.', '## U13.', '## U14.', '## U15.', '### U15-3.', '### U15-5.', 'PDV_REQUEST', 'PDV_HISTORY_REQUEST']) assert.ok(t.includes(kept), kept);
  const full = read('UNIVERSAL-common');
  assert.ok(B(full) - B(t) > 15000 && B(full) - B(t) < 26000, String(B(full) - B(t)));
  assert.equal(trimUniversalCommon(t), t);
});

test('EXPERT_BASE: §0·§3·§5·§6·§7이 빠지고 §0-0·§0-1·§1·§2·§3-B·§5-1은 남는다', () => {
  const full = read('SP_EXPERT_BASE');
  const t = trimExpertBase(full);
  for (const gone of ['## 0. ', '## 3. ', '## 5. ', '## 6. ', '## 7. ']) assert.ok(!t.includes('\n' + gone), gone);
  for (const kept of ['## 0-0.', '## 0-1.', '## 1. ', '## 2. ', '## 3-B.', '## 1-2-A.', '## 1-2-B.', '## 5-1.', 'CONSULT_SPECIALIST']) assert.ok(t.includes(kept), kept);
  assert.ok(B(full) - B(t) > 10000 && B(full) - B(t) < 14000, String(B(full) - B(t)));
});

test('applySpModules: 새 키 연결, full이면 원문 그대로', () => {
  const u = read('UNIVERSAL-common');
  assert.notEqual(applySpModules('UNIVERSAL-common', u, {}), u);
  assert.equal(applySpModules('UNIVERSAL-common', u, { full: true }), u);
  assert.notEqual(applySpModules('SP_EXPERT_BASE', read('SP_EXPERT_BASE'), {}), read('SP_EXPERT_BASE'));
});

test('가드레일: 추론·문체 조항은 빠지고 태그·안전·연결 조항은 남으며, keepReasoning이면 복원', () => {
  const g = read('SP_common_guardrails');
  const t = trimGuardrails(g, {});
  for (const id of ['C17', 'C19', 'C21', 'C35', 'C47', 'C16-S']) assert.ok(!t.includes('## ' + id + '.'), id);
  for (const id of ['C4', 'C8', 'C12', 'C20', 'C9', 'C30', 'C34', 'C39', 'C42', 'C43', 'C45', 'C49', 'C50']) assert.ok(t.includes('## ' + id + '.'), id);
  assert.ok(t.includes('[NEXT_STEP:') && !t.includes('### 50-4.'));
  const k = trimGuardrails(g, { keepReasoning: true });
  assert.ok(k.includes('## C17.') && k.includes('## C47.') && !k.includes('### 50-4.') === false);
  assert.ok(B(g) - B(t) > 40000, String(B(g) - B(t)));
});

import { trimIntegrity } from '../gopang/ai/sp-modules.js';

test('유지보수 서술 제거: INTEGRITY U5·U6·부록·2026-09-12 사고 경위, UC의 U11-1·U11-5·U0-1 구현 상태표, C43-1·C44-0·C44-3', () => {
  const I = read('UNIVERSAL-INTEGRITY'), I2 = trimIntegrity(I);
  for (const gone of ['## U5.', '## U6.', '## 부록.', '2026-09-12 실사고']) assert.ok(!I2.includes(gone), gone);
  for (const kept of ['## U0.', '## U1.', '## U2.', '## U7.', '## U8.', '**금지되는 패턴**', '11. **"내 업무가 아니다"']) assert.ok(I2.includes(kept), kept);
  assert.ok(B(I) - B(I2) > 3500, String(B(I) - B(I2)));
  const U = read('UNIVERSAL-common'), U2 = trimUniversalCommon(U);
  for (const gone of ['### U11-1.', '### U11-5.', '이 코드베이스의 현재 실제 구현 상태']) assert.ok(!U2.includes(gone), gone);
  for (const kept of ['### U11-2.', '### U11-3.', '### U11-4.', '## U0-1.', '## U0-2.', '판별 기준', 'U0-2(아래)의']) assert.ok(U2.includes(kept), kept);
  const G = trimGuardrails(read('SP_common_guardrails'), {});
  for (const gone of ['### 44-0.', '### 44-3.', '### 43-1. ']) assert.ok(!G.includes(gone), gone);
  for (const kept of ['### 44-1.', '### 44-2.', '### 43-1+.', '### 43-2.']) assert.ok(G.includes(kept), kept);
  assert.equal(applySpModules('UNIVERSAL-INTEGRITY', I, { full: true }), I);
});

test('trimExpertBase: docWrite 모드는 상담용 절을 더 빼고 §0-0·§0-1·§2·§3-B는 남긴다', async () => {
  const { readFileSync } = await import('node:fs');
  const { trimExpertBase } = await import('../gopang/ai/sp-modules.js');
  const raw = readFileSync(new URL('../../prompts/SP_EXPERT_BASE_v1_4.md', import.meta.url), 'utf8');
  const base = trimExpertBase(raw, {});
  const dw = trimExpertBase(raw, { docWrite: true });
  assert.ok(Buffer.byteLength(dw) < Buffer.byteLength(base) - 8000);
  for (const h of ['## 0-0. ', '## 0-1. ', '## 2. ', '## 3-B. ']) assert.ok(dw.includes(h), h);
  for (const h of ['## 1. ', '## 1-2-A. ', '## 1-2-B. ', '## 5-1. ', '## 변경 이력']) assert.ok(!dw.includes(h), h);
  assert.ok(base.includes('## 1-2-A. ') && base.includes('## 5-1. ') && !base.includes('## 변경 이력'));
});

test('trimGuardrails: 직역 의무 조항(C5·C6·C23·C46, 33-2·34-2·34-3)은 빠지고 요지만 남으며 keepDuties로 복원된다', () => {
  const f = fs.readdirSync(path.join(ROOT, 'prompts')).filter(x => /^SP_common_guardrails_v/.test(x)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  const raw = fs.readFileSync(path.join(ROOT, 'prompts', f), 'utf8');
  const t = trimGuardrails(raw, {});
  const k = trimGuardrails(raw, { keepDuties: true });
  for (const h of ['## C5. ', '## C6. ', '## C23. ', '## C46. ', '### 33-2. ', '### 34-2. ', '### 34-3. ']) { assert.ok(!t.includes(h), h); assert.ok(k.includes(h), h); }
  assert.ok(t.includes('## C5·C6·C23·C46 (요지)'));
  for (const h of ['## C3. ', '## C8. ', '## C9. ', '## C39. ', '### C39-5. ', '### 45-5. ', '### 50-3. ']) assert.ok(t.includes(h), h);
  assert.ok(Buffer.byteLength(k) - Buffer.byteLength(t) > 15000);
});

test('trimTaxAccountingDocWrite: STEP L·T와 A-18·A-29 등은 빠지고 서류 작성 핵심은 남는다', async () => {
  const { trimTaxAccountingDocWrite } = await import('../gopang/ai/sp-modules.js');
  const raw = read('SP_tax-accounting-assistant');
  const t = trimTaxAccountingDocWrite(raw);
  for (const h of ['## STEP L ', '## STEP T ', '### A-18. ', '### A-29. ', '### A-31. ', '### A-38. ', '### A-8. ', '### A-23. ']) assert.ok(!t.includes(h), h);
  for (const h of ['## STEP C ', '## STEP D ', '## STEP 0 ', '### A-1. ', '### A-21. ', '## 부록 B', '## §LEGAL-LIMIT', '## STEP L·T (서류 작성 화면에서는 제공하지 않음)']) assert.ok(t.includes(h), h);
  assert.ok(B(raw) - B(t) > 40000);
  assert.equal(applySpModules('SP_tax-accounting-assistant', raw, {}), raw);
  assert.equal(applySpModules('SP_tax-accounting-assistant', raw, { full: true, docWrite: true }), raw);
});
