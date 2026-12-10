#!/usr/bin/env node
// assets/agency-duties.json → SP 문서(assets/agency-codes.json 의 sp 경로)의 DUTIES 절을 멱등하게 갱신한다.
// 사용: node tools/apply-agency-duties.cjs [--check]
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const duties = JSON.parse(fs.readFileSync(path.join(root, 'assets/agency-duties.json'), 'utf8'));
const codes = JSON.parse(fs.readFileSync(path.join(root, 'assets/agency-codes.json'), 'utf8'));
const ST = { ok: '확인됨', partial: '일부 확인', tbd: '확인 필요', inferred: '이름으로 추정' };
const B = '<!-- DUTIES:BEGIN -->', E = '<!-- DUTIES:END -->';
const LB = '<!-- LAW:BEGIN -->', LE = '<!-- LAW:END -->';
function lawSection(d) {
  const L = [LB, '## §LAW. 설치·운영 근거 법령 (2026-12-11 국가법령정보센터 확인)', ''];
  if (Array.isArray(d.law) && d.law.length) d.law.forEach(x => L.push('- ' + x.t + (x.u ? ' <' + x.u + '>' : '')));
  else L.push('- (공란 — 확인된 설치·운영 근거 법령이 없다. 확인 필요)');
  L.push('', '이 목록에 없는 법령·조문은 지어내지 않는다.', LE);
  return L.join('\n');
}
function section(code, d) {
  const L = [B, '## §DUTIES. 소관 업무 (v1.1 · ' + d.v + ' 조사 반영 · 상태: ' + ST[d.st] + ')', ''];
  if (d.note) L.push('> ' + d.note, '');
  L.push('**주요 업무**', ''); d.d.forEach(x => L.push('- ' + x));
  if (d.c && d.c.length) { L.push('', '**자주 찾는 민원**', ''); d.c.forEach(x => L.push('- ' + x)); }
  if (d.l && d.l.length) { L.push('', '**이어 줄 곳**', ''); d.l.forEach(x => L.push('- ' + x)); }
  L.push('', '**출처**', ''); d.s.forEach(s => L.push('- [' + s.t + '](' + s.u + ') (확인일 ' + d.v + ')'));
  L.push('', '이 절은 안내용이며 공식 서비스가 아니다. 처분·확정은 해당 기관의 실제 절차로만 이루어지고, 전화·주소·시행 일정은 해당 기관에 확인한다.', E);
  return L.join('\n');
}
let changed = 0, bad = 0, skipped = 0;
const done = new Set(); // 한 SP 파일을 여러 코드가 공유하면(예: 법원 본청·법정) 먼저 나온 항목만 SP에 싣는다
for (const [code, d] of Object.entries(duties)) {
  if (code[0] === '_') continue;
  if (d.st === 'inferred') { skipped++; continue; } // 이름으로 유추한 항목은 프로필(대화)에만 쓰고 SP 문서(공유 템플릿 포함)에는 싣지 않는다
  const e = codes[code];
  if (!e) { console.error('코드 없음: ' + code); bad++; continue; }
  if (!e.sp || !/\.md$/.test(e.sp)) { skipped++; continue; } // md가 아닌 SP(예: 읍면동 JSON)는 프로필 입력으로만 쓰인다
  if (done.has(e.sp)) continue;
  done.add(e.sp);
  const f = path.join(root, e.sp); let s = fs.readFileSync(f, 'utf8');
  const sec = section(code, d);
  let out;
  if (s.includes(B)) out = s.replace(new RegExp(B + '[\\s\\S]*?' + E), () => sec);
  else if (/\n## §3\. 유의사항/.test(s)) out = s.replace(/\n## §3\. 유의사항/, () => '\n' + sec + '\n\n## §3. 유의사항');
  else out = s.trimEnd() + '\n\n' + sec + '\n';
  const lsec = lawSection(d);
  if (out.includes(LB)) out = out.replace(new RegExp(LB + '[\\s\\S]*?' + LE), () => lsec);
  else { const m = out.indexOf('\n## '); out = m >= 0 ? out.slice(0, m) + '\n' + lsec + '\n' + out.slice(m) : out.trimEnd() + '\n\n' + lsec + '\n'; }
  if (out !== s) { changed++; if (!process.argv.includes('--check')) fs.writeFileSync(f, out); }
}
console.log((process.argv.includes('--check') ? '변경 필요 ' : '갱신 ') + changed + '개, 오류 ' + bad + '개' + (skipped ? ', md 아닌 SP 건너뜀 ' + skipped + '개' : ''));
process.exit(bad || (process.argv.includes('--check') && changed) ? 1 : 0);
