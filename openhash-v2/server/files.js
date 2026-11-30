// 덧붙이기 전용 파일. 줄 하나가 기록 하나이며, fsync 가 끝나야 기록된 것으로 본다.
import { open, readFile, appendFile, truncate } from 'node:fs/promises';

export class AppendFile {
  constructor(handle) { this.handle = handle; }
  static async open(path) { return new AppendFile(await open(path, 'a', 0o600)); }
  async append(text) {
    const buf = Buffer.from(text, 'utf8');
    for (let off = 0; off < buf.length;) off += (await this.handle.write(buf, off, buf.length - off)).bytesWritten;
    await this.handle.sync();                       // 실패하면 다시 시도하지 않는다 (호출자가 중단해야 한다)
  }
  close() { return this.handle.close(); }
}
/** 완성된 줄만 돌려준다. 줄바꿈으로 끝나지 않은 꼬리는 torn 으로 알려 준다. */
export async function readLines(path) {
  const raw = await readFile(path);
  const end = raw.lastIndexOf(10) + 1;
  const body = raw.subarray(0, end).toString('utf8');
  return { lines: body ? body.slice(0, -1).split('\n') : [], goodBytes: end, torn: raw.subarray(end) };
}
/** 쓰다가 끊긴 꼬리는 따로 보관한 뒤 잘라 낸다 (영수증이 나간 적 없는 조각). */
export async function repairTail(path, { goodBytes, torn }) {
  if (!torn.length) return false;
  await appendFile(`${path}.torn`, Buffer.concat([torn, Buffer.from('\n')]), { mode: 0o600 });
  await truncate(path, goodBytes);
  const h = await open(path, 'r+'); try { await h.sync(); } finally { await h.close(); }
  return true;
}
export async function writeDurable(path, text, mode = 0o600) {
  const h = await open(path, 'wx', mode); try { await h.writeFile(text); await h.sync(); } finally { await h.close(); }
}
export async function syncDir(path) {            // 새 파일의 이름까지 디스크에 남긴다 (윈도우는 지원하지 않음)
  let h; try { h = await open(path, 'r'); await h.sync(); } catch (e) { if (process.platform !== 'win32') throw e; } finally { await h?.close(); }
}
