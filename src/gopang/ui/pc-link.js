/**
 * ui/pc-link.js — 폰 입력창을 PC 대화창으로 쓰기 (2026-12-05, 주피터 지시: "폰과 PC의 대화창을 동기화하여,
 * 폰으로 지시한 사항이 PC에서 실행되도록". 동기화를 시작한 뒤에는 폰이 PC의 대화창으로 기능한다.)
 *
 * 규칙
 *  - 전화번호 로그인(쿠키 hondi_pvt)이 살아 있고 PC(나비웹 데스크톱)가 켜져 있으면, 폰 입력창의 글은 PC 로 보낸다.
 *    PC 가 꺼져 있으면 평소처럼 폰의 AI 비서가 처리한다(밀어 두었다가 나중에 실행하지 않는다).
 *  - 로그인·결제·제출·발급 같은 확인 단계는 PC 가 멈추고 폰에 승인 카드를 보낸다. 승인은 폰에서 한다.
 *  - 실제 동기화 로직은 mail 저장소의 chat-sync.js(PC 와 같은 파일)를 불러 쓴다.
 */
const SCRIPT = 'https://mail.naviweb.kr/chat-sync.js?v=20261206b';

function readCookie(name) {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}
/** 전화번호 로그인 토큰(테스트 토큰 tid- 와 만료된 것은 제외). */
export function pvtToken() {
  const t = readCookie('hondi_pvt'), e = Number(readCookie('hondi_pvt_exp') || 0);
  return t && !t.startsWith('tid-') && e && Date.now() < e - 30000 ? t : null;
}

let CS = null, ui = null;
const cards = new Map();   // 지시 id → 말풍선
const sentTexts = new Set();   // 폰이 PC 로 보낸 글(PC 기록에서 되돌아온 같은 글을 다시 보이지 않으려고)

/** 폰 화면의 PC 대화를 비운다 — PC 가 대화를 새로 시작했을 때, 그리고 패널을 닫을 때(화면은 깨끗하게, 맥락은 그대로). */
export function resetView() { cards.clear(); sentTexts.clear(); }

function loadScript() {
  return new Promise((res, rej) => {
    if (window.ChatSync) return res(window.ChatSync);
    const s = document.createElement('script');
    s.src = SCRIPT; s.onload = () => res(window.ChatSync); s.onerror = () => rej(new Error('chat-sync.js 로드 실패'));
    document.head.appendChild(s);
  });
}

const clean = (t) => (window.NaviClean ? window.NaviClean.clean(t) : String(t == null ? '' : t));
function cardText(c) {
  const lab = CS.labelOf(c) || c.status;
  const head = `💻 ${lab}`;
  if (c.status === 'done') return head + (c.result ? `\n${clean(c.result)}` : '');
  if (c.status === 'failed') return head + (c.error ? `\n${clean(c.error)}` : '');
  return head;
}

function renderCard(c) {
  let b = cards.get(c.id);
  if (!b) { b = ui.append('ai', ''); if (!b) return; b.dataset.pcCmd = c.id; cards.set(c.id, b); }
  b.textContent = cardText(c);
  const ap = c.approval;
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap';
  const btn = (label, fn, primary) => {
    const x = document.createElement('button');
    x.type = 'button'; x.textContent = label;
    x.style.cssText = 'padding:6px 14px;border-radius:8px;border:1px solid #1A73E8;font:inherit;cursor:pointer;' + (primary ? 'background:#1A73E8;color:#fff' : 'background:#fff;color:#1A73E8');
    x.onclick = () => { row.querySelectorAll('button').forEach((y) => { y.disabled = true; }); fn().catch((e) => ui.toast(e.message || '처리하지 못했습니다')); };
    return x;
  };
  if (c.status === 'waiting_approval' && ap) {
    const d = document.createElement('div');
    d.style.cssText = 'margin-top:6px;font-weight:600';
    d.textContent = ap.title || '확인이 필요합니다';
    b.appendChild(d);
    if (ap.detail) { const p = document.createElement('div'); p.textContent = ap.detail; b.appendChild(p); }
    row.appendChild(btn('승인', () => CS.decide(c.id, ap.id, 'approve'), true));
    row.appendChild(btn('거절', () => CS.decide(c.id, ap.id, 'reject')));
    b.appendChild(row);
  } else if (CS.isActive(c)) {
    row.appendChild(btn('취소', () => CS.cancel(c.id)));
    b.appendChild(row);
  }
  ui.scroll();
}

/** 사진을 긴 변 maxSide 이하 JPEG 로 줄여 base64 문자열(머리글 없음)을 돌려준다. 상한(maxB64)을 넘으면 화질·크기를 더 낮춘다. */
export async function shrinkPhoto(file, maxSide = 1280, maxB64 = 600000) {
  const bmp = await createImageBitmap(file);
  let side = maxSide, q = 0.78;
  for (let i = 0; i < 6; i++) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q), b64 = url.slice(url.indexOf(',') + 1);
    if (b64.length <= maxB64) { try { bmp.close(); } catch (e) { /* 무시 */ } return b64; }
    side = Math.round(side * 0.8); q = Math.max(0.5, q - 0.08);
  }
  throw new Error('사진을 충분히 줄이지 못했습니다');
}
const photoCards = new Map();   // 사진 요청 id → 카드
/** PC 대화창이 폰 카메라로 사진을 요청하면 폰에 카드를 띄운다. 촬영·전송은 사용자가 단추를 눌러야만 한다. */
function renderPhotoReqs(asked) {
  const ids = new Set(asked.map((p) => p.id));
  for (const [id, b] of photoCards) if (!ids.has(id)) { if (!b.dataset.done) b.remove(); photoCards.delete(id); }
  asked.forEach((p) => {
    if (photoCards.has(p.id)) return;
    const b = ui.append('ai', ''); if (!b) return; photoCards.set(p.id, b);
    b.textContent = '💻 PC 대화창이 사진을 요청했습니다.' + (p.note ? ` (${p.note})` : '') + '\n사진은 PC 대화창으로만 전달되고, 10분 안에 서버에서 지워집니다. 찍기 전에 사진에 다른 사람 얼굴·주민번호 등이 나오지 않게 해 주세요.';
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap';
    const done = (t) => { b.dataset.done = '1'; b.textContent = t; };
    const mk = (label, primary, fn) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = label;
      x.style.cssText = 'padding:6px 14px;border-radius:8px;border:1px solid #1A73E8;font:inherit;cursor:pointer;' + (primary ? 'background:#1A73E8;color:#fff' : 'background:#fff;color:#1A73E8'); x.onclick = fn; row.appendChild(x); return x; };
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment'); inp.style.display = 'none';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      row.querySelectorAll('button').forEach((y) => { y.disabled = true; });
      try { const data = await shrinkPhoto(f); await CS.photoPut(p.id, 'image/jpeg', data); done('📷 사진을 PC 대화창으로 보냈습니다.'); }
      catch (e) { ui.toast((e && e.message) || '사진을 보내지 못했습니다'); row.querySelectorAll('button').forEach((y) => { y.disabled = false; }); }
    };
    mk('📷 촬영해서 보내기', true, () => inp.click());
    mk('거절', false, () => { CS.photoCancel(p.id).then(() => done('사진 요청을 거절했습니다.'), () => {}); });
    b.appendChild(row); b.appendChild(inp); ui.scroll();
  });
}

/**
 * @param {{append:(role:string,text:string)=>HTMLElement, scroll:()=>void, toast:(t:string)=>void}} host
 */
export async function initPcLink(host) {
  if (CS || !pvtToken()) return false;
  if (window.parent !== window) return false;   // PC 화면 안에 끼워 넣은 대화창(iframe)은 PC 쪽이다 — 스스로 폰이 되어 지시를 PC 로 되돌려 보내지 않는다
  ui = host;
  try { CS = await loadScript(); } catch (e) { console.warn('[PC연결]', e.message); return false; }
  CS.start({
    kind: 'phone', label: '내 폰', getToken: pvtToken, app: (() => { try { return sessionStorage.getItem('nv_store_app') === '1' ? 'android' : ''; } catch (e) { return ''; } })(),   // 안드로이드 앱 안이면 계정에 "앱 설치됨"을 알린다(설치 배너를 걷는다)
    host: {
      render: (cmds) => cmds.slice().reverse().forEach((c) => { if (cards.has(c.id) || CS.isActive(c)) renderCard(c); }),
      // PC 대화창에서 나온 PC 쪽 답변을 이어 보여 준다(폰이 올린 지시의 사용자 말풍선은 이미 폰에 있다)
      // PC 대화창에서 PC 로 직접 입력한 대화(사용자 글·AI 답)도 이어 보여 준다. 폰이 보낸 지시와 그 답은 이미 폰에 있으므로 건너뛴다.
      onLog: (entries) => entries.forEach((e) => {
        const t = String(e.text || '').trim(); if (!t || e.cmd) return;
        if (e.role === 'user') { if (!sentTexts.has(t) && ![...CS.cmds()].some((c) => String(c.text || '').trim() === t)) host.append('user', `${e.label || '💻 PC'}: ${clean(t)}`); return; }
        const dup = [...CS.cmds()].some((c) => c.result && (c.result.includes(t) || t.includes(c.result)));
        if (!dup) host.append('ai', `${e.label || '💻 PC'}: ${clean(t)}`);
      }),
      onPc: () => {},
      // PC 화면이 새로 시작되면(새로 고침 등) 폰 화면의 PC 대화도 함께 비운다. 폰 AI 의 맥락(_panelHistory)은 건드리지 않는다.
      onReset: () => { resetView(); try { ui.reset(); } catch {} },
    },
  });
  CS.onPhotoReq(renderPhotoReqs);
  return true;
}

/** 폰 입력을 PC 로 보낼 수 있는지(로그인 + PC 켜짐). */
export function pcLinked() { return !!(CS && pvtToken() && CS.pcOnline()); }

/** 글을 PC 로 보낸다. 성공하면 true, PC 가 꺼져 있는 등 못 보내면 false(폰 AI 가 이어서 처리). */
export async function sendToPc(text) {
  if (!pcLinked()) return false;
  try { sentTexts.add(String(text).trim()); const c = await CS.sendToPc(text); renderCard(c); return true; }
  catch (e) { if (!/PC_OFFLINE/.test(String(e && e.message))) ui.toast('PC 로 보내지 못했습니다'); return false; }
}
