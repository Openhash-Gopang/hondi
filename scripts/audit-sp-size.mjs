#!/usr/bin/env node
/**
 * SP 크기 감사 (2026-12-12 신설, 주피터 지시: "모든 SP가 95K를 넘지 않도록 안전 장치").
 * 직역 AI마다 실제로 조립되는 프롬프트(공통부 + 서식 + 조상 + 직역 SP)의 토큰 수(바이트/2.2)를 두 모드로 계산한다.
 *   consult  : 상담 모드 — SP_CONSULT_COMMON (+의료 안전, 서식, 조상 체인, 직역 SP) — pages/expert-chat.html composeExpertPrompt
 *   docwrite : 임베드 서류 작성 — SP_DOCWRITE_COMMON + 서식 + <key>-assistant (세무·회계는 세무/회계 분리본)
 * 한도: 95K 이상이면 위반, 90K 이상이면 경고(분할 후보). 기존 초과는 prompts/sp-size-baseline.json에 적고 줄여 나간다(늘리면 실패).
 * 사용: node scripts/audit-sp-size.mjs [--json] [--write-baseline]
 * SP Author SP(SP-AUTHOR, SP-AUTHOR-EXPERT)는 이 감사를 주기적으로 돌려 90K 이상을 기능별로 분할해야 한다(.github/workflows/sp-size-audit.yml이 매주 실행).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripSpHistory } from '../src/gopang/ai/sp-strip.js';
import * as M from '../src/gopang/ai/sp-modules.js';
import { EXPERT_REGISTRY, DOC_FORM_ROOT_KEYS, DOC_FORM_LEARNING_ROOT_KEYS } from '../src/gopang/ai/expert-registry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = path.join(ROOT, 'prompts');
export const BYTES_PER_TOKEN = 2.2;
export const FAIL_TOKENS = 95000;
export const WARN_TOKENS = 90000;
const cat = JSON.parse(fs.readFileSync(path.join(P, 'sp-catalog.json'), 'utf8'));
const B = s => Buffer.byteLength(s);
const rd = k => stripSpHistory(fs.readFileSync(path.join(P, cat[k]), 'utf8'));
const html = fs.readFileSync(path.join(ROOT, 'pages/expert-chat.html'), 'utf8');
const WRITE = new Set((/const _PRO_WRITE_PERSONAS = new Set\(\[([^\]]*)\]/.exec(html)?.[1] || '').match(/'([^']+)'/g)?.map(s => s.slice(1, -1)) || []);

function needsDocForm(def) {
  const roots = new Set([...DOC_FORM_ROOT_KEYS, ...DOC_FORM_LEARNING_ROOT_KEYS]);
  const seen = new Set(); let cur = def;
  for (let d = 0; cur && d <= 5; d++) {
    if (roots.has(cur.key)) return true;
    const n = cur.parentKey; if (!n || seen.has(n)) return false;
    seen.add(n); cur = EXPERT_REGISTRY[n];
  }
  return false;
}
const isIp = (def, chain) => M.isIpChain(M.chainKeysOf(def, EXPERT_REGISTRY));

export function audit() {
  const consultCommon = B(fs.readFileSync(path.join(P, cat.SP_CONSULT_COMMON), 'utf8'));
  const docCommon = B(fs.readFileSync(path.join(P, cat.SP_DOCWRITE_COMMON), 'utf8'));
  const med = B(rd('SP_common_medical_safety'));
  const df = ip => B(M.trimDocForm(rd('SP_DOC_FORM'), { ip }));
  const rows = [];
  for (const [id, def] of Object.entries(EXPERT_REGISTRY)) {
    try {
      const chain = []; let c = def.parentKey;
      while (c) { const d = EXPERT_REGISTRY[c]; if (!d) break; chain.unshift(d); c = d.parentKey; }
      const ip = isIp(def), nd = needsDocForm(def);
      // 상담 모드
      let t = consultCommon + (def.needsMedicalSafety ? med : 0);
      for (const d of chain) t += B(M.applySpModules(d.key, rd(d.key), { consult: true, ancestor: true }));
      const cf = id === 'tax-accounting' ? ['', 'saving'] : [''];
      for (const f of cf) {
        const tt = t + B(M.applySpModules(def.key, rd(def.key), { consult: true, field: f })) + (nd && id !== 'tax-accounting' ? df(ip) : 0);
        rows.push({ id: f ? `${id}#${f}` : id, mode: 'consult', bytes: tt });
      }
      // 서류 작성 모드
      if (WRITE.has(id)) {
        let key = def.key + '-assistant';
        if (id === 'tax-accounting') key = 'SP_tax-accounting-tax-assistant';
        if (!cat[key]) continue;
        const base = docCommon + (def.needsMedicalSafety ? med : 0) + (nd ? df(ip) : 0);
        const fields = M.FIELD_SPLITS[key] ? Object.keys(M.FIELD_SPLITS[key]) : key === 'SP_patent-attorney-assistant' ? ['', 'invention'] : [''];
        for (const f of fields) {
          const w = base + B(M.applySpModules(key, rd(key), { docWrite: true, field: f }));
          rows.push({ id: f && !(M.FIELD_SPLITS[key] && f === fields[0]) ? `${id}#${f}` : id, mode: 'docwrite', bytes: w });
        }
        if (id === 'tax-accounting') {
          const a = docCommon + df(ip) + B(rd('SP_tax-accounting-accounting-assistant'));
          rows.push({ id: 'tax-accounting(회계)', mode: 'docwrite', bytes: a });
        }
      }
    } catch { /* 파일 없는 항목은 건너뜀 */ }
  }
  // 직역 화면 밖에서 _loadSpByKey로 직접 쓰는 SP: INTEGRITY + UNIVERSAL-common + TASK-DELEGATION-GUIDE + CONTROL-TOWER-PRINCIPLE + 해당 SP(원문, 트림 없음)
  const pre = ['UNIVERSAL-INTEGRITY', 'UNIVERSAL-common', 'TASK-DELEGATION-GUIDE', 'CONTROL-TOWER-PRINCIPLE'].reduce((n, k) => n + (cat[k] && fs.existsSync(path.join(P, cat[k])) ? B(rd(k)) : 0), 0);
  for (const key of ['SP_tax-accountant-assistant', 'SP_tax-accountant-saving-assistant', 'profile-assistant', 'AC-PRO-CORE', 'AC-SHADOW-CORE', 'AC-FLASH-EXECUTOR', 'AC-PRO-ASSIST', 'SP-01_klaw', 'SP-25_kmail', 'SP-10_kpublic']) {
    if (cat[key] && fs.existsSync(path.join(P, cat[key]))) rows.push({ id: key, mode: 'standalone', bytes: pre + B(rd(key)) });
  }
  // mail 저장소 ops/klaw-court — 가상 재판(K-Law)·K-Med·K-Intel·쟁점·증거 SP. worker.js의 DEFAULT_*_URL이 가리키는 현행 파일만 잰다(버전이 바뀌면 자동 추적).
  const mailDir = process.env.MAIL_DIR || path.join(ROOT, '..', 'mail');
  const court = path.join(mailDir, 'ops', 'klaw-court');
  if (fs.existsSync(path.join(court, 'worker.js'))) {
    const w = fs.readFileSync(path.join(court, 'worker.js'), 'utf8');
    const f = n => { const m = w.match(new RegExp(`DEFAULT_${n}_URL\\s*=\\s*'[^']*/([^/']+)'`)); return m ? m[1] : null; };
    const sz = n => { const x = f(n); return x && fs.existsSync(path.join(court, x)) ? { x, b: B(fs.readFileSync(path.join(court, x), 'utf8')) } : null; };
    const [law, med, intel, iss, ev, mev] = ['SP', 'KMED_SP', 'KINTEL_SP', 'ISSUE_SP', 'EVIDENCE_SP', 'KMED_EVIDENCE'].map(sz);
    for (const [id, parts] of [['court-klaw', [law]], ['court-kmed', [med]], ['court-kintel', [intel]], ['court-issue', [iss]], ['court-evidence', [ev]], ['court-evidence-kmed', [ev, mev]]]) {
      if (parts.every(Boolean)) rows.push({ id: `${id}(${parts.map(p => p.x).join('+')})`, mode: 'mail', bytes: parts.reduce((n, p) => n + p.b, 0) });
    }
  } else console.log('[audit] mail 저장소(MAIL_DIR)가 없어 K-Law 법정 SP는 건너뜀');
  for (const r of rows) { r.tokens = Math.round(r.bytes / BYTES_PER_TOKEN); r.name = `${r.id}|${r.mode}`; }
  return rows.sort((a, b) => b.tokens - a.tokens);
}

export const BASELINE_FILE = path.join(P, 'sp-size-baseline.json');
export function evaluate(rows, baseline) {
  const fail = [], warn = [], grew = [];
  for (const r of rows) {
    const allow = baseline[r.name];
    if (r.tokens >= FAIL_TOKENS) { if (allow == null) fail.push(r); else if (r.tokens > allow) grew.push({ ...r, allow }); }
    else if (r.tokens >= WARN_TOKENS) warn.push(r);
  }
  return { fail, warn, grew };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rows = audit();
  const baseline = fs.existsSync(BASELINE_FILE) ? JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')) : {};
  if (process.argv.includes('--write-baseline')) {
    const b = {}; for (const r of rows) if (r.tokens >= FAIL_TOKENS) b[r.name] = r.tokens;
    fs.writeFileSync(BASELINE_FILE, JSON.stringify(b, null, 2) + '\n'); console.log('baseline', Object.keys(b).length); process.exit(0);
  }
  const { fail, warn, grew } = evaluate(rows, baseline);
  const f = r => `${r.name.padEnd(50)} ${(r.tokens / 1000).toFixed(1)}K (${(r.bytes / 1024).toFixed(0)}KB)`;
  if (process.argv.includes('--json')) console.log(JSON.stringify({ fail, warn, grew, over: rows.filter(r => r.tokens >= FAIL_TOKENS) }, null, 1));
  else {
    console.log(`SP 크기 감사 — 항목 ${rows.length}, 한도 ${FAIL_TOKENS / 1000}K, 경고 ${WARN_TOKENS / 1000}K`);
    console.log('\n[한도 이상 — 기존 허용분 포함]'); rows.filter(r => r.tokens >= FAIL_TOKENS).forEach(r => console.log(' ', f(r), baseline[r.name] != null ? '(기존)' : '(신규!)'));
    console.log(`\n[경고 90K 이상: ${warn.length}개 — 기능별 분할 후보]`); warn.slice(0, 15).forEach(r => console.log(' ', f(r))); if (warn.length > 15) console.log(`  … 외 ${warn.length - 15}개`);
  }
  if (fail.length || grew.length) { console.error(`\n실패: 신규 초과 ${fail.length}, 기존 초과분 증가 ${grew.length}`); process.exit(1); }
}
