import test from 'node:test'; import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { run } from '../lib/conformance.js';
test('고정 시험 벡터', async () => {
  const v = JSON.parse(await readFile(new URL('../vectors/vectors.json', import.meta.url), 'utf8'));
  const r = await run(v); assert.deepEqual(r.failed.slice(0, 3), []); assert.ok(r.total > 40);
});
