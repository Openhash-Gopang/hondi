import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit, evaluate, BASELINE_FILE, FAIL_TOKENS } from '../../scripts/audit-sp-size.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const baseline = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
const rows = audit();

test('SP 크기: 신규 95K 초과가 없고 기존 초과분이 늘지 않는다', () => {
  assert.ok(rows.length > 400);
  const { fail, grew } = evaluate(rows, baseline);
  assert.deepEqual(fail.map(r => `${r.name} ${r.tokens}`), [], '95K 초과 — 기능별로 분할하거나 줄일 것(SP-AUTHOR §SIZE-GUARD)');
  assert.deepEqual(grew.map(r => `${r.name} ${r.tokens}>${r.allow}`), []);
});

test('SP 크기: 기준선에는 지금도 초과인 항목만 남는다(줄이면 기준선에서 지운다)', () => {
  const byName = new Map(rows.map(r => [r.name, r]));
  for (const [name, allow] of Object.entries(baseline)) {
    const r = byName.get(name);
    assert.ok(r, name + ' 감사 대상 아님');
    assert.ok(r.tokens >= FAIL_TOKENS, `${name}은 ${r.tokens}로 줄었다 — sp-size-baseline.json에서 지울 것`);
  }
});

test('SP 크기: SP Author SP에 크기 상한 절이 있고 워커가 최신 SP-AUTHOR를 읽는다', () => {
  for (const f of ['SP-AUTHOR_v1_16.md', 'SP-AUTHOR-EXPERT_v1_2.md']) {
    const t = fs.readFileSync(path.join(ROOT, 'prompts', f), 'utf8');
    assert.ok(t.includes('## §SIZE-GUARD') && t.includes('95K') && t.includes('기능별 분할'), f);
  }
  assert.ok(fs.readFileSync(path.join(ROOT, 'worker.js'), 'utf8').includes('prompts/SP-AUTHOR_v1_16.md'));
});
