// 페이지 안에서 도구를 실행한다. 요소는 ref_N 으로만 가리킨다(좌표 클릭을 쓰지 않는다).
(() => {
  if (window.__naviAgentV === 8) return;
  const refs = new Map(); let seq = 0;
  const SEL = 'a,button,input,select,textarea,label,area,img[alt],[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[tabindex],[onclick]';
  const PTR = 'span,div,li,td,img,i';
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const nameOf = (el) => clean(el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || el.placeholder || el.title || el.alt
    || (el.tagName === 'INPUT' && /button|submit/.test(el.type) ? el.value : '') || el.innerText || el.textContent || (el.querySelector && el.querySelector('img') && (el.querySelector('img').alt || el.querySelector('img').title)) || el.getAttribute('value') || el.name || el.id).slice(0, 80);
  // 이름표(aria-label·title)와 눈에 보이는 글자가 다른 단추가 많다(예: aria-label="새 창 열림" + 보이는 글자 "문서출력"). 둘 다 찾는 데 쓴다.
  const textsOf = (el) => [el.getAttribute && el.getAttribute('aria-label'), el.title, el.innerText, el.textContent, el.tagName === 'INPUT' ? el.value : ''].map(clean).filter(Boolean);
  const kind = (el) => el.tagName === 'INPUT' ? `input[${el.type}]` : el.tagName === 'SELECT' ? 'select' : (el.getAttribute('role') || el.tagName.toLowerCase());
  function refOf(el) { for (const [k, v] of refs) if (v === el) return k; const k = 'ref_' + (++seq); refs.set(k, el); return k; }
  // fill_pdv 로 채운 칸과 생년월일·주민번호 성격의 칸은 값을 AI 에게 보여 주지 않는다(2026-12-05)
  const masked = new WeakSet();
  const SENSITIVE_FIELD = /birth|bday|생년|jumin|rrn|주민|resident|ssn/i;
  const isMasked = (el) => masked.has(el) || SENSITIVE_FIELD.test(`${el.name || ''} ${el.id || ''} ${el.autocomplete || ''}`);
  function describe(el) {
    return { tag: el.tagName.toLowerCase(), type: el.type || '', name: el.name || el.id || '', label: nameOf(el), text: nameOf(el), autocomplete: el.autocomplete || '', host: location.hostname };
  }
  function candidates(root) {
    const base = root || document;
    const set = new Set(base.querySelectorAll(SEL));
    for (const el of base.querySelectorAll(PTR)) {
      if (set.has(el) || el.closest('a,button,[onclick]')) continue;
      if ((el.innerText || '').length > 30 && el.tagName !== 'IMG') continue;
      try { if (getComputedStyle(el).cursor === 'pointer') set.add(el); } catch (e) { /* skip */ }
    }
    return [...set];
  }
  // 화면 가운데를 덮은 팝업(고정 위치 + 큰 크기)이 있으면 그 문구 앞부분을 돌려준다. 없으면 ''.
  function overlayText() {
    try {
      let el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      for (let i = 0; el && el !== document.body && el !== document.documentElement && i < 30; i++, el = el.parentElement) {
        const cs = getComputedStyle(el);
        if ((cs.position === 'fixed' || el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true') && el.offsetWidth >= innerWidth * 0.3 && el.offsetHeight >= innerHeight * 0.2) return clean(el.innerText).slice(0, 80);
      }
    } catch (e) { /* skip */ }
    return '';
  }
  // 화면 안 팝업(레이어·대화상자) 안의 닫기 후보. 입력칸이 있는 창(검색·신청·로그인)과 필요한 창(인증·결제·주소 검색·서류 보기)은 건너뛴다.
  const POP_NAME = /pop|layer|modal|dialog|lightbox|banner|notice/i;
  const KEEP_BOX = /로그인|log.?in|본인\s*(인증|확인)|인증서|간편\s*인증|결제|납부|주소\s*(검색|찾기)|우편번호|문서\s*(보기|출력)|미리\s*보기|인쇄/i;
  const NEEDS_USER = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=image]):not([type=hidden]),select,textarea';
  function popupBoxOf(el) {
    let box = null;
    for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p), named = POP_NAME.test(`${p.id} ${typeof p.className === 'string' ? p.className : ''}`);
      if (p.getAttribute('role') === 'dialog' || p.getAttribute('aria-modal') === 'true' || p.tagName === 'DIALOG' || cs.position === 'fixed' || (named && cs.position === 'absolute')) box = p;
    }
    return box;
  }
  function closeCandidates() {
    const out = [];
    const set = new Set(candidates());
    for (const el of document.querySelectorAll('[class*=close i],[id*=close i]')) set.add(el);
    for (const el of set) {
      if (!visible(el)) continue;
      const box = popupBoxOf(el);
      if (!box) continue;
      if ([...box.querySelectorAll(NEEDS_USER)].some(visible)) continue;
      const head = [box.getAttribute('aria-label'), box.title, ...[...box.querySelectorAll('h1,h2,h3,h4,strong,[class*=tit i]')].slice(0, 3).map((h) => h.innerText), clean(box.innerText).slice(0, 30)].map(clean).join(' ');
      if (KEEP_BOX.test(head)) continue;
      let name = nameOf(el);
      if ((!name || name === el.id) && /(^|[-_\s])(btn[-_]?)?close([-_\s]?btn)?($|[-_\s])/i.test(`${el.id} ${typeof el.className === 'string' ? el.className : ''}`)) name = '닫기';
      out.push({ ref: refOf(el), text: name, name: el.name || el.id || '', label: name });
    }
    return out;
  }
  function list(filter, root) {
    const vh = window.innerHeight; const inView = []; const rest = [];
    for (const el of candidates(root)) {
      if (!visible(el)) continue;
      const n = nameOf(el);
      if (filter && !(n.toLowerCase().includes(filter) || textsOf(el).some((t) => t.toLowerCase().includes(filter)) || (el.name || '').toLowerCase().includes(filter) || (el.id || '').toLowerCase().includes(filter))) continue;
      const r = el.getBoundingClientRect();
      (r.bottom > 0 && r.top < vh ? inView : rest).push([el, n]);
    }
    const out = []; let chars = 0; let skipped = 0;
    for (const [el, n] of [...inView, ...rest]) {
      let line = `${refOf(el)} ${kind(el)} "${n}"`; { const vt = clean(el.innerText).slice(0, 40); if (vt && vt !== n) line += ` 글자="${vt}"`; }
      if (el.tagName === 'INPUT' && /checkbox|radio/.test(el.type)) line += el.checked ? ' [선택됨]' : ' [해제]';
      else if (el.tagName === 'SELECT') line += ` 값="${clean(el.options[el.selectedIndex] && el.options[el.selectedIndex].text)}" 옵션=[${[...el.options].slice(0, 40).map((o) => clean(o.text)).join(' | ')}]`;
      else if (el.tagName === 'INPUT' && el.type !== 'password' && el.value && !/button|submit|radio|checkbox/.test(el.type)) line += isMasked(el) ? ' 값=(입력됨, 내용은 가림)' : ` 값="${clean(el.value).slice(0, 60)}"`;
      if (el.id) line += ` #${el.id}`;
      const tr = el.closest && el.closest('tr'); if (tr && /checkbox|radio|button|submit/.test(el.type || el.tagName.toLowerCase() === 'a' && 'button')) line += ` 행="${clean(tr.innerText).slice(0, 140)}"`;
      if (chars + line.length > 9000) { skipped++; continue; }
      out.push(line); chars += line.length + 1;
    }
    if (skipped) out.push(`… 화면 아래쪽 ${skipped}개 생략. scroll 하거나 find 로 좁혀 찾으세요.`);
    return out.join('\n') || '(보이는 요소 없음)';
  }
  const need = (ref) => { const el = refs.get(ref); if (!el || !el.isConnected) throw new Error('ref 가 만료되었습니다. read_page 를 다시 호출하세요.'); return el; };
  function setValue(el, v) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    d && d.set ? d.set.call(el, v) : (el.value = v);
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const run = {
    close_candidates: () => JSON.stringify(closeCandidates()),
    read_page: () => { const ov = overlayText(); return `URL: ${location.href}\n제목: ${document.title}\n` + (ov ? `⚠ 화면 위에 팝업이 떠 있어 뒤쪽 화면이 가려져 있을 수 있습니다: "${ov}"\n` : '') + list(); },
    form_controls: ({ ref }) => { const el = need(ref); let box = el.closest('form') || el.parentElement;
      for (let i = 0; i < 8 && box && !(box.querySelectorAll(SEL).length >= 6 && box.querySelector('a.btn,button,input[type=button],input[type=submit],input[type=image],[id*=search],[id*=btn]')); i++) box = box.parentElement;
      return `입력칸 ${nameOf(el)} 주변 요소(화면 위쪽 메뉴·통합검색은 제외):\n` + list('', box || document); },
    find: ({ query }) => list(clean(query).toLowerCase().replace(/(버튼|입력칸|링크)$/, '').trim()),
    click: ({ ref }) => { const el = need(ref); el.scrollIntoView({ block: 'center' });
      const a = el.closest && el.closest('a[href]');
      if (a && /^\s*javascript:/i.test(a.getAttribute('href') || '')) { a.setAttribute('data-navi-click', '1'); return `@@MAIN@@클릭: ${nameOf(el)}`; }
      el.click(); return `클릭: ${nameOf(el)}`; },
    pick_by_text: ({ text, nth }) => {   // 글자(보이는 글자·aria-label·title·value)에 text 가 들어 있는 보이는 요소 중 가장 안쪽 것의 n 번째(위에서 아래 순)를 찾아 ref·좌표·행 글자를 돌려준다
      const want = clean(text);
      let els = candidates().filter((el) => visible(el) && textsOf(el).some((t) => t.length <= want.length + 12 && t.includes(want)));
      els = els.filter((el) => !els.some((o) => o !== el && el.contains(o)));   // 안쪽 요소만(바깥 감싸개 제외)
      els.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      const el = els[Math.max(0, Number(nth) || 0)];
      if (!el) return JSON.stringify({ found: false, count: els.length });
      el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(), tr = el.closest && el.closest('tr');
      el.setAttribute('data-navi-pick', '1');
      return JSON.stringify({ found: true, count: els.length, ref: refOf(el), x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), row: tr ? clean(tr.innerText).slice(0, 140) : '' });
    },
    rect: ({ ref }) => { const el = need(ref); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();   // 실제 마우스 입력용 좌표(화면 기준 가운데 점)
      return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) }); },
    type: ({ ref, text, submit, secret }) => { const el = need(ref); el.scrollIntoView({ block: 'center' }); el.focus(); setValue(el, String(text)); if (secret) masked.add(el);
      if (submit) { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true })); el.form && el.form.requestSubmit && el.form.requestSubmit(); }
      return `입력 완료: ${nameOf(el)}`; },
    select_option: ({ ref, option }) => { const el = need(ref); const o = [...el.options].find((x) => clean(x.text) === clean(option)) || [...el.options].find((x) => clean(x.text).includes(clean(option)));
      if (!o) throw new Error('옵션을 찾지 못했습니다: ' + option); el.value = o.value; el.dispatchEvent(new Event('change', { bubbles: true })); return `선택: ${clean(o.text)}`; },
    // 나비웹이 넘긴 파일을 파일 올리기 칸에 넣는다(0.7). 사람이 파일을 고른 것과 같게 input.files 를 채우고 input·change 이벤트를 낸다.
    upload_attached_file: ({ ref, name, mime, b64 }) => {
      let el = ref ? refs.get(ref) : null;
      if (el && !(el.tagName === 'INPUT' && el.type === 'file')) el = (el.tagName === 'LABEL' && el.control && el.control.type === 'file') ? el.control : (el.closest('form,div') || document).querySelector('input[type=file]');
      if (!el) { const all = [...document.querySelectorAll('input[type=file]')]; if (all.length === 1) el = all[0]; else throw new Error(all.length ? '파일 칸이 여러 개입니다. read_page 로 ref 를 정해 다시 부르세요.' : '이 화면에 파일 올리기 칸이 없습니다. 올리기 화면으로 먼저 이동하세요.'); }
      if (!b64) throw new Error('올릴 파일이 없습니다.');
      const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const dt = new DataTransfer(); dt.items.add(new File([u8], String(name || '서류'), { type: String(mime || 'application/octet-stream') }));
      el.files = dt.files; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      return `파일을 올리기 칸에 넣었습니다: ${name} (${Math.round(u8.length / 1024)}KB). 화면에 파일 이름이 보이는지 read_page 로 확인한 뒤 사용자 확인을 거쳐 올리기·제출 단추를 누르세요.`;
    },
    scroll: ({ direction, amount }) => { window.scrollBy(0, (direction === 'up' ? -1 : 1) * (Number(amount) || 3) * 200); return '스크롤'; },
    get_text: () => clean(document.body.innerText).slice(0, 6000),
    // 내려받기 링크의 주소는 확장(배경)만 받는다. AI 에게는 돌려주지 않는다(주소에 세션 값이 들어 있을 수 있다).
    link_href: ({ ref }) => { const el = need(ref); const a = el.closest && el.closest('a[href]'); if (!a) throw new Error('링크 요소가 아닙니다.'); return a.href; },
  };
  // ── 도우미 커서: 클릭·입력 직전에 가상 마우스 포인터가 대상으로 움직이고, 대상에 테두리가 잠깐 켜진다(Claude in Chrome 처럼 무엇을 하는지 보이게). ──
  // 페이지와 섞이지 않게 닫힌 shadow DOM 에 그리고, 마우스 이벤트는 받지 않는다. 움직임 줄이기 설정이면 이동 없이 테두리만 켠다.
  let curHost = null, curRoot = null, curEl = null, curX = 0, curY = 0, curTimer = null;
  const curReduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };
  function curEnsure() {
    if (curHost && curHost.isConnected) return;
    curHost = document.createElement('div'); curHost.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483646;pointer-events:none';
    curRoot = curHost.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = '.tg{position:absolute;left:22px;top:20px;padding:1px 6px;border-radius:8px;background:#2f5bd8;color:#fff;font:600 11px/16px system-ui,sans-serif;white-space:nowrap}.p{position:fixed;left:0;top:0;width:28px;height:28px;pointer-events:none;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35));transition:opacity .4s}.ring{position:fixed;border:2px solid #2f5bd8;border-radius:6px;box-shadow:0 0 0 3px rgba(47,91,216,.25);pointer-events:none}.rip{position:fixed;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;background:rgba(47,91,216,.35);border:2px solid #2f5bd8;pointer-events:none}';
    curEl = document.createElement('div'); curEl.className = 'p'; curEl.style.opacity = '0';
    const NS = 'http://www.w3.org/2000/svg', sv = document.createElementNS(NS, 'svg'), pa = document.createElementNS(NS, 'path');   // innerHTML 은 Trusted Types 를 쓰는 사이트에서 막히므로 직접 만든다
    sv.setAttribute('viewBox', '0 0 24 24'); sv.setAttribute('width', '28'); sv.setAttribute('height', '28');
    pa.setAttribute('d', 'M3 2l7.5 19 2.6-7.9L21 10.5z'); pa.setAttribute('fill', '#2f5bd8'); pa.setAttribute('stroke', '#fff'); pa.setAttribute('stroke-width', '1.6'); pa.setAttribute('stroke-linejoin', 'round');
    sv.appendChild(pa); curEl.appendChild(sv);
    const tag = document.createElement('span'); tag.className = 'tg'; tag.textContent = '도우미'; curEl.appendChild(tag);
    curRoot.append(st, curEl); document.documentElement.appendChild(curHost);
    curX = Math.round(innerWidth * 0.55); curY = Math.round(innerHeight * 0.35); curEl.style.transform = `translate(${curX}px,${curY}px)`;
  }
  let curBusy = false, curGliding = false, curWan = null, curSuppressed = false;   // curSuppressed: 팝업이 떠 있을 때 메인 창 커서를 숨김
  function curHide() { clearTimeout(curTimer); curBusy = false; clearTimeout(curWan); curWan = null; if (curEl) curEl.style.opacity = '0'; }
  // 도우미가 작업하는 동안에는 클릭·입력 사이에도 커서를 계속 보인다(생각하는 시간에 사라져 안 보인다는 지적). 끝나거나 사용자 차례가 되면 숨긴다.
  function curShow() { try { if (curSuppressed) return; curEnsure(); curBusy = true; clearTimeout(curTimer); curEl.style.opacity = '1'; if (!curWan) curWander(); } catch (e) { /* 부가 기능 */ } }
  // 생각하는 동안에도 커서가 화면 위를 천천히 오가며 "작업 중"임을 보인다(대상으로 갈 때는 glide 가 가로챈다). 움직임 줄이기 설정이면 가만히 둔다.
  function curWander() {
    if (!curBusy || curReduced()) { curWan = null; return; }
    curWan = setTimeout(async () => {
      curWan = null;
      if (!curBusy) return;
      if (!curGliding && curEl && curEl.isConnected) {
        try {
          const tx = Math.round(Math.min(Math.max(curX + (Math.random() - 0.5) * 180, 24), innerWidth - 40)), ty = Math.round(Math.min(Math.max(curY + (Math.random() - 0.5) * 120, 90), innerHeight - 40));
          const d = Math.hypot(tx - curX, ty - curY), a = curEl.animate([{ transform: `translate(${curX}px,${curY}px)` }, { transform: `translate(${tx}px,${ty}px)` }], { duration: Math.min(2800, Math.max(1000, d * 6.4)), easing: 'cubic-bezier(.45,0,.25,1)', fill: 'forwards' });
          await a.finished;
          if (!curGliding) { curX = tx; curY = ty; curEl.style.transform = `translate(${tx}px,${ty}px)`; }
          a.cancel();
        } catch (e) { /* 중단됨 */ }
      }
      curWander();
    }, 300 + Math.random() * 500);
  }
  async function glide(el, click) {
    try {
      curEnsure(); const r = el.getBoundingClientRect(); if (!r.width && !r.height) return;
      curGliding = true;
      const tx = Math.round(Math.min(Math.max(r.left + Math.min(r.width / 2, 120), 4), innerWidth - 8)), ty = Math.round(Math.min(Math.max(r.top + r.height / 2, 4), innerHeight - 8));
      clearTimeout(curTimer); curEl.style.opacity = '1';
      const ring = document.createElement('div'); ring.className = 'ring'; ring.style.cssText = `left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px`; curRoot.appendChild(ring);
      if (!curReduced()) {
        const d = Math.hypot(tx - curX, ty - curY);
        await curEl.animate([{ transform: `translate(${curX}px,${curY}px)` }, { transform: `translate(${tx}px,${ty}px)` }], { duration: Math.min(1100, Math.max(360, d * 1.1)), easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).finished;
      }
      curX = tx; curY = ty; curEl.style.transform = `translate(${tx}px,${ty}px)`; curGliding = false;
      if (click) { const rip = document.createElement('div'); rip.className = 'rip'; rip.style.cssText = `left:${tx}px;top:${ty}px`; curRoot.appendChild(rip); rip.animate([{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(1.8)', opacity: 0 }], { duration: 380 }).finished.then(() => rip.remove(), () => rip.remove()); await new Promise((res) => setTimeout(res, 140)); }
      setTimeout(() => ring.remove(), 700);
      if (!curBusy) curTimer = setTimeout(curHide, 3500);
    } catch (e) { curGliding = false; /* 그림은 부가 기능이라 실패해도 조작은 계속한다 */ }
  }
  // 작업 중인 탭에 안내 카드를 띄운다(기본은 아래쪽. 사이트의 단추를 가리면 위로 옮기거나 접는다)(사용자에게는 단계 기록을 보이지 않고, 필요한 안내·확인만 보인다). 닫힌 shadow DOM 이라 페이지·요소 목록과 섞이지 않는다.
  let ovHost = null, ovRoot = null, ovLast = null, ovWd = null;
  // 위치(아래·위)는 다음 화면에서도 유지한다. ovMin: 접은 상태면 접을 때의 안내(새 질문이 오면 다시 편다), 펴져 있으면 null.
  let ovPos = 'bottom', ovMin = null;
  const ovWaiting = (m) => m === 'confirm' || m === 'handoff' || m === 'choice' || m === 'input' || m === 'error' || m === 'done';
  function ovPlace() {
    if (!ovHost) return;
    const edge = (ovPos === 'top' ? 'top' : 'bottom') + ':12px';
    ovHost.style.cssText = 'all:initial;position:fixed;z-index:2147483647;' + edge + (ovMin === null ? ';left:50%;transform:translateX(-50%);width:min(720px,calc(100vw - 24px))' : ';left:12px');
  }
  try { chrome.storage.local.get('naviOvPos', (v) => { if (v && v.naviOvPos === 'top') { ovPos = 'top'; ovPlace(); } }); } catch (e) { /* 기본 위치 */ }
  function overlay(mode, text, options) {
    if (mode === 'off' || mode === 'done' || mode === 'error' || mode === 'confirm' || mode === 'handoff' || mode === 'choice' || mode === 'input') curHide();
    if (mode === 'busy' && window === window.top) curShow();
    if (window !== window.top) return;
    if (mode === 'off') { ovLast = null; if (ovWd) { clearInterval(ovWd); ovWd = null; } if (ovHost) { ovHost.remove(); ovHost = null; ovRoot = null; } return; }
    ovLast = { mode, text, options };
    const waiting = ovWaiting(mode), key = mode + '|' + String(text || '');
    if (ovMin !== null) { if (!waiting) ovMin = ''; else if (ovMin !== key) ovMin = null; }
    // 사이트가 화면을 다시 그려 띠가 사라져도 1초 안에 되살린다(로그인·가입으로 화면이 바뀌어도 띠가 남도록).
    if (!ovWd) ovWd = setInterval(() => { if (ovLast && (!ovHost || !ovHost.isConnected)) overlay(ovLast.mode, ovLast.text, ovLast.options); }, 1000);
    if (!ovHost || !ovHost.isConnected) {
      ovHost = document.createElement('div');
      ovRoot = ovHost.attachShadow({ mode: 'closed' }); document.documentElement.appendChild(ovHost);
    }
    const st = document.createElement('style');
    st.textContent = '.r2{flex-basis:100%;display:flex;gap:8px}input.i2{flex:1;min-width:120px}.b{flex-wrap:wrap}.b{border-radius:12px;max-height:45vh;overflow-y:auto;box-sizing:border-box;font:14px/1.5 system-ui,"Malgun Gothic",sans-serif;display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 16px;color:#fff;background:#2f5bd8;box-shadow:0 2px 10px rgba(0,0,0,.3)}.b.w{background:#b45309}.b.e{background:#b91c1c}.b.d{background:#15803d}.t{flex:1 1 100%}.v{margin-left:auto;display:flex;gap:6px}.v button{font-size:12px;padding:3px 10px}button.pill{font:600 13px/1.5 system-ui,"Malgun Gothic",sans-serif;color:#fff;background:#2f5bd8;border:2px solid #fff;border-radius:999px;padding:8px 14px;box-shadow:0 2px 10px rgba(0,0,0,.35)}button.pill.w{background:#b45309}button.pill.e{background:#b91c1c}button.pill.d{background:#15803d}.k{display:flex;gap:8px;flex-wrap:wrap;align-items:center}input.i,input.i2{font:inherit;border:0;border-radius:6px;padding:6px 10px;min-width:200px;background:#fff;color:#111}button{font:inherit;cursor:pointer;border:0;border-radius:6px;padding:6px 14px;background:#fff;color:#111}button.s{background:transparent;color:#fff;border:1px solid #fff}.bar{height:3px;background:rgba(255,255,255,.35);position:absolute;left:0;right:0;bottom:0;overflow:hidden}.bar i{display:block;height:100%;width:30%;background:#fff;animation:m 1.2s ease-in-out infinite}@keyframes m{0%{margin-left:-30%}100%{margin-left:100%}}@media(prefers-reduced-motion:reduce){.bar i{animation:none;width:100%}}';
    const box = document.createElement('div'); box.className = 'b' + (mode === 'handoff' || mode === 'confirm' || mode === 'choice' || mode === 'input' ? ' w' : mode === 'error' ? ' e' : mode === 'done' ? ' d' : ''); box.style.position = 'relative';
    const t = document.createElement('div'); t.className = 't'; t.textContent = '나비웹 도우미 · ' + String(text || (mode === 'busy' ? '작업 중입니다. 잠시만 기다려 주세요.' : '')).slice(0, 400); box.appendChild(t);
    const k = document.createElement('div'); k.className = 'k';
    const btn = (label, cls, fn) => { const b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls; b.onclick = fn; k.appendChild(b); };
    const rep = (ok) => () => { chrome.runtime.sendMessage({ type: 'reply', ok }); overlay('busy', ''); };
    if (mode === 'confirm') { btn('진행', '', rep(true)); btn('취소', 's', rep(false)); }
    else if (mode === 'input') {
      const inp = document.createElement('input'); inp.placeholder = (options && options[0]) || '입력'; inp.className = 'i'; inp.maxLength = 100; inp.autocomplete = 'off';
      const go = () => { const v = inp.value.trim(); if (!v) return; chrome.runtime.sendMessage({ type: 'reply', ok: true, value: v }); overlay('busy', ''); };
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); }, true);
      ['keyup', 'keypress'].forEach((n) => inp.addEventListener(n, (e) => e.stopPropagation(), true));
      k.appendChild(inp); btn(options && options[1] ? '보내기 · 금고에 저장' : '보내기', '', go);
      btn('직접 입력할게요', 's', () => { chrome.runtime.sendMessage({ type: 'reply', ok: true, manual: true }); overlay('busy', ''); });
      btn('중단', 's', () => chrome.runtime.sendMessage({ type: 'stop' }));
      setTimeout(() => inp.focus(), 0);
    }
    else if (mode === 'choice') { (options || []).forEach((o) => btn(String(o), '', () => { chrome.runtime.sendMessage({ type: 'reply', ok: true, value: o }); overlay('busy', ''); })); btn('중단', 's', () => chrome.runtime.sendMessage({ type: 'stop' })); }
    else if (mode === 'handoff') { btn('완료', '', rep(true)); btn('중단', 's', () => chrome.runtime.sendMessage({ type: 'stop' })); }
    else if (mode === 'busy') btn('중단', 's', () => { chrome.runtime.sendMessage({ type: 'stop' }); });
    else btn('닫기', '', () => overlay('off'));
    box.appendChild(k);
    // 보기 조절: 위치 옮기기·접기. 다시 그리지 않고 보이기만 바꿔서 쓰던 글이 남는다.
    const pill = document.createElement('button'); pill.className = 'pill' + (box.className.length > 1 ? box.className.slice(1) : '');
    pill.textContent = '나비웹 도우미 · ' + (waiting && mode !== 'done' && mode !== 'error' ? '확인 필요 · 펴기' : '펴기');
    const show = () => { box.style.display = ovMin === null ? '' : 'none'; pill.style.display = ovMin === null ? 'none' : ''; ovPlace(); };
    pill.onclick = () => { ovMin = null; show(); };
    const v = document.createElement('div'); v.className = 'v';
    const mv = document.createElement('button'); mv.className = 's'; mv.textContent = ovPos === 'top' ? '아래로' : '위로';
    mv.onclick = () => { ovPos = ovPos === 'top' ? 'bottom' : 'top'; mv.textContent = ovPos === 'top' ? '아래로' : '위로'; try { chrome.storage.local.set({ naviOvPos: ovPos }); } catch (e) { /* 이 화면에서만 */ } ovPlace(); };
    const fold = document.createElement('button'); fold.className = 's'; fold.textContent = '접기';
    fold.onclick = () => { ovMin = ovWaiting(ovLast && ovLast.mode) ? key : ''; show(); };
    v.append(mv, fold); box.appendChild(v);
    if (mode === 'busy') { const bar = document.createElement('div'); bar.className = 'bar'; bar.appendChild(document.createElement('i')); box.appendChild(bar); }
    // 도우미에게 말하기: 작업 중·직접 입력 대기 중에 사용자가 한 줄을 보낼 수 있다(진행 표시가 갱신돼도 쓰던 글은 유지).
    const old = ovRoot.querySelector && ovRoot.querySelector('input.i2'), keep = old ? { v: old.value, f: ovRoot.activeElement === old, p: old.placeholder } : null;
    if (mode === 'busy' || mode === 'handoff') {
      const row = document.createElement('div'); row.className = 'r2';
      const inp = document.createElement('input'); inp.className = 'i2'; inp.maxLength = 300; inp.autocomplete = 'off'; inp.placeholder = (keep && keep.p) || '도우미에게 말하기 (예: 회원가입도 같이 해 줘)';
      const go = () => { const v = inp.value.trim(); if (!v) return; chrome.runtime.sendMessage({ type: 'say', text: v }); inp.value = ''; inp.placeholder = '전달했습니다. 도우미가 다음 단계에서 반영합니다.'; };
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); }, true);
      ['keyup', 'keypress'].forEach((n) => inp.addEventListener(n, (e) => e.stopPropagation(), true));
      const sb = document.createElement('button'); sb.textContent = '보내기'; sb.className = 's'; sb.onclick = go;
      row.append(inp, sb); box.appendChild(row);
      if (keep) { inp.value = keep.v; if (keep.f) setTimeout(() => inp.focus(), 0); }
    }
    ovRoot.replaceChildren(st, box, pill);
    show();
  }
  chrome.runtime.onMessage.addListener((msg, _s, send) => {
    if (msg && msg.__navi === 'ping') { send({ ok: true }); return; }
    if (msg && msg.__navi === 'overlay') {
      if (msg.part === 'cursor') { curSuppressed = false; overlay('off'); if (window === window.top) curShow(); }   // 팝업: 커서만(띠 문구 없음)
      else if (msg.part === 'banner') { curSuppressed = true; curHide(); overlay(msg.mode, msg.text, msg.options); curHide(); }   // 메인: 띠만(커서 숨김)
      else { curSuppressed = false; overlay(msg.mode, msg.text, msg.options); }
      send({ ok: true }); return;
    }
    if (!msg || msg.__navi !== 'tool') return;
    try {
      if (msg.describe) { const el = msg.input && msg.input.ref ? refs.get(msg.input.ref) : null; send({ ok: true, info: el ? describe(el) : {} }); }
      else if (['click', 'type', 'select_option'].includes(msg.name) && msg.input && msg.input.ref && refs.get(msg.input.ref) && refs.get(msg.input.ref).isConnected) {
        const el = refs.get(msg.input.ref); try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* 건너뜀 */ }
        glide(el, msg.name === 'click').then(() => { try { send({ ok: true, text: String(run[msg.name](msg.input || {})) }); } catch (e) { send({ ok: false, error: e.message }); } });
        return true;   // 커서가 움직인 뒤에 조작하므로 응답을 잠시 뒤에 보낸다
      }
      else send({ ok: true, text: String(run[msg.name](msg.input || {})) });
    } catch (e) { send({ ok: false, error: e.message }); }
  });
  window.__naviAgentV = 8;
})();
