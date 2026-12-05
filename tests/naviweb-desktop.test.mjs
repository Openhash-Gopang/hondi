// 나비웹 데스크톱(ops/naviweb-desktop) — Electron 없이 시험할 수 있는 순수 규칙
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const C = require('../ops/naviweb-desktop/src/config.js');

test('앱 안에서 열 수 있는 주소는 나비웹 사이트(https)뿐이다', () => {
  for (const u of ['https://naviweb.kr/desktop', 'https://mail.naviweb.kr/x', 'https://hondi.net/webapp.html', 'https://a.b.naviweb.kr/']) assert.equal(C.isSiteUrl(u), true, u);
  for (const u of ['http://naviweb.kr', 'https://evilnaviweb.kr', 'https://naviweb.kr.evil.com/', 'https://evil.com/?u=https://naviweb.kr', 'file:///etc/passwd', 'javascript:alert(1)', '', null]) assert.equal(C.isSiteUrl(u), false, String(u));
});
test('밖으로 열어 주는 것은 https·mailto 뿐이다', () => {
  assert.equal(C.isExternalOk('https://example.com'), true); assert.equal(C.isExternalOk('mailto:a@b.c'), true);
  for (const u of ['file:///c:/x', 'ms-msdt:/x', 'javascript:1', 'http://a.b', 'smb://x']) assert.equal(C.isExternalOk(u), false, u);
});
test('naviweb:// 링크는 허용한 경로만 사이트 주소로 바뀐다', () => {
  assert.equal(C.deepLinkToUrl('naviweb://open?path=/desktop%23stock'), 'https://naviweb.kr/desktop#stock');
  assert.equal(C.deepLinkToUrl('naviweb://open'), 'https://naviweb.kr/desktop');
  for (const l of ['naviweb://open?path=//evil.com', 'naviweb://open?path=https://evil.com', 'naviweb://open?path=/a b', 'https://naviweb.kr/desktop', 'naviweb://open?path=/..%2F..%2F']) { const r = C.deepLinkToUrl(l); assert.ok(r === null || r.startsWith('https://naviweb.kr/'), l); }
  assert.equal(C.deepLinkToUrl('naviweb://open?path=//evil.com'), null);
  assert.equal(C.deepLinkToUrl('naviweb://open?path=/a/../../x'), null); assert.equal(C.deepLinkToUrl('naviweb://evil'), null); assert.equal(C.deepLinkToUrl('naviweb://open?path=/desktop%23stock'), 'https://naviweb.kr/desktop#stock');
  assert.equal(C.linkFromArgv(['a.exe', '--hidden', 'naviweb://open?path=/desktop']), 'naviweb://open?path=/desktop'); assert.equal(C.linkFromArgv(['a.exe']), '');
});
test('사이트 갱신: 바뀌었고 숨겨져 있거나 2분 이상 쓰지 않을 때만 새로 불러온다', () => {
  assert.equal(C.shouldReload('"a"', '"a"', 9e9, true), false);
  assert.equal(C.shouldReload('', '"b"', 9e9, true), false);
  assert.equal(C.shouldReload('"a"', '"b"', 1000, false), false);
  assert.equal(C.shouldReload('"a"', '"b"', C.SITE_IDLE_RELOAD_MS, false), true);
  assert.equal(C.shouldReload('"a"', '"b"', 0, true), true);
  assert.equal(C.siteStamp({ etag: ['"x"'], 'last-modified': 'z' }), '"x"'); assert.equal(C.siteStamp({ 'last-modified': 'z' }), 'z'); assert.equal(C.siteStamp({}), '');
});
test('웹에 알리는 정보는 앱 여부·버전·플랫폼뿐이고, 사용자 에이전트 표식과 짝이 맞는다', () => {
  assert.deepEqual(C.appInfo('0.1.0', 'win32'), { isDesktopApp: true, version: '0.1.0', platform: 'win32' });
  assert.equal(C.UA_TOKEN, 'NaviwebDesktop');
  const src = readFileSync(new URL('../ops/naviweb-desktop/src/main.js', import.meta.url), 'utf8');
  assert.ok(src.includes('C.UA_TOKEN') && src.includes('contextIsolation: true') && src.includes('nodeIntegration: false') && src.includes('sandbox: true'));
});
test('빌드 설정: 설치 파일 이름이 배너의 내려받기 주소와 같고 자동 갱신 주소가 같은 릴리스를 가리킨다', () => {
  const pkg = JSON.parse(readFileSync(new URL('../ops/naviweb-desktop/package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.build.artifactName, 'NaviwebDesktop-Setup.${ext}');
  assert.ok(pkg.build.publish[0].url.endsWith('/releases/download/desktop-latest/'));
  assert.ok(pkg.build.files.includes('src/**'));
});
