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
  assert.equal(pkg.build.publish[0].url, C.UPDATE_BASE_R2);
  assert.ok(pkg.build.files.includes('src/**'));
});
test('업데이트 주소: R2 공개 도메인이 먼저이고, 실패하면 GitHub 릴리스 desktop-latest 로 되돌아간다', () => {
  assert.equal(C.UPDATE_BASE_R2, 'https://download.naviweb.kr/desktop/');
  assert.ok(C.UPDATE_BASE_GITHUB.endsWith('/releases/download/desktop-latest/'));
  assert.deepEqual(C.UPDATE_BASES, [C.UPDATE_BASE_R2, C.UPDATE_BASE_GITHUB]);
  for (const u of C.UPDATE_BASES) assert.ok(u.startsWith('https://') && u.endsWith('/'), u);
  const src = readFileSync(new URL('../ops/naviweb-desktop/src/main.js', import.meta.url), 'utf8');
  assert.ok(src.includes('C.UPDATE_BASES') && src.includes("setFeedURL({ provider: 'generic', url: C.UPDATE_BASE_GITHUB })"), '두 업데이트 경로 모두 되돌아가기가 있어야 한다');
  assert.ok(!/releases\/download/.test(src), 'main.js 에 주소를 직접 쓰지 않는다(config.js 한곳)');
  const wf = readFileSync(new URL('../.github/workflows/desktop-build.yml', import.meta.url), 'utf8');
  assert.ok(wf.includes('gh release upload desktop-latest') && wf.includes('r2.cloudflarestorage.com'), 'GitHub 릴리스 업로드는 유지하고 R2 업로드를 더한다');
  assert.ok(wf.indexOf('NaviwebDesktop-Setup.exe" --endpoint-url') < wf.indexOf('latest.yml" --endpoint-url'), 'latest.yml 은 설치 파일 뒤에 올린다');
});
