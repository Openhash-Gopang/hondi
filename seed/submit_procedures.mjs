// 사용법: node seed/submit_procedures.mjs [파일] — 초안을 /procedures/draft 로 올린다(검토 대기). 승인은 /admin/procedures/review 에서 관리자가 따로 한다.
// 필요한 환경 변수: GUID, PHONE_VERIFY_TOKEN (로그인한 사용자 것. 값은 출력하지 않는다)
import { readFileSync } from 'node:fs';
const file = process.argv[2] || new URL('./procedures_seed_20261205.json', import.meta.url);
const base = process.env.PROXY || 'https://hondi-proxy.hondi-net.workers.dev';
const { GUID, PHONE_VERIFY_TOKEN } = process.env;
if (!GUID || !PHONE_VERIFY_TOKEN) { console.error('GUID, PHONE_VERIFY_TOKEN 환경 변수가 필요합니다'); process.exit(1); }
for (const procedure of JSON.parse(readFileSync(file, 'utf8'))) {
  const r = await fetch(base + '/procedures/draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guid: GUID, phone_verify_token: PHONE_VERIFY_TOKEN, ts: Date.now(), procedure }) });
  const j = await r.json().catch(() => ({}));
  console.log(procedure.title, '→', r.status, j.ok ? `초안 ${j.id} 제${j.version}판(검토 대기)` : (j.code || j.message || ''));
}
