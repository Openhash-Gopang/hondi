#!/usr/bin/env node
// SP Author 확산 절차 도구 — 설계 docs/SP-CONVERSATION-LEARNING-AND-DIFFUSION_v1_0.md §3~§7.
//   node tools/sp-diffusion.mjs plan <report.json> [--write]      학습 보고 → 분류·단계·대상 → 원장 초안(pending_review). --write 없으면 미리보기만
//   (plan 옵션) --force-tier T1|T2|T3 --by <이름> --reason <사유> [--audience same_unit|any]  표본이 모자라도 사람이 범위를 정한다(관할 고유·정정 이력 항목은 제외). 원장에 지정자·사유가 남는다
//   (plan 옵션) 기본: 출처 부서의 자기 갱신은 즉시 반영(--no-self-apply 로 끔). 설명: 출처 부서(보고한 AI)의 자기 갱신은 즉시 반영한다 — 보고한 부서가 직접 확인·근거를 가진 항목이므로. 다른 부서는 여전히 승인 뒤에만.
//   (plan --write) 임계 자동 확산: 같은 내용을 서로 다른 부서 N곳(기본 3)이 갱신·보고하면 SP Author 가 같은 종류 전국 부서에 자동으로 일괄 반영한다(원장 approvedBy=SP-Author(자동), 위험 높음·관할 고유·기관 고유·정정 이력 항목 제외). --no-fanout 으로 끈다
//   node tools/sp-diffusion.mjs report <DF-id> <코드> <updated|failed> [--note 글]   대상 AI 가 갱신 뒤 결과를 SP Author 에 보고(§확산 결과 보고)
//   node tools/sp-diffusion.mjs list                              원장 요약
//   node tools/sp-diffusion.mjs summary <DF-id>                   묶음 승인용 요약(§6): 항목·범위 단계·대상 수·근거
//   node tools/sp-diffusion.mjs approve <DF-id> --by <이름>       승인 → 대상 SP 학습 저장소에 반영, 버전 부 번호 +1
//   node tools/sp-diffusion.mjs reject <DF-id> --by <이름>
//   node tools/sp-diffusion.mjs rollback <DF-id> --by <이름>      원장 ID 하나로 대상 전체를 이전 버전으로(§7)
//   node tools/sp-diffusion.mjs correct <코드> <항목 앞 40자>      직원이 SP 답을 정정한 항목: 진행 중 확산 중단(§7)
// 저장: assets/agency-learned.json(대상 SP 별 학습 항목·버전), assets/sp-diffusion-ledger.json(확산 원장).
// 자동으로 active 가 되는 경로는 없다. 모든 초안은 pending_review → 사람이 approve.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planDiffusion, bumpVersion, DEFAULT_CONFIG, poolKey, fanoutEligible, selectTargets, buildDraft } from '../src/worker/sp-diffusion-core.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = {
  codes: path.join(root, 'assets/agency-codes.json'), index: path.join(root, 'assets/agency-similar.json'),
  learned: path.join(root, 'assets/agency-learned.json'), ledger: path.join(root, 'assets/sp-diffusion-ledger.json'),
  config: path.join(root, 'assets/sp-diffusion-config.json'),
};
const rd = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const wr = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 1) + '\n');
const emptyLearned = () => ({ _meta: { desc: '대상 SP 별 대화 학습·확산 항목과 버전. 확산으로 들어온 항목은 대상 부서가 직접 확인하기 전까지 "미확인"이다(confirmed:false).', build: 'tools/sp-diffusion.mjs approve/rollback 만 쓴다(손으로 고치지 않는다).', ver: '버전은 v0.1 에서 시작, 승인 시 부 번호 +1(집단 지성 문서 §6-1).' }, byCode: {} });
const emptyLedger = () => ({ _meta: { desc: '확산 원장: 한 건 = 항목 1개 + 대상 목록 + 범위 단계 + 승인자·일시. 원장 ID 하나로 되돌린다.' }, entries: [] });
const fail = (m) => { console.error('중단: ' + m); process.exit(1); };
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const [cmd, a1, a2] = process.argv.slice(2);
const now = () => new Date().toISOString();

const ledger = rd(P.ledger, emptyLedger());
const learned = rd(P.learned, emptyLearned());
const save = () => { wr(P.ledger, ledger); wr(P.learned, learned); };
const byId = (id) => ledger.entries.find((e) => e.id === id) || fail('원장 ID 가 없습니다: ' + id);
const needBy = () => arg('--by') || fail('--by <승인자 이름> 이 필요합니다');
const nextId = () => { const d = now().slice(0, 10).replace(/-/g, ''); const n = ledger.entries.filter((e) => e.id.startsWith('DF-' + d)).length + 1; return `DF-${d}-${String(n).padStart(3, '0')}`; };
const itemKey = (it) => `${it.kind}:${it.summary.slice(0, 40)}`;

const srcLabel = (e) => (e.evidence === 'official_source' ? '공식 근거 기반(' + (e.source_urls || []).slice(0, 2).join(', ') + ')' : '부서 직원 답변 기반');
function applyTo(e, code, isSource) {
  const rec = (learned.byCode[code] ||= { ver: 'v0.1', items: [] });
  if (isSource) e.sourcePrevVer = rec.ver; else { const tg = e.targets.find((x) => x.code === code); if (tg) tg.prevVer = rec.ver; }
  rec.items.push({ ledger: e.id, kind: e.item.kind, summary: e.item.summary, legal: e.item.legal, confirmed: isSource, label: isSource ? srcLabel(e) : e.label, blanks: isSource ? [] : e.blanks, since: now() });
  rec.ver = bumpVersion(rec.ver);
}

if (cmd === 'plan') {
  if (!a1) fail('보고 JSON 경로가 필요합니다');
  const report = JSON.parse(fs.readFileSync(a1, 'utf8'));
  const codes = rd(P.codes, {}), index = rd(P.index, { groups: [] });
  const config = { ...DEFAULT_CONFIG, ...rd(P.config, {}) };
  // 정정 이력(§5-3 ⑤): 원장에서 halted 로 끝난 같은 항목
  const corrections = {};
  for (const e of ledger.entries) if (e.status === 'halted') corrections[itemKey(e.item)] = (corrections[itemKey(e.item)] || 0) + 1;
  const ft = arg('--force-tier');
  if (ft && (!['T1', 'T2', 'T3'].includes(ft) || !arg('--by') || !arg('--reason'))) fail('--force-tier T1|T2|T3 는 --by <이름> 과 --reason <사유> 가 함께 필요합니다');
  const force = ft ? { tier: ft, by: arg('--by'), reason: arg('--reason'), audience: arg('--audience') || undefined } : null;
  const plan = planDiffusion(report, { index, codes, config, staffCorrections: corrections, force });
  if (!plan.ok) { console.log('보류:', plan.reasons.join(' / ')); process.exit(2); }
  if (plan.reasons.length) console.log('일부 항목 제외:', plan.reasons.join(' / '));
  const write = process.argv.includes('--write');
  for (const b of plan.batches) {
    const targets = b.drafts.filter((d) => d.code !== b.source).map((d) => d.code);
    console.log(`- [${b.tier}] ${b.item.kind}: ${b.item.summary.slice(0, 50)} → 대상 ${targets.length}곳 · 승인 ${b.approval === 'detail' ? '상세' : '요약'} · ${b.why.join('; ') || '-'}${b.note ? ' · ' + b.note : ''}`);
    if (!write || b.tier === 'discard') continue;
    const id = nextId();
    const tmpl = b.drafts[1] || b.drafts[0];
    ledger.entries.push({ id, status: 'pending_review', createdAt: now(), item: { kind: b.item.kind, summary: b.item.summary, legal: b.item.legal }, tier: b.tier, why: b.why, forced: b.forced, unit: b.unit, approval: b.approval, source: b.source, group: b.group, groupSize: b.groupSize, lawAgree: b.lawAgree, note: b.note, sampleReported: report.sample, label: tmpl.label, blanks: tmpl.blanks, evidence: b.item.evidence, source_urls: b.item.source_urls || [], targets: targets.map((code) => ({ code, result: 'pending' })) });
    console.log('  원장 ' + id + ' (pending_review)');
    if (!process.argv.includes('--no-self-apply')) { const e = ledger.entries[ledger.entries.length - 1]; applyTo(e, e.source, true); e.sourceApplied = true; e.sourceAppliedAt = now(); console.log('  출처 부서 자기 갱신 반영: ' + e.source + ' (' + (learned.byCode[e.source].ver) + ')'); }
  }
  if (write && config.autoFanout !== false && !process.argv.includes('--no-fanout')) {
    for (const b of plan.batches) {
      if (b.tier === 'discard' || !fanoutEligible(b.item, corrections[itemKey(b.item)] || 0)) continue;
      const own = (index.groups || []).filter((g) => g.members.includes(b.source)).sort((x, y) => x.n - y.n)[0];
      if (!own) continue;
      const key = poolKey(b.item, own.stem);
      (ledger.signals ||= []);
      if (!ledger.signals.some((s) => s.key === key && s.source === b.source)) ledger.signals.push({ key, source: b.source, at: now(), kind: b.item.kind });
      const srcs = [...new Set(ledger.signals.filter((s) => s.key === key).map((s) => s.source))];
      const done = ledger.entries.find((e) => e.poolKey === key && e.status === 'approved' && e.auto);
      console.log(`  임계 집계 ${key.slice(0, 50)}: ${srcs.length}/${config.fanoutAfterUpdates}곳${done ? ' (이미 일괄 갱신됨 ' + done.id + ')' : ''}`);
      if (srcs.length < config.fanoutAfterUpdates || done) continue;
      const sel = selectTargets('T2', b.source, index, codes, config, {});
      const targets = sel.targets.filter((c) => !srcs.includes(c));
      if (!targets.length) { console.log('  일괄 갱신 대상 없음: ' + (sel.note || '')); continue; }
      const id = nextId(); const tmpl = buildDraft(b.item, targets[0], { sourceCount: srcs.length });
      const e = { id, status: 'approved', auto: true, poolKey: key, createdAt: now(), item: { kind: b.item.kind, summary: b.item.summary, legal: b.item.legal }, tier: 'T2', why: [`같은 내용을 ${srcs.length}곳이 갱신·보고(기준 ${config.fanoutAfterUpdates}곳) → SP Author 자동 일괄 갱신`], approval: 'detail', source: b.source, group: sel.group, groupSize: sel.groupSize, lawAgree: sel.lawAgree, unit: sel.unit, sampleReported: report.sample, label: tmpl.label, blanks: tmpl.blanks, evidence: b.item.evidence, source_urls: b.item.source_urls || [], reportedBy: srcs, targets: targets.map((code) => ({ code, result: 'pending' })), approvedBy: 'SP-Author(자동: 임계 도달)', approvedAt: now() };
      ledger.entries.push(e);
      for (const c of targets) { applyTo(e, c, false); const tg = e.targets.find((x) => x.code === c); tg.result = 'commanded'; tg.commandedAt = now(); }
      console.log(`  ★ 일괄 갱신 ${id}: ${targets.length}곳 반영(대상 AI 결과 보고 대기). 되돌리기: rollback ${id} --by <이름>`);
    }
  }
  if (write) save();
} else if (cmd === 'list') {
  for (const e of ledger.entries) console.log(`${e.id} ${e.status.padEnd(14)} ${e.tier} 대상 ${e.targets.length} · ${e.item.summary.slice(0, 40)}`);
  if (!ledger.entries.length) console.log('(원장 비어 있음)');
} else if (cmd === 'summary') {
  const e = byId(a1);
  console.log(JSON.stringify({ id: e.id, status: e.status, 항목: `${e.item.kind}: ${e.item.summary}`, 범위단계: e.tier, 근거: { 법령: e.item.legal, 보고표본: e.sampleReported, 단계결정사유: e.why }, 묶음: { id: e.group, 크기: e.groupSize, 근거법령일치율: e.lawAgree }, 출처부서: e.source, 대상수: e.targets.length, 결과보고: e.targets.reduce((m, t) => { m[t.result || 'pending'] = (m[t.result || 'pending'] || 0) + 1; return m; }, {}), 대상예시: e.targets.slice(0, 5).map((t) => t.code), 승인방식: e.approval === 'detail' ? '항목 본문과 근거 요약을 함께 보고 승인' : '묶음 요약만 보고 승인 가능', 표시: e.label, 비워둘자리: e.blanks }, null, 1));
} else if (cmd === 'approve') {
  const e = byId(a1); const by = needBy();
  if (e.status !== 'pending_review') fail(`상태가 pending_review 가 아닙니다(${e.status})`);
  if ((e.tier === 'T3') && !process.argv.includes('--detail-reviewed')) fail('T3 는 사람이 상세 검토했음을 --detail-reviewed 로 밝혀야 합니다');
  if (!e.sourceApplied) applyTo(e, e.source, true);
  for (const t of e.targets) { applyTo(e, t.code, false); t.result = 'commanded'; t.commandedAt = now(); }
  const all = [e.source, ...e.targets];
  e.status = 'approved'; e.approvedBy = by; e.approvedAt = now();
  save(); console.log(`승인 ${e.id}: ${all.length}곳 반영(대상 AI 의 결과 보고 대기: report 명령)`);
} else if (cmd === 'reject') {
  const e = byId(a1); const by = needBy();
  if (e.status !== 'pending_review') fail('pending_review 만 거절할 수 있습니다');
  e.status = 'rejected'; e.rejectedBy = by; e.rejectedAt = now(); save(); console.log('거절 ' + e.id);
} else if (cmd === 'rollback') {
  const e = byId(a1); const by = needBy();
  if (e.status !== 'approved') fail('approved 만 되돌릴 수 있습니다');
  let n = 0;
  const targets = [{ code: e.source, prev: e.sourcePrevVer }, ...e.targets.map((t) => ({ code: t.code, prev: t.prevVer }))];
  for (const t of targets) {
    const rec = learned.byCode[t.code]; if (!rec) continue;
    const before = rec.items.length;
    rec.items = rec.items.filter((i) => i.ledger !== e.id);
    if (rec.items.length !== before) { rec.ver = t.prev || 'v0.1'; n++; }
    if (!rec.items.length && rec.ver === 'v0.1') delete learned.byCode[t.code];
  }
  e.status = 'rolled_back'; e.rolledBackBy = by; e.rolledBackAt = now();
  save(); console.log(`되돌림 ${e.id}: ${n}곳 이전 버전 복원`);
} else if (cmd === 'report') {
  const e = byId(a1); const code = a2, res = process.argv[5];
  if (!['updated', 'failed'].includes(res)) fail('결과는 updated 또는 failed');
  if (e.status !== 'approved') fail('approved 된 확산만 결과를 받습니다');
  const t = e.targets.find((x) => x.code === code);
  if (!t) fail('이 확산의 대상이 아닙니다: ' + code);
  if (t.result !== 'commanded') fail('명령 상태가 아닙니다(' + t.result + ')');
  t.result = res; t.reportedAt = now(); const nt = arg('--note'); if (nt) t.note = String(nt).slice(0, 300);
  save(); console.log(`보고 ${e.id} ${code}: ${res}`);
} else if (cmd === 'correct') {
  if (!a1 || !a2) fail('사용: correct <코드> <항목 앞 40자>');
  let n = 0;
  for (const e of ledger.entries) {
    if (e.status === 'pending_review' && e.item.summary.startsWith(a2.slice(0, 40))) { e.status = 'halted'; e.haltedAt = now(); e.haltReason = `직원 정정(${a1})`; n++; }
    else if (e.status === 'approved' && e.item.summary.startsWith(a2.slice(0, 40))) { console.log(`참고: ${e.id} 는 이미 승인됨 — 필요하면 rollback ${e.id} --by <이름>`); }
  }
  save(); console.log(`중단 ${n}건(진행 중 확산)`);
} else fail('명령: plan | list | summary | approve | reject | rollback | report | correct');
