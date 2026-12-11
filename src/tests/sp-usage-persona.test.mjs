// SP 토큰 절감 0단계 — 직역별 사용량 실측용 꼬리표가 과금 경로를 바꾸지 않고 비용 로그에만 실리는지 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const worker = fs.readFileSync(path.join(ROOT, 'worker.js'), 'utf8');
const page = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');

test('worker: sp_persona는 벤더 요청에서 지워지고 비용 로그(HONDI_CHAT_COST)에만 실린다', () => {
  assert.ok(worker.includes('delete outboundBody.sp_persona;'));
  const uses = worker.match(/logTag: 'HONDI_CHAT_COST', extraLogFields: _logMeta/g) || [];
  assert.equal(uses.length, 2, '스트림·비스트림 두 곳 모두 _logMeta 사용');
  assert.ok(!/logTag: 'HONDI_CHAT_COST', extraLogFields: meta[,\s]/.test(worker), '남은 meta 직접 사용 없음');
});

test('worker: 정산·사용량 기록의 serviceId는 그대로 hondi-chat이다(과금 경로 불변)', () => {
  const i = worker.indexOf('async function callDeepSeek');
  const j = worker.indexOf('\nasync function ', i + 10);
  const body = worker.slice(i, j > 0 ? j : undefined);
  assert.ok((body.match(/serviceId: 'hondi-chat'/g) || []).length >= 4);
  assert.ok(!/serviceId: _logMeta|serviceId: _p\b|sp_persona.*serviceId/.test(body));
});

test('전문가 대화 화면: deepseek-default 호출에만 sp_persona를 싣고, 스트림 usage를 콘솔에 남긴다', () => {
  const m = page.match(/body: JSON\.stringify\(\{ \.\.\.reqBody, guid:[^\n]*sp_persona:[^\n]*\}\),/g) || [];
  assert.equal(m.length, 1);
  assert.ok(page.includes("console.info('[SP_USAGE]'"));
  // 다른 호출 경로(legacy·relay)에는 싣지 않는다 — 임의 벤더로 나가는 본문에 모르는 필드를 넣지 않기 위해
  assert.equal((page.match(/sp_persona/g) || []).length, 1);
});

test('worker: 이력 제거는 모델에 실리는 SP 키에만 적용되고 템플릿·프로토콜은 원문 그대로다', () => {
  assert.ok(worker.includes("import { stripSpHistory as _stripSpHistory } from './src/gopang/ai/sp-strip.js'"));
  const m = worker.match(/const _SP_STRIP_KEYS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(m);
  const keys = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  for (const k of ['UNIVERSAL-INTEGRITY', 'UNIVERSAL-common', 'PROFESSIONAL-common', 'CONTROL-TOWER-PRINCIPLE']) assert.ok(keys.includes(k), k);
  for (const k of ['GOV-TREE-PROTOCOL', 'GOV-COMMON-OVERLAY-TEMPLATE', 'SP-PROVINCE-TEMPLATE', 'NATIONAL-SP-CORE', 'GOV-UPDATE-DIGEST', 'HUMAN-AUTHORITY-GATE-SCHEMA']) assert.ok(!keys.includes(k), k + ' 은 제외');
  assert.ok(worker.includes('_stripSpHistory(await res.text())'));
});

test('ai_usage_log: 직역·프롬프트 크기 열 마이그레이션과 기록 코드가 맞물린다(과금 필드 불변)', () => {
  const mig = fs.readFileSync(path.join(ROOT, 'pb_migrations/1796400008_updated_ai_usage_log_sp_persona.js'), 'utf8');
  assert.ok(mig.includes('"sp_persona"') && mig.includes('"sys_bytes"') && mig.includes('a1u5g3l0g0000n1'));
  assert.ok(/"required": false[^}]*"name"|"name": "sp_persona", "type": "text", "required": false/.test(mig));
  assert.ok(worker.includes('spPersona: extraLogFields?.sp_persona, sysBytes: extraLogFields?.sys_bytes'));
  assert.ok(worker.includes('...(spPersona ? { sp_persona:'));
  assert.ok(worker.includes("billed_krw: Math.round((billedKRW || 0) * 100) / 100,"));
});
