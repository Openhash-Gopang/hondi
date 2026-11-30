// 무료 대화 (D2): 메시지마다 기기가 서명해 대화 사슬에 잇고, 사슬 끝값만 주기적으로 장부에 올린다.
import { must, hashObj, sign, verifySig, canon } from './base.js';
import { DOMAIN } from './event.js';
export async function chatItem(prev, { stream, n, who, commit }, deviceKey) {
  const m = { stream, n, who, device: deviceKey.pub, prev, commit };
  return { m, sig: await sign(DOMAIN.chat, m, deviceKey) };
}
export const chatHead = item => hashObj(DOMAIN.chat, item);
/** @param owner 이 대화 사슬의 주인(끝값 사건의 서명자)
 *  @param authorized(who, device) 끝값 접수 시점의 권한으로 판단해야 한다
 *  @returns 마지막 항목의 끝값. checkpoint.count 뒤의 항목은 아직 장부에 고정되지 않은 구간이다. */
export async function verifyStream(items, checkpoint, owner, authorized) {
  let prev = '';
  for (let i = 0; i < items.length; i++) {
    const { m, sig } = items[i];
    must(canon(Object.keys(m).sort()) === canon(['commit', 'device', 'n', 'prev', 'stream', 'who']), 'CHAT_SCHEMA');
    must(m.stream === checkpoint.stream && m.n === i + 1 && m.prev === prev, 'CHAT_CHAIN');
    must(m.who === owner, 'CHAT_OWNER');
    must(await authorized(m.who, m.device), 'CHAT_DEVICE');
    must(await verifySig(DOMAIN.chat, m, sig, m.device), 'CHAT_SIG');
    prev = await chatHead(items[i]);
    if (i + 1 === checkpoint.count) must(prev === checkpoint.head, 'CHAT_CHECKPOINT');
  }
  must(items.length >= checkpoint.count, 'CHAT_MISSING');
  return prev;
}
