/**
 * tests/test-quota-migrate.test.mjs — 테스트 계정 한도(무료 이용 100원 또는 24시간 중 먼저)·차단, 정식 계정으로 데이터 이동 단위 시험(네트워크 없음).
 * 실행: node --test tests/test-quota-migrate.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { quotaConfig, evaluate, getStatus, startFree, setPlan, addSpend, blockedMessage, setPaid, consumeCredit, creditOf, addBonus, peek, limitOf } from '../src/worker/test-quota.js';
import { migrateTestData, mergeKmailSettings, MIGRATION_TARGETS } from '../src/worker/test-migrate.js';

const H = 3600 * 1000;
const fakeKv = () => { const m = new Map(); return { m, get: async k => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } }; };
const CFG = quotaConfig({ FREE_TRIAL_KRW: "100", FREE_TRIAL_HOURS: "72" });             // 로직 시험은 한도 100원으로 고정(실제 기본값은 1000원 — 아래 첫 시험)

test('quotaConfig: 기본값 1000원·720시간(30일), 환경 변수로 바꿀 수 있고 옛 변수는 무시한다', () => {
  const D = quotaConfig({});
  assert.equal(D.limitKrw, 1000); assert.equal(D.freeHours, 720); assert.equal(D.freeMs, 720 * H); assert.equal(D.graceMs, 0);
  const c = quotaConfig({ FREE_TRIAL_KRW: '300', FREE_TRIAL_HOURS: '12' });
  assert.equal(c.limitKrw, 300); assert.equal(c.freeMs, 12 * H);
  assert.equal(quotaConfig({ FREE_TRIAL_KRW: 'abc', FREE_TRIAL_HOURS: '' }).limitKrw, 1000);
  assert.equal(quotaConfig({ TEST_QUOTA_KRW: '300', TEST_GRACE_HOURS: '24' }).limitKrw, 1000);   // 옛 변수가 남아 있어도 무시
  assert.equal(CFG.limitKrw, 100);                                                           // 이 파일의 로직 시험용 고정값
});




test('무료 플랜·체험 삭제(2026-11-30): 플랜이 없으면 사용액·시간과 관계없이 종량제(payg) — 무료도 차단 상태도 아니다', () => {
  const t0 = 1_700_000_000_000;
  for (const st of [null, { spent_krw: 0, started_at: t0 }, { spent_krw: 99999, started_at: t0 - 9000 * H, bonus_krw: 500, plan: 'free' }]) {
    const ev = evaluate(st, t0, CFG);
    assert.deepEqual([ev.status, ev.phase, ev.plan], ['active', 'payg', null]);
    assert.equal('limit_krw' in ev, false);
  }
});

test('저장 플랜(p1): AI 는 GDC 차감(payg), 대화 Openhash 는 적용. AI 플랜도 적용, 플랜이 없거나 지나면 미적용', async () => {
  const kv = fakeKv(); const t0 = 1_700_000_000_000;
  await setPaid(kv, 'm1', 'p1', t0 + 30 * 24 * H, t0, 0);
  const ev = await getStatus(kv, 'm1', t0 + H, CFG);
  assert.deepEqual([ev.status, ev.phase, ev.tier, ev.openhash], ['active', 'payg', 'p1', true]);
  const late = await getStatus(kv, 'm1', t0 + 31 * 24 * H, CFG);
  assert.deepEqual([late.phase, late.openhash], ['payg', false]);
  await setPaid(kv, 'm2', 'p50', t0 + 30 * 24 * H, t0, 100);
  assert.equal((await getStatus(kv, 'm2', t0 + H, CFG)).openhash, true);
  await consumeCredit(kv, 'm2', 100000, t0 + H, CFG);   // 잔액을 다 써도 가입 기간에는 적용되고, AI 는 GDC 에서 차감(payg)
  const used = await getStatus(kv, 'm2', t0 + 2 * H, CFG);
  assert.deepEqual([used.status, used.phase, used.openhash], ['active', 'payg', true]);
});

test('addSpend: 0원·음수·KV 없음은 아무 일도 하지 않는다(차단 쪽으로 실패하지 않는다)', async () => {
  const kv = fakeKv();
  assert.equal(await addSpend(kv, 'g2', 0, 1, CFG), null);
  assert.equal(await addSpend(kv, 'g2', -5, 1, CFG), null);
  assert.equal(await addSpend(null, 'g2', 10, 1, CFG), null);
  assert.equal(kv.m.size, 0);
  assert.equal((await getStatus(null, 'g2', 1, CFG)).status, 'active');
});


test('addSpend: 같은 정산 키는 한 번만 센다(같은 KV 항목에 최근 키 30개 보관), 키가 없으면 매번 센다', async () => {
  const kv = fakeKv(); const t0 = 1_700_000_000_000; let writes = 0; const put = kv.put; kv.put = async (k, v) => { writes++; return put(k, v); };
  await addSpend(kv, 'gd', 10, t0, CFG, 'k1'); await addSpend(kv, 'gd', 10, t0, CFG, 'k1'); await addSpend(kv, 'gd', 10, t0, CFG, 'k1');
  assert.equal(JSON.parse(kv.m.get('hondi:test_quota:gd')).spent_krw, 10); assert.equal(writes, 1);
  await addSpend(kv, 'gd', 5, t0, CFG, 'k2'); assert.equal(JSON.parse(kv.m.get('hondi:test_quota:gd')).spent_krw, 15);
  await addSpend(kv, 'gd', 1, t0, CFG); await addSpend(kv, 'gd', 1, t0, CFG); assert.equal(JSON.parse(kv.m.get('hondi:test_quota:gd')).spent_krw, 17);
  for (let i = 0; i < 40; i++) await addSpend(kv, 'gd', 0.1, t0, CFG, 'x' + i);
  assert.ok(JSON.parse(kv.m.get('hondi:test_quota:gd')).recent.length <= 30);
});

test('blockedMessage: 끝난 이유(비용/시간)에 맞는 문구와 유료 회원 전환 안내', () => {
  const m = blockedMessage({ limit_krw: 100, free_hours: 24, ended_reason: 'spent' });
  assert.match(m, /100원/); assert.match(m, /유료 회원/); assert.match(m, /정식 아이디/);
  assert.match(blockedMessage({ limit_krw: 100, free_hours: 24, ended_reason: 'time' }), /24시간/);
});


test('플랜 잔액: 만료 없이 이월되고, 입금할 때마다 더해지며, 모자라면 남은 만큼만 처리한다(멈추지 않는다)', async () => {
  const kv = fakeKv(); const t0 = 1_700_000_000_000; const D = 24 * H;
  await setPaid(kv, 'u1', 'p100', t0 + 30 * D, t0, 5000);
  assert.equal(await consumeCredit(kv, 'u1', 4000, t0 + H, CFG), 4000);
  let ev = await getStatus(kv, 'u1', t0 + 31 * D, CFG);                      // 기간이 끝나도 잔액은 남는다
  assert.deepEqual([ev.status, ev.phase, ev.tier, ev.openhash, ev.credit_krw], ['active', 'paid', null, false, 1000]);
  await setPaid(kv, 'u1', 'p200', t0 + 61 * D, t0 + 31 * D, 8000);           // 다른 플랜으로 입금해도 남은 잔액에 더한다
  ev = await getStatus(kv, 'u1', t0 + 31 * D, CFG);
  assert.deepEqual([ev.credit_krw, ev.included_krw, ev.used_krw, ev.tier], [9000, 9000, 0, 'p200']);
  await setPaid(kv, 'u1', 'p200', t0 + 91 * D, t0 + 32 * D, 8000);           // 같은 플랜 연장 입금도 더한다
  assert.equal((await getStatus(kv, 'u1', t0 + 32 * D, CFG)).credit_krw, 17000);
  assert.equal(await consumeCredit(kv, 'u1', 17010, t0 + 33 * D, CFG), 17000);   // 모자라는 10원은 호출한 쪽이 GDC 에서 차감
  ev = await getStatus(kv, 'u1', t0 + 33 * D, CFG);
  assert.deepEqual([ev.status, ev.phase, ev.credit_krw], ['active', 'payg', 0]);
  assert.equal(await consumeCredit(kv, 'u1', 5, t0 + 34 * D, CFG), 0);
  assert.equal(await consumeCredit(kv, 'nobody', 5, t0, CFG), 0);
});

test('플랜 잔액: 같은 정산 키는 한 번만 빼고, 정액 요금은 전액일 때만 잔액에서 처리한다', async () => {
  const kv = fakeKv(); const t0 = 1_700_000_000_000; const D = 24 * H;
  await setPaid(kv, 'u3', 'p100', t0 + 30 * D, t0, 100);
  assert.equal(await consumeCredit(kv, 'u3', 150, t0, CFG, null, true), 0);
  assert.equal(await consumeCredit(kv, 'u3', 60, t0, CFG, 'k1'), 60);
  assert.equal(await consumeCredit(kv, 'u3', 60, t0, CFG, 'k1'), 60);
  assert.equal(await consumeCredit(kv, 'u3', 60, t0, CFG, 'k2'), 40);
  assert.equal(await consumeCredit(kv, 'u3', 60, t0, CFG, 'k2'), 40);
  assert.equal((await getStatus(kv, 'u3', t0, CFG)).phase, 'payg');
});

test('옛 기록(30일마다 다시 채우던 방식)은 남은 양과 미리 입금해 둔 기간만큼 잔액으로 바꾼다', async () => {
  const t0 = 1_700_000_000_000; const D = 24 * H;
  const base = { started_at: t0, tier: 'p100', inc_krw: 1000, inc_used: 300, period_start: t0, extra_on: false };
  assert.equal(creditOf({ ...base, paid_until: t0 + 30 * D }, t0 + D, CFG), 700);        // 이용 중
  assert.equal(creditOf({ ...base, paid_until: t0 + 60 * D }, t0 + D, CFG), 1700);       // 다음 기간까지 입금
  assert.equal(creditOf({ ...base, paid_until: t0 + 60 * D }, t0 + 31 * D, CFG), 1000);  // 새 기간은 지난 사용분과 무관
  assert.equal(creditOf({ ...base, paid_until: t0 + 30 * D }, t0 + 90 * D, CFG), 700);   // 끝난 입금 플랜의 남은 양
  assert.equal(creditOf({ ...base, inc_krw: undefined, paid_until: t0 + 30 * D }, t0 + 90 * D, CFG), 0);   // 입금 없이 지정했던 끝난 기록
  const kv = fakeKv();
  await kv.put('hondi:test_quota:old', JSON.stringify({ ...base, paid_until: t0 + 30 * D }));
  assert.equal(await consumeCredit(kv, 'old', 200, t0 + D, CFG), 200);
  const st = JSON.parse(kv.m.get('hondi:test_quota:old'));
  assert.deepEqual(st.lots.map(l => [l.left, l.paid]), [[500, null]]); assert.equal('inc_used' in st, false); assert.equal('extra_on' in st, false);
});

test('관리자 지정: 새로 가입시키면 등급 기본값을 더하고, 기간 연장은 더하지 않으며, 해제하면 잔액이 없어진다', async () => {
  const kv = fakeKv(); const t0 = 1_700_000_000_000; const D = 24 * H;
  await setPaid(kv, 'u2', 'p100', t0 + 30 * D, t0, 0, CFG);
  const first = (await getStatus(kv, 'u2', t0 + H, CFG)).credit_krw;
  assert.equal(first, CFG.included.p100);
  await setPaid(kv, 'u2', 'p100', t0 + 60 * D, t0 + 2 * H, 0, CFG);
  assert.equal((await getStatus(kv, 'u2', t0 + 3 * H, CFG)).credit_krw, first);
  await setPaid(kv, 'u2', null, 0, t0 + 6 * H);
  const ev = await getStatus(kv, 'u2', t0 + 7 * H, CFG);
  assert.deepEqual([ev.phase, ev.tier ?? null, ev.credit_krw ?? 0], ['payg', null, 0]);
  assert.equal(quotaConfig({ PLAN_INCLUDED_KRW: '{"p10":7000}' }).included.p10, 7000);
  assert.equal(quotaConfig({ PLAN_INCLUDED_KRW: 'oops' }).included.p10, 5000);
});

test('유효기간 3년 · 선입선출 · 환불: 이월된 이전 입금분도 남은 비율만큼 환불액을 계산한다', async () => {
  const kv = fakeKv(); const D = 24 * H; const t0 = Date.parse('2026-12-01T00:00:00Z'), t1 = Date.parse('2027-06-01T00:00:00Z');
  await setPaid(kv, 'r', 'p100', t0 + 30 * D, t0, 1000, CFG, 1980);
  await setPaid(kv, 'r', 'p200', t1 + 30 * D, t1, 2000, CFG, 3520);
  await consumeCredit(kv, 'r', 400, t1 + H, CFG);                                       // 먼저 입금한 것에서 뺀다
  let ev = await getStatus(kv, 'r', t1 + 2 * H, CFG);
  assert.deepEqual(ev.lots.map(l => [l.left_krw, l.paid_krw, l.refund_krw]), [[600, 1980, 1188], [2000, 3520, 3520]]);
  assert.deepEqual([ev.credit_krw, ev.refund_krw, ev.refund_needs_check], [2600, 4708, false]);
  assert.equal(ev.credit_expires_at, '2029-12-01T00:00:00.000Z');
  const exp = Date.parse('2029-12-01T00:00:00Z');
  assert.equal((await getStatus(kv, 'r', exp - 1, CFG)).credit_krw, 2600);
  ev = await getStatus(kv, 'r', exp, CFG);                                              // 3년이 지난 입금분은 쓰지도 환불하지도 않는다
  assert.deepEqual([ev.credit_krw, ev.refund_krw, ev.included_krw, ev.used_krw], [2000, 3520, 2400, 400]);   // 만료분 600 은 사용분으로 치지 않는다
  assert.equal(await consumeCredit(kv, 'r', 100, exp + 1, CFG), 100);
  ev = await getStatus(kv, 'r', exp + 2, CFG);
  assert.deepEqual([ev.credit_krw, ev.included_krw, ev.used_krw, ev.lots.length], [1900, 2400, 500, 1]);
  assert.equal((await getStatus(kv, 'r', Date.parse('2030-06-01T00:00:00Z'), CFG)).phase, 'payg');
});

test('환불액: 금액 없는 관리자 지정분은 0, 낸 금액 기록이 없는 옛 입금분은 확인 필요로 표시한다', async () => {
  const kv = fakeKv(); const t0 = 1_700_000_000_000;
  await setPaid(kv, 'a', 'p100', t0 + 1000, t0, 0, CFG);
  let ev = await getStatus(kv, 'a', t0, CFG);
  assert.deepEqual([ev.refund_krw, ev.refund_needs_check], [0, false]);
  await kv.put('hondi:test_quota:b', JSON.stringify({ started_at: t0, tier: 'p100', paid_until: t0 + 1000, credit_krw: 700, credit_base: 1000, credit_since: t0 }));   // 직전 배포 형식
  ev = await getStatus(kv, 'b', t0, CFG);
  assert.deepEqual([ev.credit_krw, ev.included_krw, ev.refund_krw, ev.refund_needs_check], [700, 1000, 0, true]);
  assert.equal(await consumeCredit(kv, 'b', 100, t0, CFG), 100);
  assert.equal((await getStatus(kv, 'b', t0, CFG)).credit_krw, 600);
});

// ── 데이터 이동 ────────────────────────────────────────────
function fakeL1(db, opts = {}) {
  const calls = [];
  const l1 = async (path, init = {}) => {
    calls.push(`${init.method || 'GET'} ${path.split('?')[0]}`);
    const m = path.match(/^\/api\/collections\/([a-z_]+)\/records(?:\/([^/?]+))?/);
    const [, col, id] = m;
    if (opts.missing && opts.missing.includes(col)) return new Response('{}', { status: 404 });
    const rows = db[col] || [];
    if ((init.method || 'GET') === 'GET') {
      const raw = decodeURIComponent(path).match(/filter=(.*?)&perPage/)[1];            // 예: owner='T' && id!='c1'
      const conds = [...raw.matchAll(/([a-z_]+)(!?=)'((?:\\'|[^'])*)'/g)].map(m => ({ f: m[1], neg: m[2] === '!=', v: m[3].replace(/\\'/g, "'") }));
      const q = new URL('http://x' + path).searchParams;
      const perPage = Number(q.get('perPage')) || 30, page = Number(q.get('page')) || 1;
      const hit = rows.filter(r => conds.every(c => c.neg ? r[c.f] !== c.v : r[c.f] === c.v));
      return new Response(JSON.stringify({ items: hit.slice((page - 1) * perPage, page * perPage).map(r => ({ id: r.id, ...r })), totalItems: hit.length, totalPages: Math.max(1, Math.ceil(hit.length / perPage)) }), { status: 200 });
    }
    const body = JSON.parse(init.body);
    const row = rows.find(r => r.id === id);
    if (opts.failIds && opts.failIds.includes(id)) return new Response('{"message":"unique"}', { status: 400 });
    Object.assign(row, body);
    return new Response(JSON.stringify(row), { status: 200 });
  };
  return { l1, calls };
}
const T = 'test-guid', F = 'formal-guid';
const mkDb = () => ({
  kmail_contacts: Array.from({ length: 450 }, (_, i) => ({ id: 'c' + i, owner_user_guid: i % 10 === 0 ? 'someone-else' : T })),
  kmail_campaigns: [{ id: 'k1', owner_user_guid: T }, { id: 'k2', owner_user_guid: F }],
  kplan_plans: [{ id: 'p1', guid: T }],
});

test('migrateTestData: 테스트 guid 소유분만 정식 guid로 바꾸고, 남의 것·정식 계정 것은 건드리지 않는다', async () => {
  const db = mkDb(); const { l1 } = fakeL1(db);
  const r = await migrateTestData({ l1, fromGuid: T, toGuid: F });
  const mine = 450 - 45;
  assert.equal(r.done, true); assert.equal(r.clean, true);
  assert.equal(r.totals.moved, mine + 1 + 1);
  assert.equal(db.kmail_contacts.filter(x => x.owner_user_guid === T).length, 0);
  assert.equal(db.kmail_contacts.filter(x => x.owner_user_guid === 'someone-else').length, 45);
  assert.equal(db.kmail_campaigns.find(x => x.id === 'k2').owner_user_guid, F);
  assert.equal(db.kplan_plans[0].guid, F);
});

test('migrateTestData: 다시 실행해도 안전하다(이미 옮긴 것은 0건)', async () => {
  const db = mkDb(); const { l1 } = fakeL1(db);
  await migrateTestData({ l1, fromGuid: T, toGuid: F });
  const again = await migrateTestData({ l1, fromGuid: T, toGuid: F });
  assert.equal(again.totals.found, 0); assert.equal(again.totals.moved, 0); assert.equal(again.done, true);
});

test('migrateTestData: dry-run은 건수만 세고 아무것도 바꾸지 않는다', async () => {
  const db = mkDb(); const { l1, calls } = fakeL1(db);
  const r = await migrateTestData({ l1, fromGuid: T, toGuid: F, dryRun: true });
  assert.equal(r.totals.found, 405 + 1 + 1); assert.equal(r.totals.moved, 0);
  assert.ok(!calls.some(c => c.startsWith('PATCH')));
  assert.equal(db.kmail_contacts.filter(x => x.owner_user_guid === T).length, 405);
});

test('migrateTestData: 하위 요청 한도를 넘으면 done=false와 next_index로 멈추고, 그 값을 startIndex로 이어서 호출하면 끝낸다', async () => {
  const db = mkDb(); const { l1 } = fakeL1(db);
  const first = await migrateTestData({ l1, fromGuid: T, toGuid: F, maxRequests: 100 });
  assert.equal(first.done, false); assert.ok(first.requests_used <= 100); assert.ok(first.next_index >= 0 && first.next_index < first.total_targets);
  let guard = 0, last = first;
  while (!last.done && guard++ < 50) last = await migrateTestData({ l1, fromGuid: T, toGuid: F, maxRequests: 100, startIndex: last.next_index });
  assert.equal(last.done, true);
  assert.equal(db.kmail_contacts.filter(x => x.owner_user_guid === T).length, 0);
});

test('migrateTestData: 예산이 대상 컬렉션 수(26)보다 작아도 반드시 끝난다(작은 예산 22, 극단적으로 6)', async () => {
  for (const budget of [22, 12, 6]) {
    const db = mkDb(); db.kcleaner_reports = Array.from({ length: 30 }, (_, i) => ({ id: 'kc' + i, user_guid: T }));   // 맨 뒤쪽 대상에도 데이터
    const { l1 } = fakeL1(db);
    let cursor = 0, calls = 0, moved = 0, r;
    do { r = await migrateTestData({ l1, fromGuid: T, toGuid: F, maxRequests: budget, startIndex: cursor }); moved += r.totals.moved; cursor = r.next_index; calls++; } while (!r.done && calls < 500);
    assert.equal(r.done, true, `예산 ${budget}에서 끝나지 않음`);
    assert.equal(moved, 405 + 1 + 1 + 30, `예산 ${budget}에서 옮긴 수`);
    assert.equal(db.kcleaner_reports.filter(x => x.user_guid === T).length, 0);
    assert.ok(calls < 500);
  }
});

test('migrateTestData: 레코드가 아주 많아도(5,000건) 예산 22로 끝난다 — 목록 읽기에 예산을 다 쓰지 않는다', async () => {
  const db = { kmail_contacts: Array.from({ length: 5000 }, (_, i) => ({ id: 'c' + i, owner_user_guid: T })) };
  const { l1 } = fakeL1(db);
  let cursor = 0, calls = 0, moved = 0, r;
  do { r = await migrateTestData({ l1, fromGuid: T, toGuid: F, maxRequests: 22, startIndex: cursor }); moved += r.totals.moved; cursor = r.next_index; calls++; } while (!r.done && calls < 1000);
  assert.equal(r.done, true); assert.equal(moved, 5000);
  assert.equal(db.kmail_contacts.filter(x => x.owner_user_guid === T).length, 0);
});

test('migrateTestData: 옮길 수 없는 레코드가 많아도 멈추거나 되풀이하지 않고, 나머지는 옮긴다', async () => {
  const db = { kmail_contacts: Array.from({ length: 300 }, (_, i) => ({ id: 'c' + i, owner_user_guid: T })) };
  const { l1 } = fakeL1(db, { failIds: ['c0', 'c1', 'c2'] });
  let cursor = 0, calls = 0, moved = 0, failed = 0, r;
  do { r = await migrateTestData({ l1, fromGuid: T, toGuid: F, maxRequests: 22, startIndex: cursor }); moved += r.totals.moved; failed += r.totals.failed; cursor = r.next_index; calls++; } while (!r.done && calls < 1000);
  assert.equal(r.done, true); assert.equal(moved, 297); assert.ok(failed >= 3);
  assert.deepEqual(db.kmail_contacts.filter(x => x.owner_user_guid === T).map(x => x.id).sort(), ['c0', 'c1', 'c2']);
});

test('migrateTestData: 한 호출은 예산을 넘지 않고, 이미 끝낸 대상은 다시 조회하지 않는다', async () => {
  const db = mkDb(); const { l1, calls } = fakeL1(db);
  const r1 = await migrateTestData({ l1, fromGuid: T, toGuid: F, maxRequests: 22 });
  assert.ok(r1.requests_used <= 22); assert.ok(calls.length <= 22);
  const n1 = calls.length; const r2 = await migrateTestData({ l1, fromGuid: T, toGuid: F, maxRequests: 22, startIndex: r1.next_index });
  const listsOfFirstTargets = calls.slice(n1).filter(c => c === 'GET /api/collections/kmail_blocklist/records').length;
  assert.equal(listsOfFirstTargets, 0, '앞에서 끝낸 대상이 다시 조회됨');
  assert.ok(r2.requests_used <= 22);
});

test('migrateTestData: dry-run도 커서로 나눠 세면 합계가 같다', async () => {
  const db = mkDb(); const { l1 } = fakeL1(db);
  const whole = await migrateTestData({ l1, fromGuid: T, toGuid: F, dryRun: true, maxRequests: 500 });
  let cursor = 0, found = 0, r, n = 0;
  do { r = await migrateTestData({ l1, fromGuid: T, toGuid: F, dryRun: true, maxRequests: 10, startIndex: cursor }); found += r.totals.found; cursor = r.next_index; n++; } while (!r.done && n < 50);
  assert.equal(found, whole.totals.found); assert.ok(n > 1);
});

test('migrateTestData: 범위를 벗어난 startIndex는 안전하게 처리한다', async () => {
  const db = mkDb(); const { l1 } = fakeL1(db);
  const r = await migrateTestData({ l1, fromGuid: T, toGuid: F, startIndex: 9999 });
  assert.equal(r.done, true); assert.equal(r.totals.found, 0);
  const r2 = await migrateTestData({ l1, fromGuid: T, toGuid: F, startIndex: -5, dryRun: true });
  assert.ok(r2.totals.found > 0);
});

test('migrateTestData: 일부 레코드가 실패해도 나머지는 옮기고, 실패는 보고한다(clean=false)', async () => {
  const db = mkDb(); const { l1 } = fakeL1(db, { failIds: ['c1'] });
  const r = await migrateTestData({ l1, fromGuid: T, toGuid: F });
  assert.equal(r.clean, false); assert.equal(r.totals.failed, 1);
  assert.equal(db.kmail_contacts.find(x => x.id === 'c1').owner_user_guid, T);
  assert.equal(db.kmail_contacts.find(x => x.id === 'c2').owner_user_guid, F);
});

test('migrateTestData: 없는 컬렉션은 건너뛰고, 같은 guid·빈 guid는 거부한다', async () => {
  const db = mkDb(); const { l1 } = fakeL1(db, { missing: ['kmail_rules', 'school_progress'] });
  const r = await migrateTestData({ l1, fromGuid: T, toGuid: F });
  assert.equal(r.results.find(x => x.collection === 'kmail_rules').skipped, 'collection-missing');
  assert.equal(r.done, true);
  await assert.rejects(() => migrateTestData({ l1, fromGuid: T, toGuid: T }));
  await assert.rejects(() => migrateTestData({ l1, fromGuid: '', toGuid: F }));
});

test('MIGRATION_TARGETS: 돈·키·기록 컬렉션은 목록에 없다', () => {
  const names = MIGRATION_TARGETS.map(t => t.c);
  for (const bad of ['blocks', 'charge_requests', 'ledger_entries', 'virtual_accounts', 'gdc_keys', 'pdv_records', 'user_llm_keys', 'user_subscriptions', 'ai_usage_log', 'kmail_send_log', 'profiles', 'tx_hash_chain', 'bridge_in', 'bridge_out']) {
    assert.ok(!names.includes(bad), bad + ' 는 옮기면 안 됩니다');
  }
  assert.equal(new Set(names).size, names.length);
});

test('mergeKmailSettings: 정식 쪽이 비었거나 기본값일 때만 채우고 mail_id는 건드리지 않는다', async () => {
  const db = { kmail_user_settings: [
    { id: 's1', owner_user_guid: T, signature_text: '푸른바다 드림', sender_display_name: '푸른', auto_reply_text: '휴가 중', auto_reply_until: '', mail_id: 'tt-test' },
    { id: 's2', owner_user_guid: F, signature_text: '', sender_display_name: '나비 K-Mail', auto_reply_text: '이미 있음', mail_id: 'a3f09c1e' },
  ] };
  const { l1 } = fakeL1(db);
  const r = await mergeKmailSettings({ l1, fromGuid: T, toGuid: F });
  assert.equal(r.merged, true); assert.deepEqual(r.fields.sort(), ['sender_display_name', 'signature_text']);
  const f = db.kmail_user_settings[1];
  assert.equal(f.signature_text, '푸른바다 드림'); assert.equal(f.sender_display_name, '푸른');
  assert.equal(f.auto_reply_text, '이미 있음'); assert.equal(f.mail_id, 'a3f09c1e');
});

test('mergeKmailSettings: 정식 계정의 설정 행이 없으면 아무것도 만들지 않는다', async () => {
  const db = { kmail_user_settings: [{ id: 's1', owner_user_guid: T, signature_text: 'x' }] };
  const { l1, calls } = fakeL1(db);
  const r = await mergeKmailSettings({ l1, fromGuid: T, toGuid: F });
  assert.equal(r.merged, false); assert.equal(r.reason, 'no-target');
  assert.ok(!calls.some(c => c.startsWith('PATCH') || c.startsWith('POST')));
});

// ── 계정별 추가 무료 한도(2026-11-19) ──



