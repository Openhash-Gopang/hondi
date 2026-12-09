import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FRAME_ASPECT, ROI_PAD, setScanFrame } from '../../src/gopang/ai/hondi-digit-scanner-v2.js';

const webapp = fs.readFileSync(new URL('../../webapp.html', import.meta.url), 'utf8');

test('인식 창은 코드 그림(916×122)과 같은 가로로 긴 비율이다', () => {
  assert.ok(Math.abs(FRAME_ASPECT - 916 / 122) < 1e-9);
  assert.ok(ROI_PAD > 0 && ROI_PAD <= 0.5);
  assert.equal(typeof setScanFrame, 'function');
  assert.match(webapp, /id="hs-frame"[^>]*aspect-ratio:916\/122/s);
  assert.match(webapp, /setScanFrame\(document\.getElementById\('hs-frame'\)\)/);
});

test('앞자리 0 전화번호 코드는 /digit/status 를 거치지 않고 전화번호 조회로 간다', () => {
  assert.match(webapp, /\/\^0\[0-9\]\{9\}\$\/\.test\(String\(serial\)\) \? null : await lookupSerial/);
});
