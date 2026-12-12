import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySpModules, FIELD_SPLITS, trimPatentAttorneyField } from '../gopang/ai/sp-modules.js';
import { stripSpHistory } from '../gopang/ai/sp-strip.js';
import { build, VARIANTS } from '../../scripts/gen-tax-accountant-split.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = path.join(ROOT, 'prompts');
const cat = JSON.parse(fs.readFileSync(path.join(P, 'sp-catalog.json'), 'utf8'));
const rd = k => fs.readFileSync(path.join(P, cat[k]), 'utf8');
const aNums = t => [...t.matchAll(/^### A-(\d+)\. /gm)].map(m => Number(m[1]));

test('기능 분할: 필드별로 부록 A 구간이 갈리고 두 분할이 모든 서류를 덮는다', () => {
  for (const [key, spec] of Object.entries(FIELD_SPLITS)) {
    const raw = rd(key), all = aNums(raw), names = Object.keys(spec);
    const parts = names.map(f => aNums(applySpModules(key, raw, { docWrite: true, field: f })));
    assert.deepEqual([...new Set(parts.flat())].sort((a, b) => a - b), [...new Set(all)].sort((a, b) => a - b), key);
    assert.deepEqual(parts[0].filter(n => parts[1].includes(n)), [], key + ' 겹침');
    // 기본값은 첫 항목, field 없음·알 수 없는 값도 첫 항목
    assert.deepEqual(aNums(applySpModules(key, raw, { docWrite: true })), parts[0]);
    assert.deepEqual(aNums(applySpModules(key, raw, { docWrite: true, field: 'zzz' })), parts[0]);
    // 서류 작성 모드가 아니거나 sp_full이면 원문
    assert.equal(applySpModules(key, raw, {}), raw);
    assert.equal(applySpModules(key, raw, { docWrite: true, full: true }), raw);
    assert.match(applySpModules(key, raw, { docWrite: true, field: names[1] }), /기능 분할본/);
  }
});

test('기능 분할: 변리사는 기본이 부록 A, field=invention이면 STEP T', () => {
  const raw = rd('SP_patent-attorney-assistant');
  const base = trimPatentAttorneyField(raw), inv = trimPatentAttorneyField(raw, 'invention');
  assert.ok(base.includes('## 부록 A ') && !base.includes('## STEP T '));
  assert.ok(inv.includes('## STEP T ') && !inv.includes('## 부록 A '));
  assert.equal(applySpModules('SP_patent-attorney-assistant', raw, { docWrite: true, field: 'invention' }), inv);
});

test('기능 분할: 세무·회계 상담은 field=saving이면 STEP T, 아니면 STEP L', () => {
  const raw = rd('SP_tax-accounting');
  const l = applySpModules('SP_tax-accounting', raw, { consult: true }), t = applySpModules('SP_tax-accounting', raw, { consult: true, field: 'saving' });
  assert.ok(l.includes('## STEP L —') && !l.includes('## STEP T —'));
  assert.ok(t.includes('## STEP T —') && !t.includes('## STEP L —'));
  const h = applySpModules('SP_hospital', rd('SP_hospital'), { consult: true });
  assert.ok(!h.includes('### A-1. ') && h.includes('## STEP X '));
});

test('세무사 보조 SP 분할본은 생성기와 동기이고 카탈로그·서버 코드표에 등록돼 있다', () => {
  for (const v of VARIANTS) assert.equal(fs.readFileSync(path.join(P, v.file), 'utf8'), build(v), v.file);
  assert.equal(cat['SP_tax-accountant-assistant'], VARIANTS[0].file);
  assert.equal(cat['SP_tax-accountant-saving-assistant'], VARIANTS[1].file);
  const codes = fs.readFileSync(path.join(ROOT, 'src/worker/assistant-sp-codes.js'), 'utf8');
  assert.ok(codes.includes('"SP-FIN-09T": "tax-accountant-saving"'));
  assert.ok(!fs.readFileSync(path.join(P, VARIANTS[0].file), 'utf8').includes('## STEP T —'));
  assert.ok(!fs.readFileSync(path.join(P, VARIANTS[1].file), 'utf8').includes('### A-1. '));
  for (const f of ['tax-optimizer', 'ktax-simulation']) assert.ok(fs.readFileSync(path.join(ROOT, 'pages', f + '.html'), 'utf8').includes('sp: "SP_tax-accountant-saving-assistant"'), f);
});

test('SP 이력 제거: 배너형 버전 이력·머리줄 버전 꼬리표·긴 배너를 줄인다', () => {
  const raw = '본문\n\n' + '='.repeat(62) + '\n버전 이력\n' + '='.repeat(62) + '\nv1 — 수정\n';
  assert.equal(stripSpHistory(raw).trim(), '본문');
  assert.equal(stripSpHistory('§X 제목 (v2.1 신설)\n'), '§X 제목\n');
  assert.equal(stripSpHistory('[§Y: 제목 — v1.8 신설, v2.14 확장]\n본문\n'), '[§Y: 제목]\n본문\n');
  assert.equal(stripSpHistory('A\n' + '='.repeat(60) + '\nB\n'), 'A\n==========\nB\n');
  const once = stripSpHistory(raw); assert.equal(stripSpHistory(once), once);
});

test('expert-chat: field를 조립 컨텍스트로 넘긴다', () => {
  const h = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');
  assert.match(h, /_modCtx\.field = _qs\.get\('field'\) \|\| ''/);
});
