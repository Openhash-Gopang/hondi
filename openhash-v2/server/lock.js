// 한 장부에는 기록자가 하나뿐이어야 한다 (둘이면 장부가 두 갈래가 된다).
// 운영체제가 프로세스 종료 때 자동으로 풀어 주는 이름을 쓴다: 리눅스 추상 소켓, 윈도우 이름 있는 파이프.
// 같은 컴퓨터(같은 네트워크 이름공간) 안에서만 유효하다. 공유 저장소를 여러 컴퓨터에서 열면 안 된다.
import net from 'node:net';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { Reject } from '../lib/base.js';

export async function acquireLock(dir) {
  let real = await realpath(dir); if (process.platform === 'win32') real = real.toLowerCase();
  const tag = 'openhash-v2-' + createHash('sha256').update(real).digest('hex').slice(0, 32);
  let name;
  if (process.platform === 'linux') name = '\0' + tag;
  else if (process.platform === 'win32') name = '\\\\.\\pipe\\' + tag;
  else throw new Reject('LOCK_UNSUPPORTED', process.platform);
  const server = net.createServer(s => s.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', e => reject(e.code === 'EADDRINUSE' ? new Reject('LEDGER_LOCKED', '다른 프로세스가 이 장부를 열고 있습니다') : e));
    server.listen(name, resolve);
  });
  server.unref();
  return () => new Promise(r => server.close(() => r()));
}
