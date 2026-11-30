// 지속 저장 장부를 시험하기 위한 도구
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { world, B } from './helpers.js';
import { initLedger, setIssuer, DurableWitness } from '../server/witness.js';

export const CLI = fileURLToPath(new URL('../server/cli.js', import.meta.url));

export async function durableWorld(t, { live = false, people = 0, fund = 100 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'oh2-'));
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const clock = {};
  const W = await world({
    now: live ? Date.now() : 1_800_000_000_000,
    makeLog: async (W, base) => {
      W.logKey = await B.keyFromSeed(seed); clock.now = () => (live ? Date.now() : W.now);
      await initLedger(dir, { net: base.net, log: base.log, attester: base.attester, rpId: base.rpId, origins: base.origins }, { seed, clock: clock.now });
      return DurableWitness.open(dir, { clock: clock.now });
    },
    onBank: async W => { await W.log.close(); await setIssuer(dir, W.bank.who); W.log = await DurableWitness.open(dir, { clock: clock.now }); },
  });
  W.dir = dir; W.clock = clock.now;
  W.reopen = async (o = {}) => { await W.log.close(); W.log = await DurableWitness.open(dir, { clock: clock.now, ...o }); return W.log; };
  W.people = [];
  for (let i = 0; i < people; i++) { if (live) W.now = Date.now(); const p = await W.join(); await W.fund(p, fund); W.people.push(p); }
  t.after(async () => { await W.log.close().catch(() => {}); await rm(dir, { recursive: true, force: true }); });
  return W;
}

export function startServer(dir, extra = []) {
  const child = spawn(process.execPath, [CLI, 'serve', dir, '--port', '0', '--rate', '100000', ...extra], { stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise(r => child.once('exit', (code, signal) => r({ code, signal })));
  let out = '', err = '';
  child.stderr.on('data', d => { err += d; });
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', d => { out += d; const m = out.match(/listening (\d+) size (\d+)/); if (m) resolve({ url: `http://127.0.0.1:${m[1]}`, size: Number(m[2]) }); });
    exited.then(x => reject(new Error(`서버가 켜지지 않음 ${JSON.stringify(x)} ${err}`)));
  });
  return { child, ready, exited, stderr: () => err };
}
