// 서류 작성(embed)용 세부분야 -assistant SP는 생성기가 부모 보조 SP 전체를 펼친 자기완결 문서다 → 조상 체인을 또 싣지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXPERT_REGISTRY } from '../gopang/ai/expert-registry.js';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'prompts/sp-catalog.json'), 'utf8'));
const page = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');

test('부모가 있고 -assistant 변형이 있는 직역은 전부 생성기가 펼친 자식이다(조상 생략의 전제)', () => {
  const bad = [];
  let n = 0;
  for (const [key, def] of Object.entries(EXPERT_REGISTRY)) {
    const ak = 'SP_' + key + '-assistant';
    if (!def.parentKey || !cat[ak]) continue;
    n++;
    const raw = fs.readFileSync(path.join(ROOT, 'prompts', cat[ak]), 'utf8');
    if (!/gen-assistant-child-sp\.py/.test(raw) || !/그대로 따르고/.test(raw)) bad.push(key);
  }
  assert.ok(n >= 80, '대상 수 ' + n);
  assert.deepEqual(bad, []);
});
test('페이지: embed + 서류 작성 직역 + 부모 있음 + sp_full 아님일 때만 조상 체인을 건너뛴다', () => {
  assert.match(page, /const _flatAssistantLeaf = !_modCtx\.full && _embedOn\(\) && _PRO_WRITE_PERSONAS\.has\(PERSONA\) && !!def\.parentKey;/);
  assert.match(page, /if \(def\.parentKey && !_flatAssistantLeaf\) \{/);
});
