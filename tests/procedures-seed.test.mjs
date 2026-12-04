import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitizeDraft } from '../src/worker/task-procedure.js';
test('초기 계획서 초안은 모두 서버의 검증(공식 주소·출처·개인정보 금지)을 통과한다', () => {
  const list = JSON.parse(readFileSync(new URL('../seed/procedures_seed_20261205.json', import.meta.url), 'utf8'));
  assert.ok(list.length >= 1);
  for (const p of list) {
    const r = sanitizeDraft(p, '2026-12-05');
    assert.equal(r.ok, true, p.title + ' ' + (r.message || ''));
    assert.ok(r.record.steps.filter((s) => s.submit).every((s) => s.confirm_before), '제출 단계는 실행 전 확인');
  }
});
