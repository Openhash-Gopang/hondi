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
    tr.append(mk('td', (it.label || it.host) + (it.label && it.label !== it.host ? ' (' + it.host + ')' : '')), mk('td', it.username || '—'), mk('td', it.methodLabel), mk('td', it.hasSecret ? '저장됨' : (it.method === 'password' ? '없음' : '해당 없음')), mk('td', it.keypad ? '보안 키패드 — 직접 입력' : (it.method === 'password' ? '' : '직접 로그인 · 상태 유지')), mk('td', fmt(Math.max(it.lastUsed || 0, it.lastLoginAt || 0))));
    const td = mk('td'); td.style.whiteSpace = 'nowrap';
    const ed = mk('button', '수정'); ed.onclick = () => edit(it); if (it.auto) ed.hidden = true; const rm = mk('button', '삭제', { className: 'dng' }); rm.style.marginLeft = '6px'; rm.onclick = async () => { await window.vaultApi.remove(it.id); load(); };
    td.append(ed, rm); tr.append(td); tb.append(tr);
  });
  $('empty').hidden = r.items.length > 0; sync();
}
function sync() { const pw = $('f-method').value === 'password'; $('f-user').disabled = false; $('f-pass').disabled = !pw || !state.canStorePasswords;
  $('f-hint').textContent = pw ? '' : '이 방식은 비밀번호를 저장하지 않습니다. 사이트·인증 방식만 기록합니다.'; }
function edit(it) { editing = it; $('ftitle').textContent = '수정: ' + (it.label || it.host); $('f-host').value = it.host; $('f-label').value = it.label || ''; $('f-method').value = it.method; $('f-user').value = it.username || ''; $('f-pass').value = ''; $('f-url').value = it.loginUrl || '';
  $('f-passnote').textContent = it.hasSecret ? '(비워 두면 그대로 유지)' : ''; $('f-cancel').hidden = false; sync(); $('f-host').focus(); }
function reset() { editing = null; $('ftitle').textContent = '사이트 추가'; ['f-host', 'f-label', 'f-user', 'f-pass', 'f-url'].forEach((i) => { $(i).value = ''; }); $('f-passnote').textContent = ''; $('f-cancel').hidden = true; sync(); }
$('f-method').onchange = sync; $('f-cancel').onclick = reset;
$('f-save').onclick = async () => {
  const x = { id: editing && editing.id, host: $('f-host').value, label: $('f-label').value, method: $('f-method').value, username: $('f-user').value, loginUrl: $('f-url').value };
  const pw = $('f-pass').value; if (x.method === 'password' && pw) x.password = pw; if (x.method !== 'password') x.password = '';
  const r = await window.vaultApi.put(x); $('f-pass').value = '';
  $('msg').className = r && r.ok ? 'ok' : 'err'; $('msg').textContent = r && r.ok ? '저장했습니다.' : (r && r.error) || '저장하지 못했습니다.';
  if (r && r.ok) { reset(); load(); }
};
load();
