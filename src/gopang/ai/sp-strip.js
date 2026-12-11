/**
 * ai/sp-strip.js — SP 원문에서 "이력"만 걸러 모델에 보내는 토큰을 줄인다 (2026-12-12)
 *
 * 모델이 따를 규칙이 아니라 사람이 읽는 개정 기록인 것만 뺀다. 세 가지뿐이다.
 *   A. "## 변경 이력"(개정 이력·변경 내역) 절 전체 — 다음 같은-또는-더 높은 수준 제목 앞까지
 *   B. 버전·날짜 꼬리표로 시작하는 인용문 단락(`> **v3.30 변경 요지 (2026-08-09 …)**: …`, `> **2026-10-15 보완 …**`)
 *   C. 제목 끝의 순수 버전 꼬리표 `(신규 v3.20)`
 * 코드 울타리(```) 안은 건드리지 않는다. `> **적용 대상**`·`> **이 문서가 아닌 것**`처럼
 * 버전·날짜로 시작하지 않는 인용문은 규칙이 들어 있으므로 그대로 둔다.
 *
 * 순수 함수다(입력 문자열 → 출력 문자열). 같은 입력이면 항상 같은 출력이고, 두 번 적용해도 결과가 같다.
 */

const CHANGELOG_HEADING = /^(#{1,6})\s+(변경\s*이력|개정\s*이력|변경\s*내역)\s*$/;
const VERSION_NOTE_FIRST = /^>\s*\*\*(?:v\d+(?:\.\d+)+|\d{4}-\d{2}-\d{2})/;
const HEADING_VERSION_TAIL = /[ \t]*\((?:신규|개정|보강)?[ \t]*v\d+(?:\.\d+)+\)[ \t]*$/;
const FENCE = /^\s*(```|~~~)/;

/** 제거 대상의 줄 범위 [시작, 끝)를 종류별로 찾는다. */
export function findSpHistory(text) {
  const lines = String(text ?? '').split('\n');
  const out = { changelog: [], notes: [], headingTails: [] };
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) { inFence = !inFence; continue; }
    if (inFence) continue;

    const h = CHANGELOG_HEADING.exec(line);
    if (h) {
      const level = h[1].length;
      let j = i + 1;
      let fence = false;
      while (j < lines.length) {
        if (FENCE.test(lines[j])) fence = !fence;
        if (!fence) {
          const n = /^(#{1,6})\s/.exec(lines[j]);
          if (n && n[1].length <= level) break;
        }
        j++;
      }
      out.changelog.push([i, j]);
      i = j - 1;
      continue;
    }

    if (/^>/.test(line)) {
      let j = i;
      while (j < lines.length && /^>/.test(lines[j])) j++;
      if (VERSION_NOTE_FIRST.test(line)) out.notes.push([i, j]);
      i = j - 1;
      continue;
    }

    if (/^#{1,6}\s/.test(line) && HEADING_VERSION_TAIL.test(line)) out.headingTails.push(i);
  }
  return { lines, ...out };
}

/** 이력만 뺀 본문을 돌려준다. */
export function stripSpHistory(text) {
  if (typeof text !== 'string' || !text) return text;
  const { lines, changelog, notes, headingTails } = findSpHistory(text);
  if (!changelog.length && !notes.length && !headingTails.length) return text;

  const drop = new Set();
  for (const [a, b] of [...changelog, ...notes]) {
    for (let k = a; k < b; k++) drop.add(k);
    // 인용문 단락 뒤의 빈 줄 하나는 함께 뺀다(남기면 빈 줄이 두 겹이 된다)
    if (b < lines.length && lines[b].trim() === '' && !drop.has(b)) drop.add(b);
  }
  const kept = [];
  for (let k = 0; k < lines.length; k++) {
    if (drop.has(k)) continue;
    kept.push(headingTails.includes(k) ? lines[k].replace(HEADING_VERSION_TAIL, '') : lines[k]);
  }
  // 끝에서 절이 빠졌으면 남은 구분선(---)과 빈 줄을 정리한다
  if (changelog.some(([, b]) => b >= lines.length)) {
    while (kept.length && (kept[kept.length - 1].trim() === '' || kept[kept.length - 1].trim() === '---')) kept.pop();
    kept.push('');
  }
  return kept.join('\n');
}
