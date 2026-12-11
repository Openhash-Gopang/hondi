import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findPii, keyHashOf, MAX_BODY } from '../worker/doc-form-handler.js';

const seed = JSON.parse(readFileSync(new URL('../../data/doc-form-seed/kipo-forms-20261211.json', import.meta.url), 'utf8'));

test('서식 DB 시드: 모든 항목이 서버 저장 규칙을 통과한다', async () => {
  assert.ok(seed.length >= 200);
  const keys = new Set();
  for (const f of seed) {
    assert.equal(f.agency, '지식재산처');
    assert.ok(f.name && f.name.length <= 100, f.name);
    assert.ok((f.formNo || '').length <= 60);
    assert.ok(['A', 'B'].includes(f.formClass) && f.source === 'user_attached');
    assert.ok(f.body.trim() && f.body.length <= MAX_BODY, f.name);
    assert.deepEqual(findPii(f.body), [], f.name);
    const k = await keyHashOf(f.agency, f.name, f.formNo);
    assert.ok(!keys.has(k), '중복 키: ' + f.name);
    keys.add(k);
  }
});

test('서식 DB 시드: 자주 쓰는 서식이 앞에 오고 주요 서식명이 들어 있다', () => {
  const names = seed.map(f => f.name);
  for (const n of ['상표등록출원서', '특허출원서', '디자인등록출원서']) assert.ok(names.includes(n), n);
  const firstLater = seed.findIndex(f => f.prio === 1);
  assert.ok(firstLater > 30 && seed.slice(0, firstLater).every(f => f.prio === 0));
});

test('일괄 등록 페이지는 기존 저장 코드와 같은 지갑 서명 경로를 쓴다', () => {
  const html = readFileSync(new URL('../../pages/doc-form-import.html', import.meta.url), 'utf8');
  assert.match(html, /import \{ saveForm, findForm \} from '\/src\/gopang\/ai\/doc-form-client\.js'/);
  assert.match(html, /\/gopang-wallet\.js/);
  assert.match(html, /id="consent"/);
  assert.match(html, /RATE/);
});

test('서식 DB 시드: 한글 문서(HWP) 변환 때 생기는 깨진 글자가 본문에 남아 있지 않다', () => {
  const garbage = /[氠瑢漠杳汤捯汫捤獥灳瑣桤灧㦐Ā-˿က-႟─-╿-]/;
  for (const f of seed) assert.ok(!garbage.test(f.body), `${f.name}: ${(f.body.match(garbage) || [''])[0]}`);
});
