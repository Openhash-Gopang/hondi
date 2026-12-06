// 2026-12-07 — PC 앱: 창이 가려졌을 때 대화 요청(offer)을 윈도우 알림으로 알린다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../src/gopang/ui/p2p-chat.js', import.meta.url), 'utf8');

test('데스크톱 앱에서만, 창이 가려졌거나 초점이 없을 때 알림을 만든다', () => {
  assert.match(src, /function _desktopIncomingNotice\(/);
  assert.match(src, /if \(!window\.naviwebDesktop \|\| typeof Notification === 'undefined'\) return null;/);
  assert.match(src, /if \(!document\.hidden && document\.hasFocus\(\)\) return null;/);
  assert.match(src, /Notification\.permission !== 'granted'\) return null;/);
});
test('알림을 누르면 창을 앞으로 가져오고(naviwebDesktop.focus), 결정 뒤에는 알림을 닫는다', () => {
  assert.match(src, /n\.onclick = \(\) => \{ try \{ window\.naviwebDesktop\.focus\(\)/);
  assert.match(src, /const _deskNote = _tapped \? null : _desktopIncomingNotice\(fromName, callId\);/);
  assert.match(src, /if \(_deskNote\) _deskNote\.close\(\)/);
});
test('웹 푸시를 새로 구독하지 않는다(로컬 알림만)', () => {
  const fn = src.slice(src.indexOf('function _desktopIncomingNotice('), src.indexOf('export async function handleIncomingOffer'));
  assert.doesNotMatch(fn, /PushManager|pushManager|subscribe/);
});

test('다른 기기에서 응답해 요청이 서버에서 사라지면 떠 있는 수락 팝업을 닫는다', () => {
  assert.match(src, /function _watchOfferAnsweredElsewhere\(sigId, callId\)/);
  assert.match(src, /if \(!sigs\.some\(x => x\.id === sigId\) && _pendingModalCallId === callId && _activeModalDismiss\)/);
  assert.match(src, /const _stopWatch = _tapped \? \(\) => \{\} : _watchOfferAnsweredElsewhere\(signal\.id, callId\);/);
  assert.match(src, /_stopWatch\(\);\n/);
});
