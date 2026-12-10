import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const codes = JSON.parse(readFileSync(new URL('../assets/agency-codes.json', import.meta.url), 'utf8'));

test('지방 광역 목록: 임시 코드는 0994RRNNNN, 모든 코드는 10자리 숫자이고 이름이 겹치지 않는다', () => {
  const tmp = Object.entries(codes).filter(([c]) => c.startsWith('0994'));
  assert.ok(tmp.length >= 190);
  assert.ok(tmp.every(([c, v]) => /^0994\d{6}$/.test(c) && v.tmp === 1));
  assert.ok(Object.keys(codes).every((c) => /^0\d{9}$/.test(c)));
  const seen = new Set();
  for (const [, v] of tmp) { const k = v.n + '|' + v.k; assert.ok(!seen.has(k), k); seen.add(k); }
});

test('서울·인천: 출처에서 읽은 전화번호는 공식 코드, 강동구(전국 대표번호 표기)는 임시', () => {
  assert.equal(codes['0234235114'].n, '서울특별시 강남구청');
  assert.equal(codes['0327706114'].n, '인천광역시 제물포구청');   // 2026-07-01 개편 신설
  assert.equal(codes['0327607114'].n, '인천광역시 영종구청');
  assert.equal(codes['0327267000'].n, '인천광역시 검단구청');
  const gd = Object.values(codes).find((v) => v.n === '서울특별시 강동구청');
  assert.equal(gd.tmp, 1);
  assert.ok(!Object.values(codes).some((v) => v.n === '인천광역시 중구청' || v.n === '인천광역시 서구청'));   // 개편으로 사라진 이름
});

test('기본 SP 초안: 기관 안내용이며 공식 서비스가 아님을 밝히고, 없는 사실을 만들지 않는다', () => {
  const p = new URL('../prompts/gov-tree/10-local/SP-LOCAL-AGENCY-DRAFT_v1.0.md', import.meta.url);
  assert.ok(existsSync(p));
  const t = readFileSync(p, 'utf8');
  for (const w of ['공식 서비스가 아닙니다', '임시 번호', '확인 필요', '만들어 내지 않는다', '119']) assert.ok(t.includes(w), w);
});

test('유형별 SP: 모든 구분이 한 유형에 걸리고, 유형 SP 파일이 있으며 공통 원칙 문구를 지킨다', () => {
  const T = JSON.parse(readFileSync(new URL('../assets/agency-type-sp.json', import.meta.url), 'utf8'));
  const names = new Set();
  for (const v of Object.values(codes)) {
    const t = T.rules.find(([, re]) => new RegExp(re).test(v.k || ''));
    assert.ok(t, '유형 없음: ' + v.k); names.add(t[0]);
  }
  assert.equal(names.size, 8);
  for (const [t] of T.rules) {
    const p = new URL('../' + T.prefix + t + T.suffix, import.meta.url);
    assert.ok(existsSync(p), t);
    const s = readFileSync(p, 'utf8');
    for (const w of ['공식 서비스가 아닙니다', '임시 번호', '확인 필요', '만들어 내지 않는다', '119', '§SCOPE']) assert.ok(s.includes(w), t + ' ' + w);
  }
});

test('업무 정보 점검: 근거 없는 ok·partial, 빈 업무, 목록에 없는 번호가 없다', async () => {
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync('node', ['tools/audit-agency-duties.cjs', '--json'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  for (const k of ['noCode', 'okNoSource', 'partialNoSource', 'emptyDuties']) assert.equal(o.problems[k].length, 0, k);
});

test('유형별 SP 는 단독으로 읽혀도 되도록 공통 원칙(역할·사실 표기·안전·갱신 안내)을 모두 담는다', () => {
  const T = JSON.parse(readFileSync(new URL('../assets/agency-type-sp.json', import.meta.url), 'utf8'));
  for (const [t] of T.rules) {
    const s = readFileSync(new URL('../' + T.prefix + t + T.suffix, import.meta.url), 'utf8');
    for (const h of ['## §ROLE', '## §SCOPE', '## §FACTS', '## §SAFETY', '## §HAND-OFF', '## §OPENING']) assert.ok(s.includes(h), t + ' ' + h);
    assert.ok(/^prompts\/gov-tree\/[A-Za-z0-9_\-\/.]+\.md$/.test(T.prefix + t + T.suffix));
  }
});
