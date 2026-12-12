import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySpModules } from '../gopang/ai/sp-modules.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = path.join(ROOT, 'prompts');
const cat = JSON.parse(fs.readFileSync(path.join(P, 'sp-catalog.json'), 'utf8'));
const rd = k => fs.readFileSync(path.join(P, cat[k]), 'utf8');

test('상담 모드: 세무·회계 SP에서 부록 A(서류 카탈로그)가 빠지고 STEP L·T·부록 B는 남는다', () => {
  const raw = rd('SP_tax-accounting'), out = applySpModules('SP_tax-accounting', raw, { consult: true });
  assert.ok(Buffer.byteLength(raw) - Buffer.byteLength(out) > 55000);
  assert.ok(!out.includes('### A-1. ') && out.includes('상담 화면에서는 제공하지 않음'));
  for (const h of ['## STEP L ', '## STEP T ', '## 부록 B', '## STEP C ', '## STEP D ']) assert.ok(out.includes(h), h);
  assert.equal(applySpModules('SP_tax-accounting', raw, {}), raw);
  assert.equal(applySpModules('SP_tax-accounting', raw, { consult: true, full: true }), raw);
});

test('상담 모드: 병원 SP에서 STEP W가 빠지고 STEP X·부록 A는 남는다', () => {
  const raw = rd('SP_hospital'), out = applySpModules('SP_hospital', raw, { consult: true });
  assert.ok(Buffer.byteLength(raw) - Buffer.byteLength(out) > 12000);
  assert.ok(!/^## STEP W — /m.test(out) && out.includes('## STEP W (상담 화면에서는 제공하지 않음)'));
  for (const h of ['## STEP X ', '## 부록 A ', '## STEP C ', '## STEP D ']) assert.ok(out.includes(h), h);
  assert.equal(applySpModules('SP_hospital', raw, {}), raw);
});

test('expert-chat: 세무·회계 상담은 서식 SP를 싣지 않는다', () => {
  const h = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');
  assert.match(h, /_needsDocForm\(def\) && !\(_modCtx\.consult && PERSONA === 'tax-accounting'\)/);
});
