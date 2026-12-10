import test from 'node:test';
import assert from 'node:assert/strict';
import { nextKind, activeBlock, buildSanction, canAppeal, sanctionView, SUSPEND_DAYS, APPEAL_DAYS, DAY } from '../src/worker/agency-sanction.js';
import { makeAgencyProposalHandler } from '../src/worker/agency-proposal-handler.js';
import { WARN_VER } from '../src/worker/agency-proposal.js';

const T0 = Date.parse('2026-12-10T00:00:00Z');

test('단계: 경고 → 정지 → 제명, 중대 사유는 바로 제명, 해제된 이력은 세지 않는다', () => {
  assert.equal(nextKind([]), 'warn');
  assert.equal(nextKind([{ kind: 'warn', status: 'active' }]), 'suspend');
  assert.equal(nextKind([{ kind: 'warn', status: 'active' }, { kind: 'suspend', status: 'active' }]), 'expel');
  assert.equal(nextKind([{ kind: 'warn', status: 'lifted' }]), 'warn');
  assert.equal(nextKind([], true), 'expel');
});

test('정지는 30일 뒤 풀리고 제명은 풀리지 않으며 경고는 막지 않는다', () => {
  const sus = buildSanction({ by: 'h', kind: 'suspend', reason: 'x', nowMs: T0 });
  assert.equal(SUSPEND_DAYS, 30); assert.equal(APPEAL_DAYS, 14);
  assert.ok(activeBlock([{ ...sus }], T0 + 29 * DAY));
  assert.equal(activeBlock([{ ...sus }], T0 + 31 * DAY), null);
  assert.ok(activeBlock([buildSanction({ by: 'h', kind: 'expel', reason: 'x', nowMs: T0 })], T0 + 900 * DAY));
  assert.equal(activeBlock([buildSanction({ by: 'h', kind: 'warn', reason: 'x', nowMs: T0 })], T0), null);
  assert.equal(activeBlock([{ ...sus, status: 'lifted' }], T0), null);
});

test('이의 신청: 14일 안에 한 번만', () => {
  const s = buildSanction({ by: 'h', kind: 'expel', reason: 'x', nowMs: T0 });
  assert.equal(canAppeal(s, T0 + 13 * DAY).ok, true);
  assert.equal(canAppeal(s, T0 + 15 * DAY).code, 'APPEAL_EXPIRED');
  assert.equal(canAppeal({ ...s, appeal_at: '2026-12-11' }, T0 + DAY).code, 'ALREADY_APPEALED');
  assert.equal(canAppeal({ ...s, status: 'lifted' }, T0).code, 'NOT_ACTIVE');
  const v = sanctionView({ ...s, id: 'a', by: 'secret', appeal_note: '비공개 메모' }, T0);
  assert.ok(!('by' in v)); assert.equal(v.appeal_note, ''); assert.equal(v.blocking, true);   // 결정 전에는 메모를 내보내지 않는다
});

function mk(init = []) {
  const db = { prop: [{ id: 'prop00000000001', by: 'U'.padEnd(32, '0') }], san: init.map((x, i) => ({ id: 'san0000000000' + String(i + 10), ...x })) };
  const kAuth = { resolveGuid: async (env, b) => (b.phone_verify_token === 'good' ? { ok: true, guid: 'G1' } : { ok: false, status: 400, code: 'LOGIN_REQUIRED', message: '로그인' }) };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url), m = init.method || 'GET', R = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
    if (u.includes('/profiles/records')) return R({ items: [{ real_name: '도영민' }] });
    if (u.includes('/proposer_sanctions/records')) {
      const id = u.split('/records/')[1]?.split('?')[0];
      if (m === 'POST') { const r = { id: 'san00000000099x', ...JSON.parse(init.body) }; db.san.push(r); return R(r); }
      if (m === 'PATCH') { const r = db.san.find((x) => x.id === id); Object.assign(r, JSON.parse(init.body)); return R(r); }
      if (id) { const r = db.san.find((x) => x.id === id); return r ? R(r) : R({}, 404); }
      return R({ items: db.san.filter((x) => decodeURIComponent(u).includes(`by='${x.by}'`) || u.includes('appeal_at')) });
    }
    if (u.includes('/agency_proposals/records/')) return R(db.prop[0]);
    if (m === 'POST') return R({ id: 'abc123def456ghi', created: '2026-12-10 00:00:00.000Z' });
    return R({ totalItems: 0, items: [] });
  };
  const h = makeAgencyProposalHandler({ kAuth, requireAdmin: async (r) => (r.headers.get('authorization') === 'Bearer adm' ? { admin: 'a' } : null), base: 'http://pb', getToken: async () => 't', fetchImpl, now: () => T0 });
  return { h, db };
}
const J = (path, body, auth) => [new Request('http://x' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) }), new URL('http://x' + path)];
const call = async (h, path, body, auth) => { const [r, u] = J(path, body, auth); const res = await h.handle(r, u, {}, {}); return { status: res.status, j: await res.json() }; };
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);

test('제출: 제명·정지 중이면 403, 경고만 있으면 통과', async () => {
  const by = await sha('agency-proposal:G1');
  const body = { code: '0647102114', change_type: 'correction', target: 'contact', after_text: '064-000-0000', reason: '누리집 안내와 같음', warn_ver: WARN_VER, agree: '1', phone_verify_token: 'good' };
  let { h } = mk([buildSanction({ by, kind: 'expel', reason: '증빙 위조', nowMs: T0 })]);
  let r = await call(h, '/agency-proposals/submit', body);
  assert.equal(r.status, 403); assert.equal(r.j.code, 'SANCTIONED'); assert.equal(r.j.sanction.can_appeal, true);
  ({ h } = mk([buildSanction({ by, kind: 'warn', reason: '경고', nowMs: T0 })]));
  assert.equal((await call(h, '/agency-proposals/submit', body)).status, 200);
});

test('부과: 관리자만, 단계는 서버가 정한다 / 이의 신청 → 결정 → 해제', async () => {
  const by = await sha('agency-proposal:G1');
  const { h, db } = mk(); db.prop[0].by = by;
  assert.equal((await call(h, '/admin/proposer-sanctions/impose', { proposal_id: 'prop00000000001', reason: '허위 사실' })).status, 401);
  let r = await call(h, '/admin/proposer-sanctions/impose', { proposal_id: 'prop00000000001', reason: '허위 사실 확인', kind: 'expel' }, 'Bearer adm');
  assert.equal(r.j.kind, 'warn');   // 본문의 kind 는 무시
  assert.equal((await call(h, '/admin/proposer-sanctions/impose', { proposal_id: 'prop00000000001', reason: '허위 사실 확인' }, 'Bearer adm')).status, 409);   // 같은 제안에 중복 부과 금지
  const mine = await call(h, '/agency-proposals/my-sanctions', { phone_verify_token: 'good' });
  const id = mine.j.items[0].id; assert.equal(mine.j.items[0].kind, 'warn');
  assert.equal((await call(h, '/agency-proposals/appeal', { id, text: '짧음', phone_verify_token: 'good' })).j.code, 'TEXT_REQUIRED');
  assert.equal((await call(h, '/agency-proposals/appeal', { id, text: '공식 누리집에 같은 내용이 있습니다.', phone_verify_token: 'good' })).j.ok, true);
  assert.equal((await call(h, '/agency-proposals/appeal', { id, text: '공식 누리집에 같은 내용이 있습니다.', phone_verify_token: 'good' })).j.code, 'ALREADY_APPEALED');
  assert.equal((await call(h, '/admin/proposer-sanctions/decide', { id, result: 'lifted', note: '근거 확인됨' })).status, 401);
  r = await call(h, '/admin/proposer-sanctions/decide', { id, result: 'lifted', note: '근거 확인됨' }, 'Bearer adm');
  assert.equal(r.j.status, 'lifted');
  assert.equal((await call(h, '/admin/proposer-sanctions/decide', { id, result: 'upheld', note: '다시 결정' }, 'Bearer adm')).status, 409);
  const after = await call(h, '/agency-proposals/my-sanctions', { phone_verify_token: 'good' });
  assert.equal(after.j.items[0].appeal_result, 'lifted'); assert.equal(after.j.items[0].appeal_note, '근거 확인됨');
});

test('남의 제재에는 이의 신청을 못 한다', async () => {
  const { h, db } = mk([buildSanction({ by: 'other'.padEnd(32, 'x'), kind: 'warn', reason: '사유', nowMs: T0 })]);
  const r = await call(h, '/agency-proposals/appeal', { id: db.san[0].id, text: '내 것이 아닌데 신청합니다 열자이상', phone_verify_token: 'good' });
  assert.equal(r.status, 404);
});
