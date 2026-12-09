#!/usr/bin/env node
// 승인된 갱신 제안서(관리자 화면 "반영 파일 내려받기" JSON)를 assets/agency-duties.json·agency-codes.json 에 반영하고 버전을 올린다.
// 사용: node tools/apply-agency-proposal.cjs proposal-<id>.json [--major] [--dry]
//   duties : 줄마다 한 항목. 정정=업무 목록 통째 교체(--replace 필요), 추가=덧붙임, 삭제=같은 줄 제거      contact: 전화(t)   address: 주소(a)
//   link   : 이어 줄 곳(l) 목록                                                      name   : 이름(n)       other: 자동 반영 안 함(사람이 직접)
// 반영 뒤 이름으로 추정(inferred) 상태는 partial 로 올라가고, 확인됨(ok)은 사람이 정하므로 건드리지 않는다. 반영한 사람은 관리자 화면에 반영 버전을 기록한다.
'use strict';
const fs = require('fs'), path = require('path'), cp = require('child_process');
const root = path.join(__dirname, '..');
const args = process.argv.slice(2), file = args.find((a) => !a.startsWith('--'));
const major = args.includes('--major'), dry = args.includes('--dry'), replace = args.includes('--replace');
function fail(m) { console.error('중단: ' + m); process.exit(1); }
if (!file) fail('제안서 JSON 경로가 필요합니다');
const P = JSON.parse(fs.readFileSync(file, 'utf8'));
const dPath = path.join(root, 'assets/agency-duties.json'), cPath = path.join(root, 'assets/agency-codes.json');
const duties = JSON.parse(fs.readFileSync(dPath, 'utf8')), codes = JSON.parse(fs.readFileSync(cPath, 'utf8'));
if (!/^0\d{9}$/.test(P.code || '')) fail('기관 코드가 올바르지 않습니다');
const D = duties[P.code], C = codes[P.code];
if (!D || !C) fail('이 코드의 업무 정보가 없습니다: ' + P.code);
const lines = String(P.after_text || '').split(/\r?\n/).map((s) => s.replace(/^[\s\-•·*]+/, '').trim()).filter(Boolean);
if (!lines.length) fail('바꾸려는 내용이 비어 있습니다');
const edit = (arr, kind) => {
  const cur = Array.isArray(arr) ? arr.slice() : [];
  if (kind === 'correction') return lines;
  if (kind === 'addition') return cur.concat(lines.filter((x) => !cur.includes(x)));
  if (kind === 'removal') return cur.filter((x) => !lines.includes(x));
  fail('변경 유형을 알 수 없습니다: ' + kind);
};
switch (P.target) {
  case 'duties':
    if (P.change_type === 'correction' && !replace) fail('업무 "정정"은 적힌 내용 전체로 업무 목록을 통째로 바꿉니다(현재 ' + (D.d || []).length + '개 → ' + lines.length + '개). 의도한 것이면 --replace 를 붙이세요. 한 줄만 고치는 제안이면 삭제와 추가로 나눠 반영하세요');
    D.d = edit(D.d, P.change_type); if (!D.d.length) fail('업무 목록이 비게 됩니다. 삭제 내용을 확인하세요'); break;
  case 'link': D.l = edit(D.l, P.change_type); break;
  case 'contact': if (P.change_type === 'removal') delete C.t; else C.t = lines[0]; console.log('참고: 전화번호가 바뀌어도 기관 코드(' + P.code + ')는 그대로입니다.'); break;
  case 'address': if (P.change_type === 'removal') delete C.a; else C.a = lines[0]; break;
  case 'name': if (P.change_type === 'removal') fail('명칭은 삭제할 수 없습니다'); C.n = lines[0]; D.n = lines[0]; break;
  default: fail('이 항목(' + P.target + ')은 자동 반영하지 않습니다. 직접 수정하세요');
}
const m = /^v(\d+)\.(\d+)$/.exec(D.ver || 'v1.0') || [0, 1, 0];
const before = D.ver || 'v1.0';
D.ver = major ? 'v' + (+m[1] + 1) + '.0' : 'v' + m[1] + '.' + (+m[2] + 1);
D.v = (process.env.APPLY_DATE || new Date().toISOString().slice(0, 10));
if (D.st === 'inferred') { D.st = 'partial'; D.note = '기관 직원의 갱신 제안으로 고쳤습니다(' + D.v + '). 일부 항목은 아직 이름으로 유추한 내용일 수 있어 확인 필요.'; }
const url = (P.evidence_urls || [])[0];
if (url) { D.s = Array.isArray(D.s) ? D.s : []; if (!D.s.some((x) => x.u === url)) D.s.push({ t: '갱신 제안 근거(' + P.id + ')', u: url }); }
D.rev = (D.rev || []).concat([{ id: P.id, from: before, ver: D.ver, at: D.v, target: P.target }]);
console.log((dry ? '[미리보기] ' : '') + P.code + ' ' + D.n + ': ' + before + ' → ' + D.ver + ' (' + P.target + ' ' + P.change_type + ')');
if (dry) process.exit(0);
fs.writeFileSync(dPath, JSON.stringify(duties, null, 2) + '\n');
fs.writeFileSync(cPath, JSON.stringify(codes));
const r = cp.spawnSync('node', [path.join(root, 'tools/apply-agency-duties.cjs')], { stdio: 'inherit' });
console.log('관리자 화면에서 이 제안을 "반영 완료 기록"하고 반영 버전 ' + D.ver + ' 을 입력하세요.');
process.exit(r.status || 0);
