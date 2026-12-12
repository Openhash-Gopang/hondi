import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, OUT_FILE, OUT_KEY, PLAN } from '../../scripts/gen-docwrite-common.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = path.join(ROOT, 'prompts');
const cur = fs.readFileSync(path.join(P, OUT_FILE), 'utf8');

test('SP_docwrite_common: 원문 층과 동기 상태이고 카탈로그에 등록돼 있다', () => {
  assert.equal(cur, build(), 'node scripts/gen-docwrite-common.mjs 로 다시 생성');
  const cat = JSON.parse(fs.readFileSync(path.join(P, 'sp-catalog.json'), 'utf8'));
  assert.equal(cat[OUT_KEY], OUT_FILE);
});

test('SP_docwrite_common: 코드가 읽는 규약과 서류 작성 핵심 절이 들어 있다', () => {
  for (const h of ['## U15.', '### C39-5.', '### 45-5.', '### 50-3.', '## 0-0.', '## 0-1.', '## 2. ', '## C3.', '## C8.', '## C9.', '## C13.', '## C30.', '## C49.']) assert.ok(cur.includes(h), h);
  for (const s of ['[NEXT_STEP', '[EXPERT_DONE]', 'reason=limit']) assert.ok(cur.includes(s), s);
});

test('SP_docwrite_common: PLAN이 뺀 절은 없고 크기는 상담용 공통층보다 훨씬 작다', () => {
  for (const spec of PLAN) assert.ok(spec.key && Array.isArray(spec.dropH2));
  for (const h of ['## C34.', '## C43.', '## C44.', '## U13.', '## C11.']) assert.ok(!cur.includes(h), h);
  assert.ok(Buffer.byteLength(cur) < 120 * 1024);
  // U0 제1공리의 범용 비서 항목(정부24·생태계 대안·전문가 AI 호출·형제 SP 호출·인허가 보류)은 빠지고 1~4·6·7은 남는다
  for (const x of ['정부·공공기관 관련 요청은 반드시 정부24', 'SP_DRAFT_REQUEST', '[EXPERT:', 'GDC(나비 디지털 화폐)']) assert.ok(!cur.includes(x), x);
  for (const x of ['이미 가진 도구를 실제로 쓴다', '되묻기 전에 먼저 시도한다', '"죄송합니다"류 표현은 시도 이후에만', '사용자 지칭은 반드시 실제 식별자만']) assert.ok(cur.includes(x), x);
  // 층마다 머리말은 제목 한 줄만 남는다
  assert.ok(!cur.includes('적용 범위'));
});

test('expert-chat: 서류 작성 모드는 SP_DOCWRITE_COMMON 한 파일만 싣고 상담 모드는 기존 층을 쓴다', () => {
  const h = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');
  assert.match(h, /_modCtx\.docWrite = !_modCtx\.full && _embedOn\(\) && _PRO_WRITE_PERSONAS\.has\(PERSONA\);/);
  assert.match(h, /if \(_modCtx\.docWrite\) \{\s*jobs\.push\(_loadSpRawByKey\(DOCWRITE_COMMON_KEY/);
  assert.match(h, /if \(!_modCtx\.docWrite && !_modCtx\.consult\) \{[^]*?EXPERT_BASE_KEY/);
});
