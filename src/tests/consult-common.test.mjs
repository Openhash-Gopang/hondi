import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, OUT_FILE, OUT_KEY, PLAN } from '../../scripts/gen-consult-common.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = path.join(ROOT, 'prompts');
const cur = fs.readFileSync(path.join(P, OUT_FILE), 'utf8');
const dw = fs.readFileSync(path.join(P, 'SP_docwrite_common_v1_0.md'), 'utf8');

test('SP_consult_common: 원문 층과 동기 상태이고 카탈로그에 등록돼 있다', () => {
  assert.equal(cur, build(), 'node scripts/gen-consult-common.mjs 로 다시 생성');
  const cat = JSON.parse(fs.readFileSync(path.join(P, 'sp-catalog.json'), 'utf8'));
  assert.equal(cat[OUT_KEY], OUT_FILE);
  for (const spec of PLAN) assert.ok(spec.key && Array.isArray(spec.dropH2));
});

test('SP_consult_common: 상담에 필요한 절은 남고 범용 비서·오케스트레이션 절은 빠진다', () => {
  for (const h of ['## U15.', '### C39-5.', '## 0-0.', '## 0-1.', '## 1. ', '## 1-2-A.', '## 1-2-B.', '## 5-1.', '## C3.', '## C8.', '## C9.', '## C11.', '## C30.', '## C43.', '## C44.', '## C48.', '## C49.', '## C50.', '## U1.']) assert.ok(cur.includes(h), h);
  for (const h of ['## C34.', '## C40.', '## C41.', '## U0-1.', '## U13.']) assert.ok(!cur.includes(h), h);
  for (const s of ['[NEXT_STEP', '[EXPERT_DONE]', 'reason=limit', 'CONSULT_SPECIALIST']) assert.ok(cur.includes(s), s);
  for (const x of ['정부·공공기관 관련 요청은 반드시 정부24', 'SP_DRAFT_REQUEST']) assert.ok(!cur.includes(x), x);
});

test('SP_consult_common: 크기는 기존 상담용 공통층(약 171KB)보다 작고 서류 작성 공통보다 크다', () => {
  const n = Buffer.byteLength(cur);
  assert.ok(n < 150 * 1024, String(n));
  assert.ok(n > Buffer.byteLength(dw));
});

test('expert-chat: 상담 모드는 SP_CONSULT_COMMON 한 파일을 싣고 sp_full에서는 기존 층으로 돌아간다', () => {
  const h = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');
  assert.match(h, /_modCtx\.consult = !_modCtx\.full && !_modCtx\.docWrite;/);
  assert.match(h, /else if \(_modCtx\.consult\) \{\s*[^]*?_loadSpRawByKey\(CONSULT_COMMON_KEY/);
  assert.match(h, /\} else \{\s*jobs\.push\(_loadSpByKey\(UNIVERSAL_INTEGRITY_KEY/);
});
