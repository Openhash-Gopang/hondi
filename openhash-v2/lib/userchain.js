// 이용자 장부 (기기에서 실행). 장부는 단말기 한 대에 있고, 내 거래의 확인서를 순서대로 이어 붙인 해시 사슬이다.
// 서버 말을 믿지 않고 직접 검산한다. 다만 상대방 기기가 그 사람의 등록된 열쇠인지는 서버의 확인에 의존한다.
import { must, canon, sign } from './base.js';
import { DOMAIN } from './event.js';
import { checkTxShape, txId, effect, userHead, TX_MAX_LIFE_MS } from './tx.js';
import { checkTxReceipt, txLeafHex, isSplitViewEvidence } from './ledger.js';
import { CLOCK_SKEW_MS } from './rules.js';

/** @param devices 내 기기 공개키 목록(지금 것과 과거 것). 서버가 알려 준 값이 아니라 기기·백업에서 가져온다. */
export const newUserLedger = (who, devices) => ({ who, devices: [...devices], seq: 0, head: '', balance: 0, receipts: [] });
/** 새 기기로 장부를 옮겨 이어 갈 때 그 기기의 공개키를 더한다 */
export const addOwnDevice = (ledger, pub) => ledger.devices.includes(pub) ? ledger : { ...ledger, devices: [...ledger.devices, pub] };
export function roleOf(body, who) { const r = body.A.who === who ? 'A' : body.B.who === who ? 'B' : null; must(r, 'NOT_MY_TX'); return r; }

/** 서명하기 전에 내 칸과 잔액을 확인한다. 상대가 만든 초안은 반드시 이것을 거쳐야 한다.
 *  (금액·상대·내용이 내가 뜻한 것인지는 화면에서 사용자가 확인한다.) */
export function checkBeforeSign(ledger, body, device, now) {
  checkTxShape({ b: body, sa: 'A', sb: 'A' });
  const role = roleOf(body, ledger.who), mine = body[role];
  must(mine.seq === ledger.seq && mine.prev === ledger.head, 'STALE_HEAD');
  must(mine.device === device, 'NOT_MY_DEVICE');
  must(ledger.balance + effect(body)[role] >= 0, 'INSUFFICIENT');
  must(body.created <= now + CLOCK_SKEW_MS && now <= body.expires && body.expires - body.created <= TX_MAX_LIFE_MS, 'TX_LIFETIME');
  return role;
}

/** 확인서를 검산해 내 장부에 이어 붙인 새 장부를 돌려준다. 이미 기록한 거래면 그대로 돌려준다.
 *  빠뜨린 확인서가 있으면(RECEIPT_GAP) 앞의 것부터 받아 기록해야 한다. */
export async function record(ledger, rc, logPub) {
  must(await checkTxReceipt(rc, logPub), 'BAD_RECEIPT');
  const body = rc.core.tx.b, role = roleOf(body, ledger.who), mine = body[role];
  must(ledger.devices.includes(mine.device), 'NOT_MY_DEVICE');            // 서버가 다른 열쇠로 내 서명을 꾸민 확인서는 받지 않는다
  if (mine.seq < ledger.seq) { must(ledger.receipts[mine.seq].txid === rc.txid, 'LEDGER_CONFLICT'); return ledger; }
  must(mine.seq === ledger.seq, 'RECEIPT_GAP');
  must(mine.prev === ledger.head, 'LEDGER_CONFLICT');
  for (const old of ledger.receipts) must(!(await isSplitViewEvidence(old.sth, rc.sth, logPub)), 'SPLIT_VIEW');
  const balance = ledger.balance + effect(body)[role];
  must(Number.isSafeInteger(balance) && balance >= 0, 'LEDGER_CONFLICT');
  const head = await userHead(ledger.who, mine.seq, mine.prev, rc.txid, await txLeafHex(rc.core));
  return { ...ledger, seq: ledger.seq + 1, head, balance, receipts: [...ledger.receipts, rc] };
}

/** 보관·백업한 장부 전체를 처음부터 다시 검산한다. */
export async function verifyUserLedger(ledger, logPub) {
  let l = newUserLedger(ledger.who, ledger.devices);
  for (const rc of ledger.receipts) { const before = l.seq; l = await record(l, rc, logPub); must(l.seq === before + 1, 'LEDGER_CONFLICT'); }
  must(l.seq === ledger.seq && l.head === ledger.head && l.balance === ledger.balance, 'LEDGER_CONFLICT');
  return l;
}

/** 서버에 내 확인서를 다시 요청하는 전송 객체 */
export async function fetchRequest({ net, log, who, from_seq, time }, deviceKey) {
  const q = { net, log, who, device: deviceKey.pub, from_seq, time };
  return canon({ q, sig: await sign(DOMAIN.fetch, q, deviceKey) });
}
