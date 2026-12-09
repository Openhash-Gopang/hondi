import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidSerial, isValidPhoneCode, isValidCode, serialToDigits, layoutDigitCodeV3 } from '../../src/gopang/ai/hondi-digit-core.js';

test('전화번호 코드(0+9자리)는 읽기·그리기에서 받고, 일련번호 규칙은 그대로다', () => {
  assert.ok(isValidPhoneCode('0647103020') && isValidCode('0647103020') && isValidCode('0990000411'));
  assert.ok(!isValidSerial('0647103020'), '등록·청구는 여전히 앞자리 0 불가');
  assert.ok(isValidCode('4821073950') && isValidCode('48210'));
  for (const bad of ['0', '00', '064710302', '06471030200', '0047103020', '064710302a', '']) assert.ok(!isValidCode(bad), bad);
});

test('앞자리 0 전화번호 코드가 10칸으로 그려진다', () => {
  assert.deepEqual(serialToDigits('0647103020'), [0, 6, 4, 7, 1, 0, 3, 0, 2, 0]);
  const lay = layoutDigitCodeV3('0647103020');
  assert.equal(lay.boxes.length, 10);
  assert.throws(() => serialToDigits('0123'));
});
