// 캐시 2블록 분할: 공통부/직역부로 나뉘되 내용은 한 글자도 바뀌지 않고, 이상한 경계는 한 블록으로 되돌아간다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const worker = fs.readFileSync(path.join(ROOT, 'worker.js'), 'utf8');
const page = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');

// worker.js 에서 두 함수 본문만 떼어 실행한다.
const grab = (name) => { const i = worker.indexOf('function ' + name); let d = 0, j = worker.indexOf('{', i); const s = j; for (; j < worker.length; j++) { if (worker[j] === '{') d++; else if (worker[j] === '}' && --d === 0) break; } return worker.slice(i, j + 1); };
const mk = new Function(`const HAIKU_MODEL='h',HAIKU_MAX_OUTPUT_TOKENS=4096;${grab('_haikuContentBlocks')}${grab('_openAIToAnthropicBody')}return _openAIToAnthropicBody;`)();
const SEP = '\n\n---\n\n';
const mkBody = (cut, extra = '') => { const o = { messages: [{ role: 'system', content: 'COMMON' + SEP + 'PERSONA' + extra }, { role: 'user', content: '안녕' }] }; if (cut !== undefined) Object.defineProperty(o, '_spCommonChars', { value: cut, enumerable: false }); return o; };

test('공통부 길이를 주면 system이 2블록, 둘 다 캐시 표시, 이어 붙이면 원문과 같다', () => {
  const cut = ('COMMON' + SEP).length;
  const b = mk(mkBody(cut));
  assert.equal(b.system.length, 2);
  assert.ok(b.system.every(x => x.cache_control?.type === 'ephemeral'));
  assert.equal(b.system.map(x => x.text).join(''), 'COMMON' + SEP + 'PERSONA');
  assert.equal(b.system[0].text, 'COMMON' + SEP);
});
test('경계가 없거나 이상하면 예전처럼 1블록', () => {
  for (const c of [undefined, 0, -3, 9999]) assert.equal(mk(mkBody(c)).system.length, 1, String(c));
});
test('이어가기 문구가 뒤에 붙어도 공통부 블록은 그대로', () => {
  const cut = ('COMMON' + SEP).length;
  const a = mk(mkBody(cut)).system[0].text, b = mk(mkBody(cut, '\n\n이전 대화')).system[0].text;
  assert.equal(a, b);
});
test('연결: 워커는 필드를 벤더 본문에서 빼고, 페이지는 공통부 길이를 보낸다', () => {
  assert.match(worker, /delete outboundBody\.sp_common_chars/);
  assert.match(worker, /enumerable: false/);
  assert.match(page, /window\.__spCommonChars = /);
  assert.match(page, /sp_common_chars: \(!REVIEW_MODE/);
  assert.match(page, /const _nCommon = jobs\.length/);
});
