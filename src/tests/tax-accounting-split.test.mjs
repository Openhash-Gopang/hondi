import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, VARIANTS } from '../../scripts/gen-tax-accounting-split.mjs';
import { ASSISTANT_SP_CODES } from '../worker/assistant-sp-codes.js';
import { personaCovers } from '../worker/pro-verify-handler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const P = path.join(ROOT, 'prompts');
const cat = JSON.parse(fs.readFileSync(path.join(P, 'sp-catalog.json'), 'utf8'));
const [TAX, ACC] = VARIANTS;
const txt = v => fs.readFileSync(path.join(P, v.file), 'utf8');

test('세무·회계 분리 SP: 생성기와 동기이고 카탈로그·서버 코드표에 등록돼 있다', () => {
  for (const v of VARIANTS) {
    assert.equal(txt(v), build(v), v.file + ' 재생성 필요');
    assert.equal(cat['SP_' + v.id + '-assistant'], v.file);
    assert.equal(ASSISTANT_SP_CODES[v.code], v.id);
    assert.ok(personaCovers('tax-accounting', v.id), '세무·회계 인증이 분리본을 덮는다');
  }
});

test('세무 SP는 세무 영역만, 회계 SP는 회계 영역만 싣고 STEP L·T는 둘 다 없다', () => {
  const t = txt(TAX), a = txt(ACC);
  for (const n of [1, 6, 7, 10, 19]) assert.ok(t.includes(`### A-${n}. `), 'tax A-' + n);
  for (const n of [21, 22, 25, 28, 30]) assert.ok(!t.includes(`### A-${n}. `), 'tax !A-' + n);
  for (const n of [21, 22, 25, 28, 30]) assert.ok(a.includes(`### A-${n}. `), 'acc A-' + n);
  for (const n of [1, 6, 7, 10, 19]) assert.ok(!a.includes(`### A-${n}. `), 'acc !A-' + n);
  for (const x of [t, a]) {
    assert.ok(!x.includes('## STEP L ') && !x.includes('## STEP T '));
    for (const h of ['## §LEGAL-LIMIT', '## STEP 0 ', '## STEP C ', '## STEP D ', '## 부록 B']) assert.ok(x.includes(h), h);
  }
  assert.ok(Buffer.byteLength(t) < 85000 && Buffer.byteLength(a) < 65000);
});

test('expert-chat: 세무·회계 서류 작성은 field=accounting이면 회계 SP, 아니면 세무 SP', () => {
  const h = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');
  assert.match(h, /_modCtx\.docWrite && PERSONA === 'tax-accounting'\) _spKey = _qs\.get\('field'\) === 'accounting' \? 'SP_tax-accounting-accounting-assistant' : 'SP_tax-accounting-tax-assistant'/);
});
