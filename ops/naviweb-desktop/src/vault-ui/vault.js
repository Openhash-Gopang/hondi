'use strict';
const $ = (id) => document.getElementById(id);
let state = { items: [], methods: {}, canStorePasswords: false }, editing = null;
const fmt = (t) => (t ? new Date(t).toLocaleString('ko-KR') : '—');
function mk(tag, text, attrs) { const e = document.createElement(tag); if (text != null) e.textContent = text; if (attrs) Object.assign(e, attrs); return e; }
async function load() {
  const r = await window.vaultApi.list(); if (!r) return; state = r;
  $('nocrypt').hidden = r.canStorePasswords;
  if (!$('f-method').options.length) Object.entries(r.methods).forEach(([k, v]) => $('f-method').appendChild(mk('option', v, { value: k })));
  const tb = $('rows'); tb.replaceChildren();
  r.items.forEach((it) => {
    const tr = mk('tr');
    tr.append(mk('td', (it.label || it.host) + (it.label && it.label !== it.host ? ' (' + it.host + ')' : '')), mk('td', it.username || '—'), mk('td', it.methodLabel), mk('td', it.hasSecret ? '저장됨' : (it.method === 'password' ? '없음' : '해당 없음')), mk('td', (it.keypad ? '보안 키패드 — 직접 입력' : (it.method === 'password' ? '' : '직접 로그인 · 상태 유지')) + (it.conflict ? (it.keypad || it.method !== 'password' ? ' · ' : '') + '다른 기기와 동시에 수정됨 — 이전 값은 보관됨' : '') + (it.dup ? ' · 같은 사이트·아이디가 둘 있습니다(기기마다 따로 만든 경우) — 하나를 삭제해 주세요' : '')), mk('td', fmt(Math.max(it.lastUsed || 0, it.lastLoginAt || 0))));
    const td = mk('td'); td.style.whiteSpace = 'nowrap';
    const ed = mk('button', '수정'); ed.onclick = () => edit(it); if (it.auto) ed.hidden = true; const rm = mk('button', '삭제', { className: 'dng' }); rm.style.marginLeft = '6px'; rm.onclick = async () => { await window.vaultApi.remove(it.id); load(); };
    td.append(ed, rm); tr.append(td); tb.append(tr);
  });
  $('empty').hidden = r.items.length > 0; fsync();
}
function fsync() { const pw = $('f-method').value === 'password'; $('f-user').disabled = false; $('f-pass').disabled = !pw || !state.canStorePasswords;
  $('f-hint').textContent = pw ? '' : '이 방식은 비밀번호를 저장하지 않습니다. 사이트·인증 방식만 기록합니다.'; }
function edit(it) { editing = it; $('ftitle').textContent = '수정: ' + (it.label || it.host); $('f-host').value = it.host; $('f-label').value = it.label || ''; $('f-method').value = it.method; $('f-user').value = it.username || ''; $('f-pass').value = ''; $('f-url').value = it.loginUrl || '';
  $('f-passnote').textContent = it.hasSecret ? '(비워 두면 그대로 유지)' : ''; $('f-cancel').hidden = false; fsync(); $('f-host').focus(); }
function reset() { editing = null; $('ftitle').textContent = '사이트 추가'; ['f-host', 'f-label', 'f-user', 'f-pass', 'f-url'].forEach((i) => { $(i).value = ''; }); $('f-passnote').textContent = ''; $('f-cancel').hidden = true; fsync(); }
$('f-method').onchange = fsync; $('f-cancel').onclick = reset;
$('f-save').onclick = async () => {
  const x = { id: editing && editing.id, host: $('f-host').value, label: $('f-label').value, method: $('f-method').value, username: $('f-user').value, loginUrl: $('f-url').value };
  const pw = $('f-pass').value; if (x.method === 'password' && pw) x.password = pw; if (x.method !== 'password') x.password = '';
  const r = await window.vaultApi.put(x); $('f-pass').value = '';
  $('msg').className = r && r.ok ? 'ok' : 'err'; $('msg').textContent = r && r.ok ? '저장했습니다.' : (r && r.error) || '저장하지 못했습니다.';
  if (r && r.ok) { reset(); load(); }
};
/* ── PDV 중심 기기·백업 ── */
let sst = null;
const when = (t) => (t ? new Date(t).toLocaleString('ko-KR') : '아직 없음');
function syncUi() {
  const r = sst; if (!r) return;
  const sel = $('s-center'); if (!sel.options.length) Object.entries(r.centers).forEach(([k, v]) => sel.appendChild(mk('option', v, { value: k })));
  sel.value = r.center;
  const role = r.center === 'pc' ? '이 PC가 중심(원본)입니다. 폰·태블릿은 백업입니다.' : '중심은 ' + r.centerLabel + '입니다. 이 PC는 백업이며, 여기서 저장한 로그인 정보도 합쳐 올립니다.';
  let st = role + ' 마지막 맞춤: ' + when(r.lastSyncAt) + '.';
  if (!r.loggedIn) st += ' 나비웹 화면에서 로그인하면 맞출 수 있습니다.';
  if (r.pending) st += ' 아직 올리지 못한 변경 ' + r.pending + '건(연결되면 자동으로 올립니다).';
  if (r.warn) st += ' ⚠ ' + r.warn;
  if (r.lastError) st += ' (최근 오류: ' + r.lastError + ')';
  $('s-state').textContent = st;
  const open = !r.unlocked; $('s-lock').hidden = !open; $('s-unlock').hidden = !open; $('s-now').hidden = open; $('s-forget').hidden = !r.hasSavedKey && open;
  $('s-forget').hidden = open && !r.hasSavedKey;
}
async function syncLoad() { sst = await window.vaultApi.syncStatus(); syncUi(); }
function smsg(t, ok) { $('s-msg').className = ok ? 'ok' : 'err'; $('s-msg').textContent = t; }
$('s-center').onchange = async () => { const r = await window.vaultApi.setCenter($('s-center').value); if (r && r.ok) { sst = r.status; smsg('중심 기기를 바꿨습니다.', true); } else smsg((r && r.message) || '바꾸지 못했습니다.'); syncUi(); };
$('s-unlock').onclick = async () => {
  const p = $('s-phrase').value, c = $('s-phrase2').value; const r = await window.vaultApi.unlock(p, c || undefined); $('s-phrase').value = ''; $('s-phrase2').value = '';
  if (r && r.ok) { sst = r.status; smsg(r.created ? '복구 암호를 정하고 시작했습니다. 암호를 꼭 적어 두세요.' : '열쇠를 풀었습니다.', true); load(); }
  else if (r && r.code === 'LOGIN_REQUIRED') smsg('나비웹 화면에서 먼저 로그인해 주세요.'); else smsg((r && r.message) || '시작하지 못했습니다.');
  syncUi();
};
$('s-now').onclick = async () => { const r = await window.vaultApi.syncNow(); if (r && r.status) sst = r.status; smsg(r && r.ok ? '맞췄습니다.' : (r && r.message) || '맞추지 못했습니다.', r && r.ok); load(); syncUi(); };
$('s-forget').onclick = async () => { const r = await window.vaultApi.lock(); if (r) sst = r.status; smsg('이 PC의 열쇠를 지웠습니다. 다시 맞추려면 복구 암호가 필요합니다.', true); syncUi(); };
syncLoad();
load();
