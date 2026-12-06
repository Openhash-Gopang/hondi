/* 로그인 금고 시험(Electron 실행): xvfb-run -a npx electron --no-sandbox test/vault-e2e.js
   직접 로그인 → 저장 제안, 저장된 사이트 → 승인 후 대신 로그인, 거절, 비밀번호 변경 → 갱신 제안, 관리 창 목록을 확인한다. */
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), https = require('https'), cp = require('child_process');
const { app, BrowserWindow, ipcMain, safeStorage } = require('electron');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naviweb-vault-'));
app.setPath('userData', dir);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP gov.test 127.0.0.1, MAP nlogin.gov.test 127.0.0.1, MAP kp.gov.test 127.0.0.1, MAP rej.gov.test 127.0.0.1, MAP cert.gov.test 127.0.0.1');
app.commandLine.appendSwitch('ignore-certificate-errors'); app.commandLine.appendSwitch('no-proxy-server'); app.commandLine.appendSwitch('password-store', 'basic');
app.on('window-all-closed', () => { /* 시험 중에는 창이 모두 닫혀도 끝내지 않는다 */ });
const PORT = 18444;
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok  -', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
cp.execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${dir}/k.pem -out ${dir}/c.pem -days 2 -subj "/CN=localhost" 2>/dev/null`);
const LOGIN = `<!doctype html><title>로그인</title><body><form id=f onsubmit="event.preventDefault();document.title='제출:'+document.getElementById('u').value+'/'+document.getElementById('p').value;"><input id=u name=u placeholder=아이디><input id=p type=password name=p placeholder=비밀번호><button id=go type=submit>로그인</button></form>`;
const KEYPAD = `<!doctype html><title>키패드</title><body><div class="transkey_wrap"><input id=p type=password></div><input id=u>`;
const REJECT = `<!doctype html><title>거부</title><body><input id=u><input id=p type=password oninput="this.value=''"><button id=go>로그인</button>`;
const INSIDE = `<!doctype html><title>내 정보</title><body><a href="#">로그아웃</a>`;
const server = https.createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (req, res) => {
  const u = req.url.split('?')[0], h = { 'content-type': 'text/html; charset=utf-8' };
  if (u === '/in') h['set-cookie'] = 'sid=abc123; Path=/; Secure; HttpOnly';
  res.writeHead(200, h); res.end(u === '/keypad' ? KEYPAD : u === '/reject' ? REJECT : u === '/in' ? INSIDE : LOGIN);
});

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(PORT, r));
  try { if (process.platform === 'linux' && safeStorage.setUsePlainTextEncryption) safeStorage.setUsePlainTextEncryption(true); } catch (e) { /* Windows 에서는 DPAPI 를 쓴다 */ }   // 시험용(Linux 에는 키링이 없다)
  const LA = require('../src/login-assist.js');
  const asks = []; let answer = 0;
  LA.init({ ui: { ask: async (w, o) => { asks.push(o); return typeof answer === 'function' ? answer(o) : answer; }, note: (w, m) => asks.push({ note: m }) } });
  const vault = LA._vault();
  assert(vault.canStorePasswords(), '이 환경에서 보안 저장소 암호화 사용 가능(password-store=basic)');
  const H = require('../src/helper-host.js'); await H.start(); await sleep(800);
  const ch = H._chrome;
  const open = async () => { const t = await ch.tabs.create({ url: `https://nlogin.gov.test:${PORT}/` }); for (let i = 0; i < 40 && (await ch.tabs.get(t.id)).title !== '로그인'; i++) await sleep(250); await sleep(300); return t; };
  const ev = (t, code) => ch.scripting.executeScript({ target: { tabId: t.id }, func: new Function('return (' + code + ')') }).then((r) => r[0].result);

  // 1) 직접 로그인 → 저장 제안 → 저장
  let t = await open();
  await ev(t, '(()=>{document.getElementById("u").value="hong1234";document.getElementById("p").value="s3cret!";document.getElementById("go").click();return 1})()');
  await sleep(1200);
  const save = asks.find((a) => /저장할까요/.test(a.message || ''));
  assert(save && /ho\*+/.test(save.detail) && !/hong1234|s3cret/.test(JSON.stringify(save)), '저장 제안이 뜨고 아이디는 가려지며 비밀번호는 보이지 않음');
  const list = vault.list(); assert(list.length === 1 && list[0].host === 'nlogin.gov.test' && list[0].username === 'hong1234' && list[0].hasSecret, '금고에 저장됨');
  assert(!fs.readFileSync(dir + '/site-vault.json', 'utf8').includes('s3cret!'), '파일에 비밀번호가 평문으로 없음');
  await ch.tabs.remove(t.id); await sleep(300);

  // 2) 같은 사이트를 열면 승인 요청 → 승인 → 입력·제출
  asks.length = 0; answer = 0; t = await open(); await sleep(1500);
  const q = asks.find((a) => /로그인할까요/.test(a.message || ''));
  assert(q && q.buttons[0].startsWith('로그인') && !/s3cret/.test(JSON.stringify(q)), '승인 요청이 뜸');
  await sleep(800);
  const title = (await ch.tabs.get(t.id)).title; assert(title === '제출:hong1234/s3cret!', '승인 뒤 아이디·비밀번호가 입력되고 로그인 단추가 눌림: ' + title);
  assert(vault.list()[0].lastUsed > 0, '마지막 사용 기록');
  await ch.tabs.remove(t.id); await sleep(300);

  // 3) 거절하면 아무것도 입력하지 않는다
  asks.length = 0; answer = (o) => o.buttons.length - 1; t = await open(); await sleep(1500);
  assert(asks.some((a) => /로그인할까요/.test(a.message || '')), '다시 승인 요청(새 창)');
  assert(await ev(t, 'document.getElementById("u").value+"|"+document.getElementById("p").value') === '|', '거절하면 칸이 비어 있음');
  // 4) 비밀번호가 바뀐 채 직접 로그인 → 갱신 제안
  asks.length = 0; answer = 0;
  await ev(t, '(()=>{document.getElementById("u").value="hong1234";document.getElementById("p").value="n3w-pass";document.getElementById("go").click();return 1})()'); await sleep(1200);
  assert(asks.some((a) => /바뀐 것/.test(a.message || '')), '비밀번호 변경 → 갱신 제안');
  assert(vault.secretFor(vault.list()[0].id).password === 'n3w-pass', '금고 비밀번호 갱신됨');
  await ch.tabs.remove(t.id); await sleep(300);

  // 5) 관리 창
  LA.openVaultWindow(); await sleep(1500);
  const vw = BrowserWindow.getAllWindows().find((w) => /vault\.html/.test(w.webContents.getURL()));
  assert(vw, '관리 창 열림');
  const rows = await vw.webContents.executeJavaScript('document.querySelectorAll("#rows tr").length + "|" + document.getElementById("rows").innerText');
  assert(/^1\|/.test(rows) && /hong1234/.test(rows) && /저장됨/.test(rows) && !/n3w-pass/.test(rows), '관리 창에 사이트·아이디·저장됨 표시, 비밀번호는 안 보임');
  await vw.webContents.executeJavaScript('(()=>{document.getElementById("f-host").value="hometax.go.kr";document.getElementById("f-label").value="홈택스";document.getElementById("f-method").value="cert";document.getElementById("f-method").dispatchEvent(new Event("change"));document.getElementById("f-save").click()})()'); await sleep(800);
  assert(vault.list().some((x) => x.host === 'hometax.go.kr' && x.method === 'cert' && !x.hasSecret), '관리 창에서 공동인증서 사이트 추가(방식만 기록)');
  // 5-2) PDV 중심 기기·백업(서버는 가짜 — 암호문만 오가는지 본다)
  const PBH = await import(require('url').pathToFileURL(require('path').join(__dirname, '../../../src/worker/pdv-backup-handler.js')).href);
  const objs = new Map(); const kk = (g, n) => g + '\u0000' + n; const realFetch = globalThis.fetch;
  const mem = { async get(g, n) { return objs.get(kk(g, n)) || null; }, async put(g, n, v) { objs.set(kk(g, n), v); }, async list(g, p) { return [...objs.keys()].filter((x) => x.startsWith(g + '\u0000')).map((x) => x.split('\u0000')[1]).filter((n) => n.startsWith(p)); }, async remove(g, n) { objs.delete(kk(g, n)); }, async count() { return 0; } };
  const fsrv = PBH.makePdvBackupServer({ store: mem, auth: async (b) => (b.phone_verify_token === 'tok-12345678' ? { ok: true, guid: 'usr1' } : { ok: false, status: 401, code: 'AUTH_REQUIRED', message: '토큰 불일치' }) });
  globalThis.fetch = async (url, init) => {
    if (!/\/pdv\/backup\//.test(String(url))) return realFetch(url, init);
    const r = await fsrv[String(url).split('/').pop()](JSON.parse(init.body));
    return { ok: r.status < 400, status: r.status, json: async () => r.json };
  };
  let st = await vw.webContents.executeJavaScript('window.vaultApi.syncStatus()'); assert(st.center === 'phone' && !st.loggedIn && !st.unlocked, '기본 중심은 폰, 아직 로그인·열쇠 없음');
  let ur = await vw.webContents.executeJavaScript('window.vaultApi.unlock("e2e recovery phrase 1", "e2e recovery phrase 1")'); assert(!ur.ok && ur.code === 'LOGIN_REQUIRED', '로그인 전에는 시작할 수 없다');
  LA._setSession('tok-12345678');
  ur = await vw.webContents.executeJavaScript('window.vaultApi.unlock("e2e recovery phrase 1", "e2e recovery phrase 1")'); assert(ur.ok && ur.created && ur.sync.ok, '복구 암호를 정하고 올림: ' + JSON.stringify(ur));
  const blob = [...objs.values()].map((d) => Buffer.from(d.data, 'base64').toString('latin1')).join('|');
  assert([...objs.keys()].some((k) => /pdv\/slog-/.test(k)) && !/n3w-pass|hong1234|gov\.kr/.test(blob), '서버에는 암호문만 있다');
  const cr2 = await vw.webContents.executeJavaScript('window.vaultApi.setCenter("pc")'); assert(cr2.ok && cr2.status.center === 'pc', '중심 기기를 이 PC 로 바꿈');
  assert(objs.has(kk('usr1', 'pdv/center.json')), '중심 설정이 클라우드에 기록됨');
  globalThis.fetch = realFetch;
  // 6) 보안 키패드 사이트: 목록에 기록하고 안내한다
  asks.length = 0; answer = 0;
  t = await ch.tabs.create({ url: `https://kp.gov.test:${PORT}/keypad` }); await sleep(2200);
  assert(asks.some((a) => a.note && /보안 키패드/.test(a.note)), '보안 키패드 안내가 뜸');
  const kp = vault.list().find((x) => x.host === 'kp.gov.test'); assert(kp && kp.keypad && kp.auto, '목록에 보안 키패드 사이트로 기록됨');
  await ch.tabs.remove(t.id); await sleep(300);
  // 7) 입력이 거부되는 사이트: 승인 → 거부됨 → 키패드로 기록
  vault.put({ host: 'rej.gov.test', username: 'u1', password: 'pw1', label: '거부' });
  asks.length = 0; answer = 0;
  t = await ch.tabs.create({ url: `https://rej.gov.test:${PORT}/reject` }); await sleep(3000);
  assert(asks.some((a) => /로그인할까요/.test(a.message || '')) && asks.some((a) => a.note && /보안 키패드/.test(a.note)), '입력이 거부되면 안내하고');
  assert(vault.isKeypad('rej.gov.test'), '보안 키패드 사이트로 기록');
  await ch.tabs.remove(t.id); await sleep(300);
  // 8) 직접 로그인(방식 기록) + 세션 유지
  asks.length = 0; answer = 0; // 0 = 공동인증서
  t = await ch.tabs.create({ url: `https://cert.gov.test:${PORT}/` }); await sleep(2000);
  const wcT = require('electron').webContents.fromId(t.id);
  await wcT.loadURL(`https://cert.gov.test:${PORT}/in`); await sleep(2500);
  assert(asks.some((a) => /어떤 방식으로 로그인/.test(a.message || '')), '로그인 뒤 방식을 묻는다');
  const cr = vault.list().find((x) => x.host === 'cert.gov.test'); assert(cr && cr.method === 'cert' && cr.lastLoginAt > 0 && !cr.hasSecret, '인증 방식과 마지막 로그인이 기록됨(비밀번호 없음)');
  await wcT.loadURL(`https://cert.gov.test:${PORT}/in`); await sleep(1500);   // 세션 쿠키를 다시 받으면 유지 기간이 붙는다
  const ck = await require('electron').session.fromPartition('persist:naviweb-task').cookies.get({ name: 'sid' });
  assert(ck.length && !ck[0].session && ck[0].expirationDate > Date.now() / 1000 + 3600, '세션 쿠키가 앱을 닫아도 남도록 유지 기간이 붙음');
  console.log('ALL PASS'); server.close(); app.exit(0);
}).catch((e) => { console.error(e.stack || e); app.exit(1); });
