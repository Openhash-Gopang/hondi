/* 나비웹 데스크톱 — 설정과 순수 함수(Electron 없이 시험한다). */
'use strict';

const START_URL = 'https://naviweb.kr/desktop';
const SITE_HOSTS = ['naviweb.kr', 'www.naviweb.kr', 'mail.naviweb.kr', 'hondi.net', 'www.hondi.net'];
const PROTOCOL = 'naviweb';
const UA_TOKEN = 'NaviwebDesktop';
const HOTKEY = 'CommandOrControl+Alt+N';
const UPDATE_EVERY_MS = 4 * 3600 * 1000;       // 프로그램 자체 업데이트 확인 주기
const SITE_CHECK_EVERY_MS = 10 * 60 * 1000;    // 사이트(naviweb.kr) 갱신 확인 주기
const SITE_IDLE_RELOAD_MS = 2 * 60 * 1000;     // 쓰는 중이 아닐 때(2분 이상 입력 없음)만 새로 불러온다
// 설치 파일·자동 업데이트 주소: Cloudflare R2(공개 도메인)가 먼저, 안 되면 GitHub 릴리스 desktop-latest 로 되돌아간다.
const UPDATE_BASE_R2 = 'https://download.naviweb.kr/desktop/';
const UPDATE_BASE_GITHUB = 'https://github.com/Openhash-Gopang/hondi/releases/download/desktop-latest/';
const UPDATE_BASES = [UPDATE_BASE_R2, UPDATE_BASE_GITHUB];

/** 이 주소는 나비웹 사이트(앱 안에서 열어도 되는 곳)인가. https 와 지정한 호스트(하위 도메인 포함)만. */
function isSiteUrl(u) {
  let x; try { x = new URL(String(u)); } catch (e) { return false; }
  if (x.protocol !== 'https:') return false;
  const h = x.hostname.toLowerCase();
  return SITE_HOSTS.some((s) => h === s) || h.endsWith('.naviweb.kr');
}
/** 밖으로 열어 줄 수 있는 주소(https, mailto)인가 — 그 밖의 프로토콜은 열지 않는다. */
function isExternalOk(u) {
  let x; try { x = new URL(String(u)); } catch (e) { return false; }
  return x.protocol === 'https:' || x.protocol === 'mailto:';
}
/** naviweb://open?path=/desktop%23stock 같은 링크를 사이트 주소로 바꾼다. 허용되지 않으면 null. */
function deepLinkToUrl(link) {
  let x; try { x = new URL(String(link)); } catch (e) { return null; }
  if (x.protocol !== PROTOCOL + ':') return null;
  if (x.hostname !== 'open') return null;   // 허용한 동작은 open 하나뿐
  const p = x.searchParams.get('path') || '/desktop';
  if (!/^\/[A-Za-z0-9._\-\/]*(?:[?#][A-Za-z0-9._\-\/=&%#]*)?$/.test(p) || p.startsWith('//')) return null;
  if (/(^|\/)(\.|%2e){2}(\/|$|[?#])/i.test(p)) return null;   // 상위 경로(..)로 거슬러 오르는 주소는 쓰지 않는다
  const url = 'https://naviweb.kr' + p;
  return isSiteUrl(url) ? url : null;
}
/** 명령줄 인자에서 naviweb:// 링크를 찾는다. */
function linkFromArgv(argv) { return (argv || []).find((a) => typeof a === 'string' && a.indexOf(PROTOCOL + '://') === 0) || ''; }
/** 사이트가 바뀌었으면 새로 불러올지 정한다 — 바뀜(etag/마지막 수정이 다름) + (숨겨져 있거나 오래 쓰지 않음). */
function shouldReload(known, current, idleMs, hidden) {
  if (!current || !known || known === current) return false;
  return !!hidden || idleMs >= SITE_IDLE_RELOAD_MS;
}
/** 사이트 변경 표지(etag 우선, 없으면 last-modified)를 헤더에서 뽑는다. */
function siteStamp(headers) {
  const g = (k) => { const v = headers && (headers[k] || headers[k.toLowerCase()]); return Array.isArray(v) ? v[0] : v; };
  return String(g('etag') || g('last-modified') || '');
}
/** 웹에 알릴 앱 정보. 신뢰한 사이트에서만 쓴다. */
function appInfo(version, platform) { return { isDesktopApp: true, version: String(version), platform: String(platform) }; }

module.exports = { START_URL, SITE_HOSTS, PROTOCOL, UA_TOKEN, HOTKEY, UPDATE_EVERY_MS, SITE_CHECK_EVERY_MS, SITE_IDLE_RELOAD_MS, UPDATE_BASE_R2, UPDATE_BASE_GITHUB, UPDATE_BASES, isSiteUrl, isExternalOk, deepLinkToUrl, linkFromArgv, shouldReload, siteStamp, appInfo };
