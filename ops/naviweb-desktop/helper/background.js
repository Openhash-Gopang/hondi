import { runAgent } from './agent-core.js';
import { PLAYBOOKS } from './playbooks.js';
import { DOM_TOOLS } from './tools.js';
import { fetchForNavi, pickDownload, grabPdfInPage, printTabToPdf, debuggerClick, safeName, MAX_BYTES } from './files.js';
import { hostAllowed, isCloseControl } from './policy.js';
import { cleanProcedure, cleanAnnouncement } from './procedure.js';
import { modelError, keepTrying, looksBlocked, MODEL_NAME } from './resilience.js';

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
let state = { running: false, abort: false, tabId: null, waiter: null, inbox: [] };
const say = (m) => chrome.runtime.sendMessage(m).catch(() => {});

// 스토어 설치본은 설정 없이 동작한다: 게이트웨이 주소는 기본값을 쓰고, 인증은 나비웹 로그인 토큰(나비웹 화면에서 작업을 맡길 때 받음, 브라우저를 닫으면 사라짐)을 쓴다.
// 설정에 운영자 토큰을 직접 넣으면 그것을 우선한다(개발·시험용).
const START_URL = 'https://www.gov.kr';   // 시작할 주소가 없을 때 — 빈 탭(about:blank)에는 안내 띠·질문을 띄울 수 없다
const DEFAULT_GATEWAY = 'https://naviweb-agent-gateway.tensor-city.workers.dev';
async function cfg() {
  const o = await chrome.storage.local.get(['gateway', 'token', 'provider']);
  const s = (chrome.storage.session && await chrome.storage.session.get('userToken')) || {};
  return { gateway: (o.gateway || DEFAULT_GATEWAY).replace(/\/$/, ''), token: o.token || '', userToken: s.userToken || '', provider: o.provider || '' };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// 0.7.1: 작업 진행 단계를 서비스 워커 콘솔과 나비웹 화면(onStatus, state:'step')에 남긴다 — 어디서 멈췄는지 바로 보이도록.
function trace(text) {
  const t = String(text || '').slice(0, 180); if (!t) return;
  try { console.log('[도우미]', t); } catch { /* 콘솔 없음 */ }
  try { deliverToNavi({ kind: 'status', label: (state && state.slot) || '도우미', state: 'step', note: t }).catch(() => {}); } catch { /* 나비웹 탭 없음 */ }
}

// 사이트별 접근 허용: 처음 가는 사이트는 브라우저의 허용 창(사용자 승인)을 거쳐야 읽고 조작할 수 있다.
async function ensureHost(tabId) {
  const tab = await chrome.tabs.get(tabId);
  let u; try { u = new URL(tab.url); } catch { throw new Error('이 화면은 조작할 수 없습니다.'); }
  if (u.protocol !== 'https:') throw new Error('https 사이트만 조작할 수 있습니다.');
  const origins = [`https://${u.hostname}/*`];
  if (await chrome.permissions.contains({ origins })) return;
  trace(u.hostname + ' 접근 허용 창을 띄웁니다. 허용을 눌러 주세요.');
  if (!(await ask('permit', u.hostname))) { state.abort = true; throw new Error(`${u.hostname} 접근을 허용하지 않아 중단합니다.`); }
  if (!(await chrome.permissions.contains({ origins }))) { state.abort = true; throw new Error(`${u.hostname} 접근 권한을 받지 못해 중단합니다.`); }
}
async function ensureContent(tabId) {
  await ensureHost(tabId);
  // 주 화면(frame 0)의 연결을 확인한다. 확장 프로그램을 새로 불러온 뒤에는 열려 있던 탭에 연결이 없으므로 모든 프레임에 다시 붙인다.
  try { const r = await chrome.tabs.sendMessage(tabId, { __navi: 'ping' }, { frameId: 0 }); if (r && r.ok) return; } catch { /* 아래에서 주입 */ }
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] });
  try { await chrome.tabs.sendMessage(tabId, { __navi: 'ping' }, { frameId: 0 }); }
  catch { throw new Error('이 화면에 연결하지 못했습니다. 인터넷등기소 탭을 새로고침(F5)한 뒤 다시 시작하세요.'); }
}
// 프레임이 여럿이면 각 프레임에 보내고, 하위 프레임의 ref 는 "f<번호>.ref_N" 로 구분한다.
async function frames(tabId) {
  try { return (await chrome.webNavigation.getAllFrames({ tabId })).filter((f) => /^https?:/.test(f.url)).map((f) => f.frameId); } catch { return [0]; }
}
// 화면(탭)이 25초 안에 답하지 않으면 멈춘 것으로 보고 오류로 알린다(예전에는 영원히 기다렸다).
const send1 = (tabId, frameId, msg) => Promise.race([chrome.tabs.sendMessage(tabId, msg, { frameId }), new Promise((_, rej) => setTimeout(() => rej(new Error('화면이 25초 넘게 응답하지 않습니다. 탭을 새로고침(F5)한 뒤 다시 맡겨 주세요.')), 25000))]);
async function mainClick(frameId) {
  // javascript: 링크는 확장 프로그램 환경에서 막히므로 페이지 자체 환경(MAIN)에서 누른다.
  await chrome.scripting.executeScript({ target: { tabId: state.tabId, frameIds: [frameId] }, world: 'MAIN', func: () => { const e = document.querySelector('[data-navi-click]'); if (e) { e.removeAttribute('data-navi-click'); e.click(); } } });
}
async function toTab(name, input, describe) {
  await ensureContent(state.tabId);
  const m = input && input.ref && /^f(\d+)\.(ref_\d+)$/.exec(input.ref);
  const one = async (frameId, inp) => {
    const r = await send1(state.tabId, frameId, { __navi: 'tool', name, input: inp, describe });
    if (!r || !r.ok) throw new Error((r && r.error) || '페이지 응답 없음');
    if (!describe && name === 'click' && String(r.text).startsWith('@@MAIN@@')) { await mainClick(frameId); r.text = String(r.text).slice(8) + ' (페이지 환경에서 실행)'; }
    return r;
  };
  if (m) return one(Number(m[1]), { ...input, ref: m[2] });
  if (input && input.ref) return one(0, input);
  if (name === 'read_page' || name === 'find' || name === 'get_text') {
    let stuck = '';
    if (name === 'read_page') { const url = (await chrome.tabs.get(state.tabId)).url; stuck = await retryIfBlocked(url); if (!stuck && state.tries && state.tries[url]) await ensureContent(state.tabId); }
    const ids = await frames(state.tabId); const parts = [];
    for (const id of ids) {
      try { const r = await send1(state.tabId, id, { __navi: 'tool', name, input, describe });
        if (r && r.ok && r.text && !/^\(보이는 요소 없음\)$/.test(r.text)) parts.push(id === 0 ? r.text : `[프레임 ${id}]\n` + r.text.replace(/\bref_(\d+)/g, `f${id}.ref_$1`)); } catch { /* 응답 없는 프레임 */ }
    }
    if (!parts.length) throw new Error('화면에서 읽을 요소가 없습니다. 탭을 새로고침(F5)하거나 로딩이 끝난 뒤 다시 시도하세요.');
    if (name === 'read_page' && stuck) parts.push(blockedNote(stuck).trim());
    if (name === 'read_page' && state.rootTab != null && state.tabId !== state.rootTab) parts.unshift('※ 지금 화면은 작업 중에 새로 열린 창입니다. 작업에 필요 없는 팝업이면 닫으세요(닫기 단추 또는 close_popup).');
    return { ok: true, text: parts.join('\n') };
  }
  return one(0, input);
}
// 작업 탭 위의 안내 띠(content.js). 탭이 바뀌거나 새로 불러와도 다시 붙인다.
// 팝업 창(문서 보기 창 등)이 떠 있는 동안: 커서는 팝업에서만 보이고(메인 창 커서는 숨김), 안내 문구는 팝업에 띄우지 않고 메인 창에만 둔다.
// 단, 사용자가 답해야 하는 안내(확인·선택·입력·직접 처리)는 사용자가 보고 있는 팝업에 띄운다.
async function isPopupTab(id) {
  try { const t = await chrome.tabs.get(id); const w = await chrome.windows.get(t.windowId); return w.type === 'popup' || /\/ezpdfwv\//.test(t.url || ''); } catch { return false; }
}
async function overlayTo(id, msg, inject) {
  try { await chrome.tabs.sendMessage(id, msg, { frameId: 0 }); }
  catch { if (!inject) return; try { await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, files: ['content.js'] }); await chrome.tabs.sendMessage(id, msg, { frameId: 0 }); } catch { /* 주입할 수 없는 화면 */ } }
}
async function overlay(mode, text, options) {
  state.ov = mode === 'off' ? null : { mode, text, options };
  if (state.tabId == null) return;
  const base = { __navi: 'overlay', mode, text, options };
  const fam = [...(state.family || [])].filter((x) => x !== state.tabId);
  if (mode !== 'off' && mode !== 'busy' && mode !== 'done' && mode !== 'error' || !(await isPopupTab(state.tabId))) {
    // 보통 경우: 작업 탭에만 띠와 커서, 나머지 탭은 정리
    await overlayTo(state.tabId, base, true);
    for (const id of fam) await overlayTo(id, { __navi: 'overlay', mode: 'off' }, false);
    return;
  }
  // 팝업이 작업 탭: 팝업에는 커서만, 메인(비팝업) 탭에는 띠만
  const main = [];
  for (const id of fam) if (!(await isPopupTab(id))) main.push(id);
  await overlayTo(state.tabId, mode === 'busy' ? { ...base, part: 'cursor' } : { __navi: 'overlay', mode: 'off' }, true);
  for (const id of fam) await overlayTo(id, main.includes(id) ? { ...base, part: 'banner' } : { __navi: 'overlay', mode: 'off' }, main.includes(id));
}
chrome.tabs.onUpdated.addListener((id, info) => { if (info.status === 'complete' && state.running && id === state.tabId && state.ov) overlay(state.ov.mode, state.ov.text, state.ov.options); });
// 0.7.7: 도우미가 답을 기다리는 질문은 작업 탭의 띠뿐 아니라 나비웹 대화창에도 보내고, 거기서 한 답도 받는다 — 띠가 안 보여도 멈춘 채 방치되지 않게.
let askSeq = 0;
function webAsk(mode, text, options) {
  state.pending = { aid: 'q' + Date.now().toString(36) + (++askSeq), mode, text: String(text || '').slice(0, 500), options: (options || []).map((o) => String(o).slice(0, 60)).slice(0, 6) };
  trace('사용자 확인 대기(' + mode + '): ' + state.pending.text.slice(0, 100));
  sendWebAsk();
}
function sendWebAsk() { const p = state.pending; if (p && state.slot) deliverToNavi({ kind: 'ask', label: state.slot, ask: p }).catch(() => {}); }
function webAskClose() {
  const p = state.pending; if (!p) return; state.pending = null;
  if (state.slot) deliverToNavi({ kind: 'ask', label: state.slot, ask: { aid: p.aid, mode: 'closed' } }).catch(() => {});
}
// 나비웹 대화창에서 온 답. 지금 기다리는 질문의 번호와 맞고 값이 알맞을 때만 받는다. 사이트 접근 허용(permit)은 브라우저 규칙상 옆 창에서만 받는다.
function answerFromWeb(a) {
  const p = state.pending;
  if (!p || !state.waiter || !a || a.aid !== p.aid || p.mode === 'permit') return false;
  const value = String(a.value || '').slice(0, 200), ok = a.ok === true, manual = a.manual === true;
  if (ok && p.mode === 'choice' && !p.options.includes(value)) return false;
  if (ok && p.mode === 'input' && !manual && (!value.trim() || /\d{6}\s*-?\s*[1-8]\d{6}|(?:\d[ -]?){15,16}/.test(value))) return false;   // 주민등록번호·카드번호는 대화창으로 받지 않는다
  const w = state.waiter; state.waiter = null; w(ok, value, manual);
  return true;
}
function choose(question, options) { say({ type: 'prompt', kind: 'choice', text: question, options }); overlay('choice', question, options); return new Promise((res) => { state.waiter = (ok, value) => { webAskClose(); overlay('busy', ''); res(ok ? value : null); }; webAsk('choice', question, options); }); }
// 나비웹 탭(내 데이터 금고 중계가 있는 곳)에 금고 읽기·쓰기를 부탁한다. 안 열려 있거나 늦으면 null.
const pdvWait = new Map();
async function pdvCall(op, data) {
  try {
    const { naviTabId } = (chrome.storage.session && await chrome.storage.session.get('naviTabId')) || {};
    if (naviTabId == null) return null;
    const rid = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const p = new Promise((res) => { const t = setTimeout(() => { pdvWait.delete(rid); res(null); }, 8000); pdvWait.set(rid, (r) => { clearTimeout(t); res(r); }); });
    await chrome.tabs.sendMessage(naviTabId, { type: 'pdv', rid, op, ...data });
    return await p;
  } catch { return null; }
}
function inputAsk(question, label, saveAs) {
  say({ type: 'prompt', kind: 'input', text: question }); overlay('input', question, [label, saveAs || '']);
  return new Promise((res) => {
    state.waiter = async (ok, value, manual) => {
      webAskClose(); overlay('busy', ''); if (!ok) return res(null); if (manual) return res({ manual: true });
      if (saveAs && value) { const r = await pdvCall('set', { values: { [saveAs]: value } }); if (r && r.ok && Array.isArray(r.saved) && r.saved.includes(saveAs)) say({ type: 'prompt', kind: 'saved', text: '내 데이터 금고에 저장했습니다.' }); }
      res(value);
    };
    webAsk('input', question);
  });
}
// ── 개인 신상 정보(2026-12-05): 값은 AI 에게 보내지 않고 이 함수 안에서만 꺼내 칸에 채운다 ──
const SENS_LABEL = { birth: '생년월일 6자리(YYMMDD)', gender: '주민등록번호 뒷자리 첫 글자', zip: '우편번호', address: '주소', name: '성명', phone: '전화번호', email: '이메일' };
const sensTemp = {};   // "이번만 사용"으로 받은 값 — 메모리에만 두고 작업이 끝나면 버린다
const SENS_OK = {
  birth: (v) => { const t = String(v).replace(/\D/g, ''); const mo = +t.slice(2, 4), d = +t.slice(4, 6); return /^\d{6}$/.test(t) && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? t : ''; },
  gender: (v) => (/^[1-8]$/.test(String(v).trim()) ? String(v).trim() : ''),
  zip: (v) => { const t = String(v).replace(/\D/g, ''); return /^\d{5}$/.test(t) ? t : ''; },
  address: (v) => { const t = String(v).trim().slice(0, 200); return t && !/\d{6}\s*-?\s*[1-8]\d{6}/.test(t) ? t : ''; },
};
async function sensGet(key) {
  if (sensTemp[key]) return sensTemp[key];
  const r = await pdvCall('get', { keys: [key] });
  return r && r.ok && r.values && typeof r.values[key] === 'string' ? r.values[key] : '';
}
async function fillPdv({ ref, key }) {
  if (!ref || !SENS_LABEL[key] && key !== 'birth8') return { text: 'ref 와 key(name·address·zip·phone·email·birth·birth8·gender)가 필요합니다.' };
  let value;
  if (key === 'birth8') {
    const b = await sensGet('birth'), g = await sensGet('gender');
    if (!b) return { text: '생년월일이 없습니다(프로필에 없거나 도우미 사용이 꺼져 있음). ask_sensitive(key: birth)로 사용자에게 묻고 다시 부르세요.' };
    if (!g) return { text: '8자리 생년월일에는 주민등록번호 뒷자리 첫 글자(gender)가 필요합니다. ask_sensitive(key: gender)로 묻고 다시 부르세요.' };
    value = ({ 1: '19', 2: '19', 5: '19', 6: '19', 3: '20', 4: '20', 7: '20', 8: '20' })[g] + b;
  } else value = await sensGet(key);
  if (!value) return { text: `${SENS_LABEL[key]}이(가) 금고에 없거나 사용자가 도우미 사용을 꺼 두었습니다. ${['birth', 'gender', 'zip', 'address'].includes(key) ? 'ask_sensitive(key: ' + key + ')로 사용자에게 묻고 다시 부르세요.' : 'ask_input 으로 사용자에게 물으세요.'}` };
  const r = await toTab('type', { ref, text: value, secret: true }, false);
  pdvCall('log', { key, host: await chrome.tabs.get(state.tabId).then((t) => new URL(t.url || '').hostname).catch(() => '') }).catch(() => {});
  return { text: `${SENS_LABEL[key] || key} 입력 완료(값은 AI 에게 보이지 않습니다). ${String(r && r.text || '').replace(/^입력 완료:\s*/, '칸: ')}` };
}
// 금고에 없는 신상 정보를 사용자에게 묻는다. 값은 이 함수에서 보관하고 AI 에게는 결과 상태만 돌려준다.
async function askSensitive(key) {
  await focusTab();
  const L = SENS_LABEL[key] || key;
  const pick = await choose(`${L}이(가) 프로필에 없습니다. 어떻게 할까요?`, ['이번만 사용', '프로필에 저장', '직접 입력']);
  if (pick == null) return '사용자가 선택하지 않고 중단했습니다.';
  if (pick === '직접 입력') return '사용자가 해당 칸에 직접 입력하겠다고 했습니다. 이 칸은 건너뛰고 다음 단계로 가세요.';
  const v = await inputAsk(`${L}을(를) 입력해 주세요.` + (key === 'gender' ? ' (주민등록번호 뒷자리의 첫 글자 1개)' : key === 'birth' ? ' (예: 900101)' : ''), L, '');
  if (v == null) return '사용자가 입력하지 않고 중단했습니다.';
  if (v && v.manual) return '사용자가 해당 칸에 직접 입력했다고 알렸습니다. 화면을 다시 읽고 다음 단계로 가세요.';
  const ok = SENS_OK[key] ? SENS_OK[key](v) : '';
  if (!ok) return `${L} 형식이 맞지 않아 받지 못했습니다. 다시 ask_sensitive 를 부르거나 사용자가 직접 입력하게 하세요.`;
  if (pick === '프로필에 저장') {
    const r = await pdvCall('set', { values: { [key]: ok } });
    if (r && r.ok && Array.isArray(r.saved) && r.saved.includes(key)) { delete sensTemp[key]; say({ type: 'prompt', kind: 'saved', text: '프로필에 저장했습니다.' }); return `${L}이(가) 프로필에 저장되어 준비됐습니다. fill_pdv 로 채우세요.`; }
    sensTemp[key] = ok; return `프로필에 저장하지 못해 이번 작업에서만 쓰도록 준비했습니다(나비웹 화면이 닫혀 있을 수 있음). fill_pdv 로 채우세요.`;
  }
  sensTemp[key] = ok; return `${L}이(가) 이번 작업에서만 쓰도록 준비됐습니다. fill_pdv 로 채우세요.`;
}
// 사용자가 할 일이 생기면 작업 탭을 앞으로 가져온다(나비웹 탭을 보고 있어도 알아챌 수 있게).
async function focusTab() {
  try { if (state.tabId == null) return; const t = await chrome.tabs.update(state.tabId, { active: true }); if (t && t.windowId != null) await chrome.windows.update(t.windowId, { focused: true }); } catch { /* 탭이 없으면 건너뛴다 */ }
}
// 사용자 직접 입력 단계의 안내는 같은 틀로: 무엇을 한 뒤 "완료"를 누르는지, 그다음은 도우미가 이어서 한다는 것.
function handoffText(t) {
  let s = String(t || '').replace(/"?직접 했어요"?/g, '"완료"').replace(/\s+/g, ' ').trim();
  if (!/완료/.test(s)) s += ' 마치면 "완료"를 눌러 주세요.';
  if (/로그인/.test(s) && !/자동/.test(s)) s += ' (로그인된 것이 확인되면 자동으로 이어 갑니다.)';
  if (!/이어서 진행/.test(s)) s += ' 그 다음은 제가 이어서 진행하겠습니다.';
  return s;
}
// 로그인 안내(handoff)를 띄운 동안 작업 탭 묶음을 살펴, 화면에 "로그아웃"이 새로 나타나면 로그인된 것으로 보고 사용자가 완료를 누른 것처럼 이어 간다.
// 화면에 보이는 "로그아웃" 단추·링크 유무만 보며(이름·번호 등 내용은 읽지 않는다), 시작할 때 이미 보이던 탭은 새 신호가 아니므로 제외한다.
function loginProbe() {   // 페이지 안에서 실행된다(자체 완결)
  // 신호 1: 화면에 보이는 "로그아웃" 단추·링크("로그아웃 (29:59)"처럼 뒤에 남은 시간이 붙는 것 포함)
  const re = /^(로그\s*아웃|log\s*out|logout|sign\s*out)(?:\s*[(\[]?[\d:\s분초]*[)\]]?)?$/i;
  const vis = (el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  for (const el of document.querySelectorAll('a,button,[role=button],input[type=button],input[type=submit]')) {
    const t = (el.tagName === 'INPUT' ? el.value : el.textContent || '').replace(/\s+/g, ' ').trim();
    if (t.length > 20 || !re.test(t)) continue;
    if (vis(el)) return true;
  }
  // 신호 2: 로그인한 사람에게만 보이는 문구 — "○○○ 님의 MyGOV"(정부24 첫 화면), "로그인 시간 연장". 문구가 있는지만 보며 이름은 읽지 않는다.
  try { if (/님의\s*MyGOV|(로그인|세션)\s*(시간\s*)?연장/.test(document.body ? document.body.innerText : '')) return true; } catch { /* 읽을 수 없는 화면 */ }
  return false;
}
async function loggedInTabs() {
  const ids = new Set([state.tabId, ...(state.family || [])].filter((x) => x != null)), out = new Set();
  for (const id of ids) {
    try { const rs = await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, func: loginProbe }); if (rs.some((r) => r && r.result === true)) out.add(id); } catch { /* 닫혔거나 읽을 수 없는 탭 */ }
  }
  return out;
}
function watchLogin(waiter) {
  let base = null, hits = 0, stop = false;
  (async () => {
    base = await loggedInTabs();
    while (!stop && state.waiter === waiter && !state.abort) {
      await wait(1500);
      if (stop || state.waiter !== waiter) break;
      const now = await loggedInTabs();
      const fresh = [...now].some((id) => !base.has(id));
      hits = fresh ? hits + 1 : 0;
      if (hits >= 2 && state.waiter === waiter) { say({ type: 'prompt', kind: 'info', text: '로그인을 확인했습니다. 이어서 진행합니다.' }); const w = state.waiter; state.waiter = null; w(true); break; }   // 두 번 연속 확인되면 진행
    }
  })().catch(() => {});
  return () => { stop = true; };
}
function ask(kind, text) {
  say({ type: 'prompt', kind, text }); if (kind !== 'permit') overlay(kind, text);
  return new Promise((res) => {
    let unwatch = null;
    const w = (ok, v) => { if (unwatch) unwatch(); webAskClose(); trace('사용자 응답(' + kind + '): ' + (v === '__say' ? '메시지' : ok ? '진행' : '취소')); overlay('busy', ''); res(v === '__say' ? 'say' : ok); };
    state.waiter = w;
    webAsk(kind, kind === 'permit' ? String(text || '') + ' 사이트 접근 허용이 필요합니다' : text);   // 0.7.4: 확인 창이 떴는지 기록에도 남는다
    if (kind === 'handoff' && /로그인/.test(String(text || '')) && !/회원\s*가입|결제|납부|인증서\s*비밀번호/.test(String(text || ''))) unwatch = watchLogin(w);
  });
}

// 진행 중인 작업을 멈춘다(답을 기다리던 것도 풀어 준다). 몇 초 안에 끝나지 않아도 새 작업은 시작한다.
async function stopCurrent(why) {
  if (!state.running) return;
  if (why === 'replaced') state.replaced = true;   // 새 작업으로 바꾸는 중단은 실패·종료로 알리지 않는다
  state.abort = true;
  if (state.waiter) { const w = state.waiter; state.waiter = null; try { w(false); } catch { /* 이미 끝남 */ } }
  for (let i = 0; i < 40 && state.running; i++) await wait(100);
}
// 작업하던 탭을 닫으면 그 작업도 끝낸다(남아 있으면 다음 "도우미가 가져오기"가 막힌다).
// 작업 탭 묶음: 작업 중 열린 탭(로그인·회원가입 창, 문서 보기 창 등)을 한 묶음으로 보고, 사용자가 그 사이를 오가거나 닫아도 안내 띠가 따라다닌다.
// 묶음 안의 탭을 사용자가 보면 그 탭이 작업 탭이 되고, 작업 탭이 닫히면 남은 탭으로 옮긴다. 모두 닫히면 작업을 끝낸다.
const famHas = (id) => !!(state.family && state.family.has(id));
function followTab(id, activate) {
  state.tabId = id;
  if (state.ov) overlay(state.ov.mode, state.ov.text, state.ov.options); else overlay('busy', '');
  if (activate) chrome.tabs.update(id, { active: true }).catch(() => {});
}
chrome.tabs.onCreated.addListener((t) => {
  if (!state.running || t.openerTabId == null || !famHas(t.openerTabId)) return;
  state.family.add(t.id);
  if (t.openerTabId === state.tabId) followTab(t.id, true);
});
chrome.tabs.onActivated.addListener(({ tabId }) => { if (state.running && famHas(tabId) && tabId !== state.tabId) followTab(tabId, false); });
chrome.tabs.onRemoved.addListener((id) => {
  if (!state.running || !famHas(id)) return;
  state.family.delete(id);
  if (id !== state.tabId) return;
  const next = [...state.family].pop();
  if (next != null) { followTab(next, true); return; }
  state.abort = true; if (state.waiter) { const w = state.waiter; state.waiter = null; try { w(false); } catch { /* */ } }
});

// 모든 팝업을 닫는다(0.7.12, 승인은 agent-core 가 작업마다 한 번 받는다): 새로 열린 팝업 창과 화면 안 팝업.
// 처음 작업하던 탭, 이 작업과 무관한 탭, 로그인·본인인증·결제·서류 보기 창은 닫지 않는다. 지금 보고 있지 않은 창은 입력칸이 있으면 남긴다.
const KEEP_POPUP = /log.?in|sign.?in|\bsso\b|oauth|\bauth|\bcert|checkplus|\bpay|payment|checkout|billing|juso|postcode|zipcode|ezpdfwv|viewer|print|로그인|본인\s*(인증|확인)|인증서|간편\s*인증|결제|납부|주소\s*(검색|찾기)|우편번호|문서\s*(보기|출력)|미리\s*보기/i;
async function popupWindow(id) {   // 닫아도 되는 창이면 { title }, 남길 창이면 { keep: true, title }
  let t; try { t = await chrome.tabs.get(id); } catch { return null; }
  const title = String(t.title || '').slice(0, 60);
  let secret = false, form = false;
  try {
    const rs = await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, func: () => {
      const shown = (q) => [...document.querySelectorAll(q)].some((e) => e.getClientRects().length > 0);
      return { secret: shown('input[type=password]'), form: shown('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=image]):not([type=hidden]),select,textarea') };
    } });
    secret = rs.some((r) => r && r.result && r.result.secret); form = rs.some((r) => r && r.result && r.result.form);
  } catch { /* 읽을 수 없는 창은 주소·제목으로만 판단 */ }
  const keep = secret || (form && id !== state.tabId) || KEEP_POPUP.test(`${t.url || t.pendingUrl || ''} ${t.title || ''}`);
  return { keep, title };
}
async function closeWindows() {
  const closed = [], kept = [];
  for (const id of [...(state.family || [])].reverse()) {
    if (id === state.rootTab || !famHas(id)) continue;
    const w = await popupWindow(id);
    if (!w) { state.family.delete(id); continue; }
    if (w.keep) { kept.push(w.title || '제목 없는 창'); continue; }
    state.family.delete(id);
    if (id === state.tabId) { const back = famHas(state.rootTab) ? state.rootTab : [...state.family].pop(); if (back == null) { state.family.add(id); continue; } followTab(back, true); }   // 먼저 원래 화면으로 옮긴 뒤 닫는다
    try { await chrome.tabs.remove(id); } catch { /* 스스로 닫힌 창 */ }
    closed.push(w.title || '제목 없는 창');
  }
  if (closed.length) await wait(500);
  return { closed, kept };
}
async function closeLayers() {
  let count = 0; const tried = new Set(); const home = state.tabId;
  for (let round = 0; round < 12 && state.tabId === home && !state.abort; round++) {
    await ensureContent(home);
    let target = '';
    for (const f of await frames(home)) {
      let list = [];
      try { const r = await send1(home, f, { __navi: 'tool', name: 'close_candidates', input: {}, describe: false }); list = JSON.parse((r && r.ok && r.text) || '[]'); } catch { continue; }
      const hit = list.find((c) => isCloseControl(c) && !tried.has(`${f}.${c.ref}`));
      if (hit) { tried.add(`${f}.${hit.ref}`); target = f ? `f${f}.${hit.ref}` : hit.ref; break; }
    }
    if (!target) break;
    try { await toTab('click', { ref: target }, false); count++; } catch { /* 이미 사라진 단추 */ }
    await wait(400);
  }
  return count;
}
async function closePopups() {
  const { closed, kept } = await closeWindows();
  // 지금 보는 창과, 인증 창 등을 남겨 둔 경우에는 원래 작업 화면의 팝업도 닫는다.
  let layers = 0; const here = state.tabId;
  for (const id of [...new Set([here, state.rootTab])]) {
    if (id == null || !famHas(id)) continue;
    state.tabId = id;
    try { layers += await closeLayers(); } catch { /* 읽을 수 없는 화면 */ }
    if (state.tabId === id && famHas(here)) state.tabId = here;
  }
  const parts = [];
  if (closed.length) parts.push(`팝업 창 ${closed.length}개를 닫았습니다 (${closed.join(', ').slice(0, 200)}).`);
  if (layers) parts.push(`화면 안 팝업의 닫기 단추를 ${layers}번 눌렀습니다.`);
  if (kept.length) parts.push(`로그인·결제·서류 보기 또는 입력 중인 창으로 보여 남긴 창: ${kept.join(', ').slice(0, 200)}.`);
  if (!closed.length && !layers) parts.push('자동으로 닫을 팝업을 찾지 못했습니다. 화면에 남은 팝업이 있으면 그 "닫기"·X 단추를 click 하세요.');
  parts.push('read_page 로 확인하고 이어서 진행하세요.');
  return { text: parts.join(' ') };
}
// 게이트웨이 호출: 네트워크 끊김·서버 5xx 는 두 번까지 다시 시도한다(2초, 5초 뒤). 90초 무응답은 다시 시도하지 않고 알린다.
async function postStep(c, body, onRetry) {
  const send = () => fetch(c.gateway + '/v1/step', { method: 'POST', headers: { 'content-type': 'application/json', ...(c.token ? { authorization: 'Bearer ' + c.token } : {}), ...(c.userToken ? { 'x-navi-token': encodeURIComponent(c.userToken) } : {}) }, body: JSON.stringify({ ...body, provider: c.provider || undefined }), signal: AbortSignal.timeout(90000) });
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await send();
      if (r.status < 500 || i === 2) return r;
      if (r.status === 502) { const j = await r.clone().json().catch(() => null); if (j && Array.isArray(j.tried)) return r; }   // 게이트웨이가 이미 재시도·대체 모델까지 해 본 결과
      last = new Error('서버 응답 ' + r.status);
    } catch (e) {
      if (e && e.name === 'TimeoutError') throw new Error('AI 응답이 90초가 넘도록 없습니다. 잠시 뒤 나비웹에서 "도우미가 가져오기"를 다시 눌러 주세요.');
      last = e;
    }
    if (i < 2) { if (onRetry) onRetry(i + 2); await wait(i === 0 ? 2000 : 5000); }
  }
  throw Object.assign(new Error('도우미 서버에 연결하지 못했습니다(3번 시도): ' + (last && last.message || last)), { retryable: true });
}
async function pageProblem(tabId) {
  for (let i = 0; i < 20; i++) { let t; try { t = await chrome.tabs.get(tabId); } catch { return ''; } if (t.status !== 'loading') break; await wait(500); }
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ title: document.title, text: String((document.body && document.body.innerText) || '').slice(0, 1600) }) });
    const v = r && r.result;
    return v && looksBlocked(v.title, v.text) ? (`${v.title} ${v.text}`).replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  } catch (e) { return /showing error page/i.test(String(e && e.message)) ? '브라우저 오류 화면(연결 실패)' : ''; }   // 접근 권한이 아직 없는 화면은 판단하지 않는다
}
const SITE_TRIES = 3, REOPEN_WAIT = [2000, 5000];
async function retryIfBlocked(url) {
  if (!/^https:/.test(url || '')) return '';
  state.tries = state.tries || {};
  let problem = await pageProblem(state.tabId);
  while (problem && (state.tries[url] || 1) < SITE_TRIES && !state.abort) {
    const n = (state.tries[url] || 1) + 1; state.tries[url] = n;
    trace(`사이트 접속이 막혀 다시 엽니다 (${n}/${SITE_TRIES}): ${problem}`);
    await overlay('busy', `사이트 접속을 다시 시도하는 중입니다 (${n}/${SITE_TRIES})`);
    await wait(REOPEN_WAIT[n - 2] || 5000);
    await chrome.tabs.update(state.tabId, { url });   // 새로고침이 아니라 주소로 다시 연다 — 제출한 양식이 다시 전송되지 않게
    await wait(1500);
    problem = await pageProblem(state.tabId);
  }
  return problem;
}
const blockedNote = (p) => `\n※ 접속이 ${SITE_TRIES}번 모두 막혔습니다(${p}). 같은 주소를 더 열지 말고, 웹에서 같은 업무의 다른 공식 접속 경로를 찾으세요. 없으면 사용자에게 알리세요.`;
async function host(playbook) {
  const c = await cfg();
  const mine = state;
  return {
    progress: (t) => { trace(t); if (!mine.abort) overlay('busy', t); },
    fetchJob: () => !!mine.slot,   // "도우미가 가져오기"(항목 지정)로 시작한 작업
    aborted: () => mine.abort,   // 이 작업의 중단 표시(새 작업이 state 를 바꿔도 옛 작업은 자기 표시를 본다)
    inbox: () => state.inbox.shift() || null,
    log: (e) => { try { if (e && (e.kind === 'tool' || e.kind === 'say' || e.kind === 'error')) trace((e.name ? e.name + ': ' : '') + (e.text || e.summary || e.result || '')); } catch { /* 기록 실패는 무시 */ } say({ type: 'log', e }); },
    async callModel(body) {
      return keepTrying(() => this.callModelOnce(body), {
        aborted: () => mine.abort,
        notice: (t) => { trace(t); if (!mine.abort) overlay('busy', t); },
        choose: async (q, o) => { await focusTab(); return choose(q, o); },
      });
    },
    async callModelOnce(body) {
      const r = await postStep(c, body, (n) => { if (!mine.abort) overlay('busy', `도우미 서버 연결을 다시 시도하는 중입니다 (${n}/3)`); });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) throw new Error((j && j.reason ? '[게이트웨이 거절 사유: ' + String(j.reason).slice(0, 60) + '] ' : '') + (c.userToken
        ? '사이트는 열었습니다. 나비웹 로그인 확인이 거절됐습니다(로그인이 만료됐거나, 도우미 설정의 토큰 칸에 옛 값이 남아 있을 수 있습니다). 나비웹을 새로고침해 다시 로그인된 것을 확인한 뒤 서류 작성 화면에서 다시 맡겨 주세요.'
        : '사이트는 열었습니다. 나비웹 로그인 정보를 받지 못했습니다. 나비웹 화면에서 "도우미가 가져오기"를 다시 눌러 주세요(나비웹에 로그인되어 있어야 합니다). 급하면 열린 사이트에서 직접 진행해 주세요.'));
      if (r.status === 429) throw new Error('오늘 사용할 수 있는 도우미 단계 수를 모두 썼습니다. 내일 다시 이용해 주세요.');
      if (!r.ok) throw modelError(j, r.status);
      if (Array.isArray(j.failed_before) && j.failed_before.length) trace(`대체 모델(${MODEL_NAME[j.provider] || j.provider})로 이어 갑니다: ` + modelError({ tried: j.failed_before, retryable: true }).message);
      return j;
    },
    async describe(name, input) { return DOM_TOOLS.has(name) && input && input.ref ? (await toTab(name, input, true)).info : {}; },
    async execTool(name, input) {
      if (name === 'click' && input && input.ref && state.slot && !/^f\d+\./.test(input.ref)) {
        // 도우미가 가져오기 작업의 발급·출력·열람류 단추는 사람처럼 실제 마우스 입력으로 누른다(페이지의 el.click() 은 "사용자 조작"이 아니라 새 창이 막히거나 반응하지 못할 수 있다).
        try {
          const info = (await toTab('click', input, true)).info || {};
          if (/출력|열람|보기|다운로드|내려받기|저장|발급|인쇄|조회/.test(String(info.text || ''))) {
            const g = JSON.parse((await toTab('rect', input, false)).text || '{}');
            if (g && g.w > 0 && g.h > 0) {
              const r = await debuggerClick(chrome.debugger, state.tabId, g.x, g.y);
              if (r.ok) return { text: `클릭: ${String(info.text).slice(0, 40)} (실제 마우스 입력으로 눌렀습니다)` };
            }
          }
        } catch { /* 아래 일반 클릭으로 */ }
      }
      if (name === 'close_popup') return closePopups();
      if (name === 'open_issued_document') return openIssuedDocument(Math.max(0, Number(input && input.row) || 0));
      if (name === 'fill_pdv') return fillPdv(input || {});
      if (DOM_TOOLS.has(name) && name !== 'upload_attached_file') return toTab(name, input, false);   // 0.7.3: 파일 올리기는 아래에서 맡긴 파일(state.attach)을 붙여 보낸다 — 예전에는 여기서 파일 없이 바로 보내져 "올릴 파일이 없습니다"가 났다
      if (name === 'screenshot') { await ensureHost(state.tabId); await chrome.tabs.update(state.tabId, { active: true }); const w = (await chrome.tabs.get(state.tabId)).windowId; const d = await chrome.tabs.captureVisibleTab(w, { format: 'jpeg', quality: 60 }); return { text: '스크린샷', image: d.split(',')[1] }; }
      if (name === 'navigate') { await chrome.tabs.update(state.tabId, { url: input.url }); notifyOpened(input.url); await wait(2500); const p = await retryIfBlocked(input.url); return { text: '이동: ' + input.url + (p ? blockedNote(p) : '') }; }
      if (name === 'announce_procedure') {   // 이행 전에 확인한 절차를 사용자에게 알린다
        const a = cleanAnnouncement(input);
        if (!a) return { text: '처리 기관(agency), 접수 https 주소(entry_url), 단계(steps), 직접 읽은 화면 주소(checked)를 모두 적어 다시 부르세요.' };
        const summary = `확인한 절차 (${a.agency}): ` + a.steps.map((x, i) => `${i + 1}. ${x}`).join(' ');
        say({ type: 'log', e: { kind: 'say', text: summary } }); trace(summary);
        if (state.slot) await deliverToNavi({ kind: 'data', label: state.slot, data: { stage: 'announce', procedure: a } }).catch(() => {});
        return { announced: true, text: '사용자에게 절차를 알렸습니다. 승인을 기다리지 말고 알린 순서대로 진행하세요. 절차가 바뀌면 다시 알리세요.' };
      }
      if (name === 'record_procedure') {   // 접수·발급까지 성공한 절차를 나비웹에 보낸다(다음에 같은 요청을 처음부터 조사하지 않도록)
        if (!state.slot) return { text: '나비웹에서 맡긴 항목이 없어 절차를 남길 곳이 없습니다.' };
        const rec = cleanProcedure(input);
        if (!rec) return { text: '처리 기관(agency), 공공기관 시작 주소(entry_url), 단계(steps)를 모두 적어 다시 부르세요.' };
        await deliverToNavi({ kind: 'data', label: state.slot, data: { stage: 'procedure', procedure: rec } });
        return { text: '이번에 성공한 절차를 나비웹에 보냈습니다. 이어서 결과를 report_status 로 알리고 마치세요.' };
      }
      if (name === 'report_status') {
        if (!state.slot) return { text: '나비웹에서 맡긴 항목이 없어 나비웹 화면에는 표시하지 않았습니다.' };
        const st = ['sent', 'pending', 'failed'].includes(input.state) ? input.state : 'pending';
        if (st !== 'pending') state.reported = true;
        await deliverToNavi({ kind: 'status', label: state.slot, state: st, note: String(input.note || '').slice(0, 200) });
        return { text: '나비웹 화면에 알렸습니다: ' + st };
      }
      if (name === 'report_data') {   // 읽은 상품 정보를 나비웹 시장 화면으로 보낸다(값은 나비웹 쪽에서 다시 걸러서 쓴다)
        if (!state.slot) return { text: '나비웹에서 맡긴 항목이 없어 보낼 곳이 없습니다.' };
        const d = input && input.data && typeof input.data === 'object' ? input.data : null;
        if (!d || input.kind !== 'product') return { text: '보낼 상품 정보가 없습니다. kind 는 product, data 에 읽은 값을 넣으세요.' };
        await deliverToNavi({ kind: 'data', label: state.slot, data: d });
        if (d.stage === 'buyers') return { text: '구매자 후보를 나비웹 화면으로 보냈습니다. 사용자에게 묻지 말고 작업을 마치세요(메시지는 보내지 않았고, 보낼지는 사용자가 나비웹에서 정합니다).' };
        if (d.stage === 'candidates') return { text: '후보 목록을 나비웹 시장 화면으로 보냈습니다. 사용자에게 묻지 말고 작업을 마치세요(고르는 것은 나비웹 화면에서 사용자가 합니다. 구매·결제는 하지 않습니다).' };
        if (d.stage === 'core') return { text: '상품 이름과 가격을 나비웹 시장 화면에 먼저 보냈습니다. 이어서 나머지(판매자·판매자 신뢰도·AS·리뷰 평점과 건수·대표 리뷰·배송·다른 판매처 가격)를 읽어 report_data(kind: product, data.stage: detail)로 한 번 더 보내세요. 사용자에게 묻지 마세요(구매·결제는 하지 않습니다).' };
        return { text: '나비웹 시장 화면으로 상품 정보를 보냈습니다. 사용자에게 다시 묻지 말고 작업을 마치세요(구매·결제는 하지 않습니다).' };
      }
      if (name === 'pdv_get') {
        const r = await pdvCall('get', { keys: Array.isArray(input.keys) ? input.keys.slice(0, 5) : [] });
        if (!r || !r.ok) return { text: '내 데이터 금고를 읽지 못했습니다(나비웹 화면이 닫혀 있거나 금고 중계가 아직 지원하지 않습니다). 사용자에게 ask_input 으로 물으세요.' };
        const L = { name: '성명', sido: '거주지 시도', address: '주소', zip: '우편번호', phone: '전화번호', email: '이메일' }, v = r.values || {};
        const lines = Object.keys(v).filter((k) => L[k]).map((k) => `${L[k]}(${k}): ${String(v[k]).slice(0, 200)}`);
        return { text: lines.length ? lines.join('\n') : '금고에 보관된 값이 없습니다.' };
      }
      if (name === 'send_file_to_navi') {   // 받은 서류 파일을 나비웹 탭으로 보낸다(파일·주소는 AI 에게 보내지 않는다)
        if (!state.slot) return { text: '나비웹에서 맡긴 항목이 없어 파일을 보낼 곳이 없습니다.' };
        const tabUrl = (await chrome.tabs.get(state.tabId)).url || '';
        if (!(input && input.ref)) {   // ref 가 없으면 먼저 지금 열린 문서 보기 화면에서 PDF 를 직접 가져온다(정부24 문서출력 창 등)
          const ids = [state.tabId, ...(state.family || [])].filter((x, i, a) => x != null && a.indexOf(x) === i);
          try { (await chrome.tabs.query({ url: 'https://*.gov.kr/ezpdfwv/*' })).forEach((t) => { if (t.id != null && !ids.includes(t.id)) ids.push(t.id); }); } catch { /* 조회 실패 */ }
          for (const id of ids) {
            try {
              const rs = await chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, func: grabPdfInPage, args: [MAX_BYTES] });
              const hit = rs.map((r) => r && r.result).find((r) => r && r.ok);
              if (hit) {
                const nm = safeName(state.slot, 'application/pdf', '');
                await deliverToNavi({ kind: 'file', label: state.slot, name: nm, mime: 'application/pdf', b64: hit.b64 });
                await deliverToNavi({ kind: 'status', label: state.slot, state: 'pending', note: '파일을 나비웹으로 보냈습니다.' }).catch(() => {});
                return { text: `나비웹으로 보냈습니다: ${nm} (${Math.round(hit.size / 1024)}KB). 나비웹이 서류의 해당 항목에 자동으로 넣습니다. 사용자에게 서류에 넣을지 다시 묻지 말고, 이어서 남은 일이 없으면 작업을 마치세요.` };
              }
            } catch { /* 이 탭은 읽을 수 없다 — 다음 탭 */ }
          }
          // 찾지 못하면(인쇄 단추만 있는 뷰어) 지금 보이는 문서 화면을 PDF 로 만든다 — 사용자가 인쇄 창에서 "PDF 로 저장"하는 것과 같은 결과
          try {
            // 문서 보기 창은 새 창으로 열려 작업 탭(state.tabId)이 아직 목록 화면일 수 있다 — 작업 탭 묶음과 열려 있는 뷰어 탭 중에서 찾는다.
            const isViewer = (u) => /^https:\/\/[^/]*gov\.kr\/ezpdfwv\//i.test(String(u || ''));
            const cand = [];
            for (const id of ids) { try { const t = await chrome.tabs.get(id); if (isViewer(t.url)) cand.push(id); } catch { /* 닫힌 탭 */ } }
            if (!cand.length) { try { const ts = await chrome.tabs.query({ url: 'https://*.gov.kr/ezpdfwv/*' }); ts.sort((a, c) => (c.id || 0) - (a.id || 0)); ts.forEach((t) => { if (t.id != null) cand.push(t.id); }); } catch { /* 조회 실패 */ } }
            if (cand.length) {
              const tid = cand[0];
              const pr = await printTabToPdf(chrome.debugger, tid);
              if (pr.ok) {
                const nm = safeName(state.slot, 'application/pdf', '');
                await deliverToNavi({ kind: 'file', label: state.slot, name: nm, mime: 'application/pdf', b64: pr.b64 });
                await deliverToNavi({ kind: 'status', label: state.slot, state: 'pending', note: '문서 화면을 PDF 로 만들어 나비웹으로 보냈습니다.' }).catch(() => {});
                return { text: `나비웹으로 보냈습니다: ${nm} (${Math.round(pr.size / 1024)}KB, 화면을 PDF 로 만든 사본). 나비웹이 서류의 해당 항목에 자동으로 넣습니다. 사용자에게 서류에 넣을지 다시 묻지 말고, 이어서 남은 일이 없으면 작업을 마치세요.` };
              }
              return { text: pr.msg };
            }
          } catch { /* 탭 정보를 읽지 못함 — 아래 기존 방법으로 */ }
        }
        let fileUrl = '';
        if (input && input.ref) fileUrl = String((await toTab('link_href', { ref: input.ref }, false)).text || '');
        else { const p = pickDownload(await chrome.downloads.search({ orderBy: ['-startTime'], limit: 10 })); if (!p.ok) return { text: p.msg }; fileUrl = p.url; }
        let fhost = ''; try { fhost = new URL(fileUrl).hostname; } catch { return { text: '파일 주소를 읽지 못했습니다.' }; }
        const origins = [`https://${fhost}/*`];
        if (!(await chrome.permissions.contains({ origins }))) {
          if (!(await ask('permit', fhost))) return { text: `${fhost} 접근을 허용하지 않아 파일을 가져오지 못했습니다.` };
          if (!(await chrome.permissions.contains({ origins }))) return { text: `${fhost} 접근 권한을 받지 못했습니다.` };
        }
        const f = await fetchForNavi(fileUrl, tabUrl);
        if (!f.ok) { await deliverToNavi({ kind: 'status', label: state.slot, state: 'failed', note: f.msg.slice(0, 120) }).catch(() => {}); return { text: '파일을 보내지 못했습니다: ' + f.msg }; }
        await deliverToNavi({ kind: 'file', label: state.slot, name: f.name, mime: f.mime, b64: f.b64 });
        await deliverToNavi({ kind: 'status', label: state.slot, state: 'pending', note: '파일을 나비웹으로 보냈습니다.' }).catch(() => {});
        return { text: `나비웹으로 보냈습니다: ${f.name} (${Math.round(f.size / 1024)}KB). 나비웹이 서류의 해당 항목에 자동으로 넣습니다. 사용자에게 서류에 넣을지 다시 묻지 말고, 이어서 남은 일이 없으면 작업을 마치세요.` };
      }
      if (name === 'upload_attached_file') {   // 나비웹이 맡긴 파일을 이 사이트의 올리기 칸에 넣는다(파일 내용은 AI 에게 보내지 않는다)
        const a = state.attach; if (!a) return { text: '이 작업에는 나비웹이 맡긴 파일이 없습니다.' };
        trace('파일 올리기 칸에 넣는 중: ' + a.name);
        const r = await toTab('upload_attached_file', { ...(input || {}), name: a.name, mime: a.mime, b64: a.b64 });
        trace('파일 넣기 결과: ' + String(r.text || '').slice(0, 120));
        return { text: String(r.text || '파일을 넣었습니다.') };
      }
      if (name === 'wait') { await wait(Math.min(10, Number(input.seconds) || 1) * 1000); return { text: '대기 완료' }; }
      throw new Error('알 수 없는 도구: ' + name);
    },
    ask: (t) => ask('confirm', t),
    choose: async (q, o) => { await focusTab(); return choose(q, o); },
    input: async (q, l, k) => { await focusTab(); return inputAsk(q, l, k); },
    sensitive: (key) => askSensitive(key),
    handoff: async (t) => { await focusTab(); const r = await ask('handoff', handoffText(t)); return r === 'say' ? 'say' : 'done'; },
  };
}

// 받아 온 파일을 나비웹 탭으로 돌려준다(확장 자신의 화면에서 온 요청만). 3단계에서 인터넷등기소 작업이 이 함수를 부른다.
async function deliverToNavi(msg) {
  const { naviTabId } = (chrome.storage.session && await chrome.storage.session.get('naviTabId')) || {};
  if (naviTabId == null) throw new Error('나비웹 화면을 찾지 못했습니다. 나비웹에서 다시 맡겨 주세요.');
  await chrome.tabs.sendMessage(naviTabId, { type: msg.kind === 'status' ? 'status' : msg.kind === 'data' ? 'data' : msg.kind === 'ask' ? 'ask' : 'deliver', ask: msg.ask, data: msg.data, label: msg.label, name: msg.name, mime: msg.mime, b64: msg.b64, state: msg.state, note: msg.note });
}
// 기관 사이트(정부24 등)를 열었다고 나비웹 서류 화면에 알린다. 작업 하나에 한 번만.
function notifyOpened(url) {
  try {
    if (!state.slot || state.openedNotified) return;
    const h = new URL(url).hostname; if (!/^https?:/.test(url) || h === 'about:blank') return;
    state.openedNotified = true;
    deliverToNavi({ kind: 'status', label: state.slot, state: 'opened', note: h }).catch(() => {});
  } catch { /* 주소가 아니면 알리지 않는다 */ }
}

// 신청 내역 화면에서 "문서출력"을 눌러 뷰어 창을 열고 문서를 나비웹으로 보낸다(단추 찾기·누르기·창 확인·PDF 만들기·전송을 한 번에).
const VIEWER_URL = 'https://*.gov.kr/ezpdfwv/*';
async function viewerIds() { try { return new Set((await chrome.tabs.query({ url: VIEWER_URL })).map((t) => t.id)); } catch { return new Set(); } }
async function waitNewViewer(before, ms) {
  for (let t = 0; t < ms; t += 400) { await wait(400); const now = await viewerIds(); for (const id of now) if (!before.has(id)) return id; }
  return null;
}
async function openIssuedDocument(row) {
  if (!state.slot) return { text: '나비웹에서 맡긴 항목이 없어 문서를 보낼 곳이 없습니다.' };
  const pick = JSON.parse((await toTab('pick_by_text', { text: '문서출력', nth: row }, false)).text || '{}');
  if (!pick.found) return { text: `화면에서 "문서출력" 단추를 찾지 못했습니다(보이는 단추 ${pick.count || 0}개). 신청 내역(처리완료) 화면인지 확인하고, 아니면 그 화면으로 이동한 뒤 다시 부르세요.` };
  const before = await viewerIds(); let vid = null; const tried = [];
  // 1) 사람처럼 실제 마우스 입력(이동 → 누름 → 유지 → 뗌)
  const g = await debuggerClick(chrome.debugger, state.tabId, pick.x, pick.y); tried.push(g.ok ? '실제 마우스 입력' : '실제 마우스 입력(실패)');
  if (g.ok) vid = await waitNewViewer(before, 6000);
  // 2) 페이지 안 일반 클릭
  if (vid == null) { try { await toTab('click', { ref: pick.ref }, false); tried.push('일반 클릭'); vid = await waitNewViewer(before, 4000); } catch { /* 다음 방법 */ } }
  // 3) 페이지 환경(MAIN)에서 마우스 이벤트 전체 순서
  if (vid == null) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: state.tabId }, world: 'MAIN', func: () => { const e = document.querySelector('[data-navi-pick]'); if (!e) return; for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window, button: 0 })); } });
      tried.push('마우스 이벤트 전체'); vid = await waitNewViewer(before, 4000);
    } catch { /* 실패 */ }
  }
  try { await chrome.scripting.executeScript({ target: { tabId: state.tabId }, func: () => { const e = document.querySelector('[data-navi-pick]'); if (e) e.removeAttribute('data-navi-pick'); } }); } catch { /* 무시 */ }
  if (vid == null) return { text: `"문서출력"을 ${tried.join(' → ')} 순서로 눌렀지만 문서 보기 창이 열리지 않았습니다. 브라우저가 팝업을 막았을 수 있습니다(주소창 오른쪽의 팝업 차단 표시 확인). 사용자에게 알리고 report_status 로 실패를 알리세요.` };
  await wait(2500);   // 뷰어가 문서를 그릴 때까지
  let pr = null;
  try {
    const rs = await chrome.scripting.executeScript({ target: { tabId: vid, allFrames: true }, func: grabPdfInPage, args: [MAX_BYTES] });
    const hit = rs.map((r) => r && r.result).find((r) => r && r.ok);
    if (hit) pr = hit;
  } catch { /* 화면 PDF 로 */ }
  if (!pr) pr = await printTabToPdf(chrome.debugger, vid);
  if (!pr.ok) return { text: pr.msg };
  const nm = safeName(state.slot, 'application/pdf', '');
  await deliverToNavi({ kind: 'file', label: state.slot, name: nm, mime: 'application/pdf', b64: pr.b64 });
  await deliverToNavi({ kind: 'status', label: state.slot, state: 'pending', note: '발급된 문서를 나비웹으로 보냈습니다.' }).catch(() => {});
  return { text: `문서출력 → 문서 보기 창 → PDF 로 나비웹에 보냈습니다: ${nm} (${Math.round(pr.size / 1024)}KB). 나비웹이 서류의 해당 항목에 자동으로 넣습니다. 사용자에게 다시 묻지 말고 작업을 마치세요.` };
}
// 작업이 어떻게 끝났는지 나비웹에 반드시 알린다(이미 sent·failed 로 알렸거나 새 작업으로 바꾼 경우는 제외).
function reportEnd(job, st, note) {
  if (!job.slot || job.reported || job.replaced) return;
  job.reported = true;
  deliverToNavi({ kind: 'status', label: job.slot, state: st, note: String(note || '').replace(/[#*`]/g, '').slice(0, 200) }).catch(() => {});
}
async function runJob(m) {
    state = { running: true, abort: false, tabId: null, waiter: null, ov: null, inbox: [], pending: null, naviTabId: m.naviTabId == null ? null : m.naviTabId, slot: String(m.slot || '').slice(0, 120), attach: m.file && m.file.b64 ? m.file : null };
    const me = state;
    const keep = setInterval(() => { try { chrome.runtime.getPlatformInfo(); } catch { /* 살아 있음 확인용 호출 */ } }, 20000);   // 서비스 워커가 긴 대기 중에 잠들어 작업이 끊기지 않게
    try {
      const pb = m.playbook ? PLAYBOOKS[m.playbook] : null;
      const okHost = (u) => /^https:/.test(u || '') && (!pb || pb.allowedHosts.some((h) => { try { const x = new URL(u).hostname; return x === h || x.endsWith('.' + h); } catch { return false; } }));
      // 나비웹 화면 자체를 조작하지 않는다. 자유 작업은 사용자가 보고 있는 외부 사이트 탭만 쓰고, 없으면 새 탭을 연다.
      const isNavi = (u) => { try { const h = new URL(u).hostname; return h === 'naviweb.kr' || h.endsWith('.naviweb.kr') || h.endsWith('.hondi.net'); } catch { return false; } };
      // 0.7.2: 맡긴 주소(m.url)가 있으면 그 사이트와 같은 사이트의 탭만 쓴다 — 예전에는 지금 보고 있던 아무 https 탭(예: claude.ai 대화)을 대상으로 잡아 엉뚱한 화면을 조작했다.
      const SLD = /^(co|or|go|ne|re|pe|ac|hs|ms|es|sc|kg|com|net|org|gov|edu)$/;   // 0.7.5: or.kr·go.kr 같은 두 단계 도메인은 세 칸으로 본다(예전엔 seibro.or.kr 과 cont.insure.or.kr 이 같은 사이트로 잡혔다)
      const site = (u) => { try { const l = new URL(u).hostname.split('.'); return l.slice(l.length > 2 && SLD.test(l[l.length - 2]) ? -3 : -2).join('.'); } catch { return ''; } };
      const wantSite = hostAllowed(m.url) ? site(m.url) : '';
      const usable = (t) => t && /^https:/.test(t.url || '') && !isNavi(t.url) && okHost(t.url) && (!wantSite || site(t.url) === wantSite);
      let [tab] = await chrome.tabs.query({ active: true, windowId: m.windowId });
      if (!usable(tab) && pb) { const all = (await chrome.tabs.query({})).filter(usable).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0)); if (all[0]) tab = all[0]; }
      let opened = '';
      if (!usable(tab)) { opened = pb && pb.start ? pb.start : (hostAllowed(m.url) ? m.url : START_URL); tab = await chrome.tabs.create({ url: opened, active: true }); await wait(2500); }
      state.tabId = tab.id; state.rootTab = tab.id; state.family = new Set([tab.id]);
      notifyOpened(tab.url || (pb && pb.start) || m.url);
      trace('0.7.7 작업 시작: ' + (tab.url || '새 탭') + (state.attach ? ' · 맡긴 파일 ' + state.attach.name : ''));
      await overlay('busy', '');
      if (opened) await retryIfBlocked(opened);
      say({ type: 'log', e: { kind: 'say', text: `대상 탭: ${tab.title || '(제목 없음)'} (${tab.url || tab.pendingUrl || ''})` } });
      const goal = pb ? `${m.goal}\n(절차: ${pb.title})` : m.goal;
      const res = await runAgent({ goal, playbook: pb, host: await host(pb) });
      say({ type: 'done', res });
      if (res && res.done) reportEnd(me, 'ended', String(res.text || '작업을 마쳤습니다.'));
      else if (res && res.reason === 'aborted') reportEnd(me, 'ended', '작업이 중단됐습니다.');
      else reportEnd(me, 'failed', res && res.reason === 'max_steps' ? '단계 한도 안에 작업을 끝내지 못했습니다.' : '작업을 끝내지 못했습니다.');
      if (res && res.done) await overlay('done', String(res.text || '작업을 마쳤습니다.').replace(/[#*`]/g, '').slice(0, 300));
      else await overlay(res && res.reason === 'aborted' ? 'off' : 'error', '작업을 끝내지 못했습니다. 나비웹 화면에서 다시 맡겨 주세요.');
    } catch (e) { trace('오류: ' + e.message); reportEnd(me, 'failed', e.message); say({ type: 'error', text: e.message }); await overlay('error', e.message); }
    webAskClose(); clearInterval(keep); me.running = false;   // 새 작업이 이미 state 를 바꿨다면 그 작업의 표시는 건드리지 않는다
  }
// 설치·업데이트·브라우저 시작 때 이미 열려 있는 나비웹 탭에도 다리(bridge.js)를 바로 넣는다.
// 콘텐츠 스크립트는 "페이지를 새로 열 때"만 들어가므로, 이게 없으면 설치 직후 열려 있던 탭은 새로고침하기 전까지 도우미를 못 본다(2026-11-08).
const NAVI_TABS = ['https://naviweb.kr/*', 'https://*.naviweb.kr/*', 'https://*.hondi.net/*'];
async function injectBridgeIntoOpenTabs() {
  let tabs = [];
  try { tabs = await chrome.tabs.query({ url: NAVI_TABS }); } catch { return 0; }
  let n = 0;
  for (const t of tabs) {
    try { await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['bridge.js'] }); n++; } catch { /* 닫히는 중이거나 주입할 수 없는 탭 */ }
  }
  return n;
}
// 처음 설치한 직후(2026-11-12): chrome://extensions·웹 스토어 화면에 남아 있지 말고 나비웹(naviweb.kr) 탭을 앞으로 보여 준다.
// 열려 있는 나비웹 탭이 있으면 그 탭을, 없으면 naviweb.kr 을 새로 연다. "설치되었습니다" 안내는 나비웹 화면이 한 번만 보이도록 welcome 표시를 남긴다(info 응답이 한 번 전하고 지운다).
async function showNaviwebAfterInstall() {
  try { await chrome.storage.local.set({ welcomePending: Date.now() }); } catch { /* 저장 불가 */ }
  let tab = null;
  try {
    const tabs = await chrome.tabs.query({ url: ['https://naviweb.kr/*', 'https://*.naviweb.kr/*'] });
    tab = tabs.find(t => t.active) || tabs[0] || null;
  } catch { /* 탭 목록을 못 읽으면 새로 연다 */ }
  try {
    if (tab) { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); }
    else await chrome.tabs.create({ url: 'https://naviweb.kr/', active: true });
  } catch { /* 창을 앞으로 못 가져와도 설치 자체에는 영향 없다 */ }
}
chrome.runtime.onInstalled.addListener(async (d) => {
  await injectBridgeIntoOpenTabs();
  if (d && d.reason === 'install') showNaviwebAfterInstall();
});
chrome.runtime.onStartup.addListener(() => { injectBridgeIntoOpenTabs(); });
chrome.runtime.onMessage.addListener((m, sender, send) => {
  if (m && m.type === 'deliver-file' && sender.id === chrome.runtime.id && !sender.tab) { deliverToNavi(m).then(() => send({ ok: true }), (e) => send({ ok: false, error: e.message })); return true; }
  if (m && m.type === 'info') {
    const base = { version: chrome.runtime.getManifest().version, playbooks: Object.entries(PLAYBOOKS).map(([id, p]) => ({ id, title: p.title })) };
    // 설치 직후 첫 확인에서만 welcome:true 를 알리고 바로 지운다(안내 문구는 1회성).
    const fromNaviTab = (() => { try { const h = new URL(sender.url || sender.tab?.url || '').hostname; return h === 'naviweb.kr' || h.endsWith('.naviweb.kr'); } catch { return false; } })();
    if (!fromNaviTab) { send(base); return; }
    chrome.storage.local.get('welcomePending').then(async (r) => {
      const w = !!(r && r.welcomePending);
      if (w) { try { await chrome.storage.local.remove('welcomePending'); } catch { /* 다음에 다시 */ } }
      send(w ? { ...base, welcome: true } : base);
    }, () => send(base));
    return true;
  }
  if (m && m.type === 'queue') {
    const j = m.job || {};
    if (j.playbook && !PLAYBOOKS[j.playbook]) { send({ ok: false, error: '알 수 없는 절차' }); return; }
    // 나비웹 로그인 토큰은 나비웹 화면(다리 스크립트)에서 온 것만 받는다.
    let fromNavi = false; try { const h = new URL(sender.url || sender.tab?.url || '').hostname; fromNavi = h === 'naviweb.kr' || h.endsWith('.naviweb.kr') || h.endsWith('.hondi.net'); } catch { /* 아님 */ }
    if (fromNavi && typeof j.token === 'string' && j.token && chrome.storage.session) chrome.storage.session.set({ userToken: j.token.slice(0, 4000) });
    if (fromNavi && sender.tab && sender.tab.id != null && chrome.storage.session) chrome.storage.session.set({ naviTabId: sender.tab.id });   // 받아 온 파일을 돌려줄 나비웹 탭
    // 대화창의 답과 중단은 그 작업을 맡긴 바로 그 나비웹 탭에서 온 것만 받는다.
    if (j.answer || j.stop) {
      let top = false; try { const h = new URL(sender.url || sender.tab?.url || '').hostname; top = h === 'naviweb.kr' || h.endsWith('.naviweb.kr'); } catch { /* 아님 */ }
      const mineJob = top && sender.tab && sender.tab.id === state.naviTabId && state.running && !!state.slot && state.slot === String(j.slot || '').slice(0, 120);
      if (!mineJob) { send({ ok: false }); return; }
      if (j.stop) { send({ ok: true }); stopCurrent(); return; }
      send({ ok: answerFromWeb(j.answer) });
      return;
    }
    // 이미 시작한 작업에 나중에 알려 주는 정보(예: 로그인하는 동안 사용자에게 물어 얻은 법인 이름)
    if (j.update) {
      if (fromNavi && state.running && state.slot && state.slot === String(j.slot || '').slice(0, 120) && typeof j.text === 'string' && j.text.trim()) {
        state.inbox.push(j.text.trim().slice(0, 1000));
        const p = state.pending, t = j.text.trim();
        if (p && state.waiter && p.mode === 'handoff') { const w = state.waiter; state.waiter = null; w(true, '__say'); }   // 직접 처리를 기다리던 중이면 말로 깨워 AI 가 판단하게 한다
        else if (p && p.mode === 'choice' && p.options.includes(t)) answerFromWeb({ aid: p.aid, ok: true, value: t });
        else sendWebAsk();   // 다른 질문을 기다리는 중이면 그 질문을 대화창에 다시 보여 준다
        send({ ok: true, waiting: !!state.pending });
      } else send({ ok: false });
      return;
    }
    // 나비웹에서 맡기면 바로 시작한다(도구 모음 아이콘·옆 창을 열 필요 없음). 로그인·인증서·결제는 작업 탭의 안내에 따라 사용자가 직접 한다.
    if (j.autostart && fromNavi && sender.tab && (j.goal || j.playbook)) {
      // 사용자가 다시 맡기면 하던 작업(예: 닫힌 정부24 탭을 기다리던 작업)을 끝내고 새로 시작한다 — 예전에는 '이미 진행 중'으로 아무 일도 안 했다.
      const pb = j.playbook ? PLAYBOOKS[j.playbook] : null, winId = sender.tab.windowId;
      send({ ok: true });   // 0.7.6: 접수 응답을 먼저 보낸다 — 하던 작업을 끝내느라 최대 4초 걸리면 나비웹의 3초 대기가 끝나 "맡기지 못했어요"로 잘못 보였다
      (async () => {
        await stopCurrent('replaced');
        runJob({ url: String(j.url || ''), playbook: j.playbook || '', goal: String(j.goal || (pb && pb.title) || '').slice(0, 2000), slot: String(j.slot || '').slice(0, 120), windowId: winId, file: j.file || null, naviTabId: sender.tab.id });
      })();
      return true;
    }
    chrome.storage.local.set({ pending: { playbook: j.playbook || '', goal: j.goal || '', title: j.title || '', slot: String(j.slot || '').slice(0, 120), at: Date.now() } })
      .then(() => { chrome.action.setBadgeText({ text: '1' }); chrome.action.setBadgeBackgroundColor({ color: '#2f5bd8' }); send({ ok: true }); });
    return true;
  }
  const mine = sender.id === chrome.runtime.id && (!sender.tab || sender.tab.id === state.tabId || famHas(sender.tab.id));
  if (m.type === 'pdv-result' && sender.tab && pdvWait.has(m.rid)) { const f = pdvWait.get(m.rid); pdvWait.delete(m.rid); f(m); return; }
  if (m.type === 'reply' && state.waiter && mine) { const w = state.waiter; state.waiter = null; w(m.ok !== false, m.value, m.manual); }
  if (m.type === 'say' && mine && state.running && typeof m.text === 'string' && m.text.trim()) {
    const txt = m.text.trim().slice(0, 500);
    state.inbox.push('[사용자 메시지] ' + txt); say({ type: 'prompt', kind: 'saved', text: '사용자: ' + txt });
    if (state.waiter && state.ov && state.ov.mode === 'handoff') { const w = state.waiter; state.waiter = null; w(true, '__say'); }   // 직접 입력을 기다리던 중이면 메시지로 깨워 판단하게 한다
  }
  if (m.type === 'stop' && mine) { state.abort = true; if (state.waiter) { state.waiter(false); state.waiter = null; } }
  if (m.type === 'start' && !state.running) runJob(m);
  send && send({ ok: true });
});
