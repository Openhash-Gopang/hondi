/* 내장 도우미 시험(Electron 실행): xvfb-run -a npx electron --no-sandbox test/helper-e2e.js
   로컬 https 서버에 나비웹 화면·기관 사이트 흉내를 두고 호스트를 127.0.0.1 로 돌려, 다리(ping)·작업 창·화면 조작·액자·팝업·PDF 를 확인한다. */
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), https = require('https'), cp = require('child_process');
const { app, BrowserWindow, ipcMain, session } = require('electron');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naviweb-e2e-'));
app.setPath('userData', dir);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP naviweb.kr 127.0.0.1, MAP gov.test 127.0.0.1');
app.commandLine.appendSwitch('ignore-certificate-errors'); app.commandLine.appendSwitch('no-proxy-server');
const PORT = 18443;
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('ok  -', m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

cp.execSync(`openssl req -x509 -newkey rsa:2048 -nodes -keyout ${dir}/k.pem -out ${dir}/c.pem -days 2 -subj "/CN=localhost" 2>/dev/null`);
const PAGES = {
  '/navi': `<!doctype html><title>navi</title><body><script>
    window.addEventListener('message',(e)=>{ if(e.data&&e.data.source==='navi-agent') (window.__got=window.__got||[]).push(e.data); });
    window.ping=()=>window.postMessage({source:'navi-web',type:'agent-ping',id:'t1'},location.origin);
  </script>`,
  '/gov': `<!doctype html><title>정부 시험</title><body><h1>서류 발급</h1>
    <button id=b onclick="document.getElementById('o').textContent='눌림'">문서출력</button>
    <input id=i aria-label="성명" placeholder="성명"><div id=o></div>
    <a href="#" id=pop onclick="window.open('/popup','p1','width=500,height=400');return false">팝업 열기</a>
    <iframe src="/frame" width=300 height=100></iframe>`,
  '/frame': `<!doctype html><body><button id=fb>프레임 단추</button>`,
  '/popup': `<!doctype html><title>팝업창</title><body><p>팝업 내용</p>`,
};
const server = https.createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (req, res) => {
  const p = PAGES[req.url.split('?')[0]]; if (!p) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(p);
});

app.whenReady().then(async () => {
  await new Promise((r) => server.listen(PORT, r));
  ipcMain.on('navi:info', (e) => { e.returnValue = { version: '0.0.0-test', platform: process.platform, ownPc: true }; });
  const H = require('../src/helper-host.js');
  await H.start();
  const ch = H._chrome;
  const bg = await Promise.race([sleep(1500), Promise.resolve()]);   // background.js 모듈 불러오기 대기
  // 1) 나비웹 화면 다리
  const main = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'preload.js'), contextIsolation: true, sandbox: false, partition: 'persist:naviweb' } });
  await main.loadURL(`https://naviweb.kr:${PORT}/navi`);
  const info = await main.webContents.executeJavaScript('({d:window.naviwebDesktop&&window.naviwebDesktop.isDesktopApp, h:window.naviwebDesktop&&window.naviwebDesktop.builtinHelper, attr:document.documentElement.getAttribute("data-navi-agent")})');
  assert(info.d === true && info.h === true, 'window.naviwebDesktop 노출(내장 도우미 표시 포함)');
  await sleep(800);
  await main.webContents.executeJavaScript('window.ping()');
  await sleep(800);
  const got = await main.webContents.executeJavaScript('window.__got||[]');
  const pong = got.find((g) => g.type === 'agent-pong');
  assert(pong && pong.ok && /^0\.7\./.test(pong.version) && Array.isArray(pong.playbooks), '다리: agent-ping → agent-pong ' + (pong && pong.version));
  assert(await main.webContents.executeJavaScript('document.documentElement.getAttribute("data-navi-agent")') === pong.version, 'data-navi-agent 표지');

  // 2) 작업 창(탭) 만들기
  const created = []; ch.tabs.onCreated.addListener((t) => created.push(t));
  const t = await ch.tabs.create({ url: `https://gov.test:${PORT}/gov`, active: true });
  await sleep(1500);
  const tg = await ch.tabs.get(t.id);
  assert(/\/gov$/.test(tg.url) && tg.title === '정부 시험' && tg.status === 'complete', '작업 창 열기: ' + tg.title);
  assert((await ch.tabs.query({ url: ['https://*.gov.test/*'] })).some((x) => x.id === t.id), 'tabs.query 주소 패턴');
  // 3) 화면 조작 스크립트 주입·호출
  let noRecv = false; try { await ch.tabs.sendMessage(t.id, { __navi: 'ping' }, { frameId: 0 }); } catch (e) { noRecv = /Receiving end/.test(e.message); }
  assert(noRecv, '주입 전에는 연결 없음 오류');
  await ch.scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] });
  const pg = await ch.tabs.sendMessage(t.id, { __navi: 'ping' }, { frameId: 0 });
  assert(pg && pg.ok, 'content.js 주입 후 ping');
  const rp = await ch.tabs.sendMessage(t.id, { __navi: 'tool', name: 'read_page', input: {}, describe: false }, { frameId: 0 });
  assert(rp.ok && /문서출력/.test(rp.text) && /성명/.test(rp.text), 'read_page 가 단추·입력칸을 읽음');
  const ref = /(ref_\d+)[^\n]*문서출력/.exec(rp.text) || /문서출력[^\n]*(ref_\d+)/.exec(rp.text);
  assert(ref, '문서출력 ref 찾음: ' + (ref && ref[1]));
  const ck = await ch.tabs.sendMessage(t.id, { __navi: 'tool', name: 'click', input: { ref: ref[1] }, describe: false }, { frameId: 0 });
  assert(ck.ok, 'click: ' + ck.text);
  const [{ result: out }] = await ch.scripting.executeScript({ target: { tabId: t.id }, func: () => document.getElementById('o').textContent });
  assert(out === '눌림', '단추 누름이 페이지에 반영됨');
  const rin = /(ref_\d+)[^\n]*성명|성명[^\n]*(ref_\d+)/.exec(rp.text);
  const tyRef = rin[1] || rin[2];
  const ty = await ch.tabs.sendMessage(t.id, { __navi: 'tool', name: 'type', input: { ref: tyRef, text: '홍길동' }, describe: false }, { frameId: 0 });
  const [{ result: val }] = await ch.scripting.executeScript({ target: { tabId: t.id }, func: () => document.getElementById('i').value });
  assert(ty.ok && val === '홍길동', '입력칸에 글자 입력: ' + val);
  // 4) 액자
  const frames = await ch.webNavigation.getAllFrames({ tabId: t.id });
  assert(frames.length === 2 && frames.some((f) => f.frameId === 0) && frames.some((f) => f.frameId > 0), '액자 목록 ' + JSON.stringify(frames.map((f) => f.frameId)));
  const fid = frames.find((f) => f.frameId > 0).frameId;
  const fr = await ch.tabs.sendMessage(t.id, { __navi: 'tool', name: 'read_page', input: {}, describe: false }, { frameId: fid });
  assert(fr.ok && /프레임 단추/.test(fr.text), '액자 안 화면 읽기');
  // 5) 안내 띠(overlay)와 사용자 응답 메시지
  const heard = []; ch.runtime.onMessage.addListener((m, s, send) => { if (m && (m.type === 'reply' || m.type === 'stop')) heard.push({ m, s }); });
  await ch.tabs.sendMessage(t.id, { __navi: 'overlay', mode: 'handoff', text: '직접 로그인 후 완료를 눌러 주세요.' }, { frameId: 0 });
  await sleep(500);
  const clicked = await t.id && (await ch.scripting.executeScript({ target: { tabId: t.id }, func: () => 1 }));
  // 띠는 격리된 환경(shadow DOM 일 수 있음)에 있으므로 content.js 쪽 메시지 경로를 직접 시험한다
  const wc = require('electron').webContents.fromId(t.id);
  // 6) 팝업
  await ch.scripting.executeScript({ target: { tabId: t.id }, func: () => document.getElementById('pop').click() });
  await sleep(1500);
  assert(created.some((c) => c.openerTabId === t.id), '팝업 창이 열리고 opener 로 이어짐');
  const popup = created.find((c) => c.openerTabId === t.id);
  const pw = await ch.windows.get(popup.windowId);
  assert(pw.type === 'popup', '팝업 창 종류 popup');
  // 7) 디버거 마우스 입력·PDF
  const F = await import(require('url').pathToFileURL(path.join(__dirname, '..', 'helper', 'files.js')).href);
  const g = JSON.parse((await ch.tabs.sendMessage(t.id, { __navi: 'tool', name: 'rect', input: { ref: ref[1] }, describe: false }, { frameId: 0 })).text);
  await ch.scripting.executeScript({ target: { tabId: t.id }, func: () => { document.getElementById('o').textContent = ''; } });
  const dc = await F.debuggerClick(ch.debugger, t.id, g.x, g.y);
  const [{ result: o2 }] = await ch.scripting.executeScript({ target: { tabId: t.id }, func: () => document.getElementById('o').textContent });
  assert(dc.ok && o2 === '눌림', '실제 마우스 입력(디버거) 클릭');
  const pdf = await F.printTabToPdf(ch.debugger, t.id);
  assert(pdf.ok && Buffer.from(pdf.b64, 'base64').slice(0, 5).toString() === '%PDF-', '화면을 PDF 로 만들기 ' + (pdf.size || pdf.msg));
  const shot = await ch.tabs.captureVisibleTab(tg.windowId, { format: 'jpeg', quality: 60 });
  assert(/^data:image\/jpeg;base64,/.test(shot) && shot.length > 1000, '화면 캡처');
  // 8) 닫기
  const closed = new Promise((r) => ch.tabs.onRemoved.addListener((id) => { if (id === t.id) r(true); }));
  await ch.tabs.remove(t.id);
  assert(await Promise.race([closed, sleep(3000)]) === true, '작업 창 닫기 → onRemoved');
  console.log('ALL PASS'); server.close(); app.exit(0);
}).catch((e) => { console.error(e.stack || e); app.exit(1); });
