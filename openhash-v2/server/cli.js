#!/usr/bin/env node
// L1 증인 장부 관리 도구
//   node server/cli.js init <폴더> <설정.json>        새 장부와 장부 서명키 만들기
//   node server/cli.js check <폴더> [--anchor 파일]    전부 다시 계산해 확인
//   node server/cli.js set-issuer <폴더> <신원ID>      GDC 발행 신원 지정 (발행 전 한 번)
//   node server/cli.js serve <폴더> [--port 8790] [--host 127.0.0.1] [--origin URL] [--anchor 파일] [--rate 초당접수수]
//   node server/cli.js export <폴더> <bundle.json> <trust.json> [--full]
import { readFile, writeFile } from 'node:fs/promises';
import { initLedger, setIssuer, exportBundle, DurableWitness } from './witness.js';
import { createApi } from './http.js';

const [cmd, ...rest] = process.argv.slice(2);
const pos = [], opt = { anchor: [], origin: [] };
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a === '--full' || a === '--allow-remote') opt[a.slice(2)] = true;
  else if (a.startsWith('--')) { const k = a.slice(2), v = rest[++i]; if (Array.isArray(opt[k])) opt[k].push(v); else opt[k] = v; }
  else pos.push(a);
}
const json = async f => JSON.parse(await readFile(f, 'utf8'));
const anchors = async () => (await Promise.all(opt.anchor.map(json))).flat();
const usage = () => { console.error('사용법: node server/cli.js init|check|set-issuer|serve|export …'); process.exit(2); };

try {
  if (cmd === 'init' && pos.length === 2) {
    const r = await initLedger(pos[0], await json(pos[1]));
    console.log(`장부를 만들었습니다.\n장부 공개키: ${r.logPub}\n이 공개키는 장부 밖(저장소 등)에 따로 남겨 두세요. log.key 는 비밀이며 저장소에 올리면 안 됩니다.`);
  } else if (cmd === 'set-issuer' && pos.length === 2) {
    await setIssuer(pos[0], pos[1]); console.log('발행 신원을 지정했습니다.');
  } else if (cmd === 'check' && pos.length === 1) {
    const w = await DurableWitness.open(pos[0], { anchors: await anchors(), keyPath: opt.key });
    console.log(JSON.stringify({ ok: true, size: w.sth().size, root: w.sth().root, repaired: w.repaired })); await w.close();
  } else if (cmd === 'export' && pos.length === 3) {
    const r = await exportBundle(pos[0], { full: !!opt.full });
    await writeFile(pos[1], JSON.stringify(r.bundle)); await writeFile(pos[2], JSON.stringify(r.trust));
    console.log(opt.full ? '내보냈습니다 (사건 원문 포함 — 공개하지 마세요).' : '내보냈습니다 (해시와 요약값만).');
  } else if (cmd === 'serve' && pos.length === 1) {
    const host = opt.host || '127.0.0.1', port = Number(opt.port || 8790);
    if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !opt['allow-remote']) {
      console.error('외부 주소에 열려면 --allow-remote 를 명시해야 합니다 (앞단에 TLS 중계가 필요합니다).'); process.exit(2);
    }
    const w = await DurableWitness.open(pos[0], {
      anchors: await anchors(), keyPath: opt.key,
      onFatal: e => { console.error('저장 실패로 중단합니다:', e.code || e.message); process.exit(1); },
    });
    if (w.repaired.journal || w.repaired.sths) console.warn('쓰다가 끊긴 꼬리를 .torn 파일로 옮겼습니다.');
    const server = createApi(w, { origins: opt.origin, ...(opt.rate ? { rate: { perSecond: Number(opt.rate), burst: Number(opt.rate) * 2 } } : {}) });
    server.on('error', e => { console.error('서버 오류:', e.code || e.message); process.exit(1); });
    server.listen(port, host, () => console.log(`listening ${server.address().port} size ${w.sth().size}`));
    const beat = setInterval(() => w.heartbeat().catch(() => {}), 60000);
    let stopping = false;
    const stop = async () => { if (stopping) return; stopping = true; clearInterval(beat); server.close(); server.closeAllConnections(); await w.close(); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } else usage();
} catch (e) {
  console.error(`실패: ${e.code || ''} ${e.message}`); process.exit(1);
}
