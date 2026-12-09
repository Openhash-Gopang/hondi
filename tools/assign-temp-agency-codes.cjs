#!/usr/bin/env node
/* 임시 나비 번호 할당 (2026-12-10, 주피터 지시: 전화번호를 확보하지 못한 기관·부서에는 9 표식의 임시 번호를 단다)
 *
 * 체계 — 임시 코드는 모두 0 + 99 로 시작하는 10자리다(099xxxxxxx). 실제 전화번호 코드(064…, 02… 등)와 한눈에 구별되고,
 *   첫 자리 0 덕에 개인이 등록하는 일련번호(첫 자리 1~9)와 겹치지 않으며 기존 0+9자리 읽기·그리기 규칙을 그대로 쓴다.
 *   0990xxxxxx  중앙 기관 임시(2026-12-09 부여분, 그대로 둔다)
 *   0991xxxxxx  제주 기관·부서 임시 (옛 0640000xxx 를 옮긴 것. 옛 코드는 항목의 o 에 남겨 스캔이 이어지게 한다)
 *   0992xxxxxx  그 밖의 지역 부서·지역 사무소·출자출연기관·미분류 기관 임시
 * 실제 전화번호를 확인하면 코드를 그 번호로 바꾸고 tmp 를 지운다(옛 임시 코드는 o 로 남긴다).
 *
 * 사용: node tools/assign-temp-agency-codes.cjs        (멱등 — 이미 할당했으면 바꾸는 것이 없다)
 *       node tools/assign-temp-agency-codes.cjs --check (바꿀 것이 있으면 종료 코드 1) */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const CP = path.join(root, 'assets/agency-codes.json'), DP = path.join(root, 'assets/agency-duties.json');
const check = process.argv.includes('--check');
const EXTRA_JEJU = new Set(['nat-agency:jeju:port']);   // 제주지방해양수산청 — 코드가 없는 것이 확실한 제주 국가기관(나머지 22곳은 이미 코드가 있거나 같은 기관의 다른 이름)
global.window = {}; require(path.join(root, 'assets/gov-agency-data.js'));
const G = window.GOV_AGENCIES;
let codes = JSON.parse(fs.readFileSync(CP, 'utf8')); let duties = fs.readFileSync(DP, 'utf8');
const pad = (n) => String(n).padStart(6, '0');
let moved = 0, added = 0;

// ⓪ 임시 코드인데 실제 유선 전화번호(10자리, 앞자리 0)가 이미 있으면 그 번호를 코드로 쓴다(tmp 를 지우고 옛 코드는 o 로 남긴다).
//   1588-·1661- 같은 대표번호는 10자리 코드가 되지 않으므로 임시로 둔다.
const promote = {};
for (const k of Object.keys(codes)) {
  const v = codes[k]; if (!v.tmp || !v.t) continue;
  const d = String(v.t).replace(/\D/g, ''); if (!/^0[2-6]\d{8}$/.test(d) || codes[d] || Object.values(promote).includes(d)) continue;
  promote[k] = d;
}
for (const [a, b] of Object.entries(promote)) { const v = Object.assign({}, codes[a]); delete v.tmp; v.o = a; delete codes[a]; codes[b] = v; duties = duties.split(a).join(b); }
const out = {}; const rename = {};
const oldJeju = Object.keys(codes).filter((k) => /^0640000\d{3}$/.test(k) && codes[k].tmp).sort();
let jn = Math.max(0, ...Object.keys(codes).filter((k) => /^0991\d{6}$/.test(k)).map((k) => +k.slice(4)));
for (const k of oldJeju) rename[k] = '0991' + pad(++jn);
for (const k of Object.keys(codes)) {
  if (rename[k]) { out[rename[k]] = Object.assign({}, codes[k], { o: k }); moved++; } else out[k] = codes[k];
}
for (const [a, b] of Object.entries(rename)) duties = duties.split(a).join(b);   // 업무 정보의 키와 메모 속 코드 표기

// ② 번호도 코드도 없는 기관·부서 → 0992xxxxxx
const g = new Set(Object.values(out).map((v) => v.g).filter(Boolean)), usedSp = new Set(Object.values(out).map((v) => v.sp));
let on = Math.max(0, ...Object.keys(out).filter((k) => /^0992\d{6}$/.test(k)).map((k) => +k.slice(4)));
for (const k of Object.keys(G)) {
  const [name, kind, sp] = G[k];
  if (g.has(k) || usedSp.has(sp) || k.startsWith('expert:')) continue;
  // 제주 소재 국가기관은 이미 기관별 코드(또는 같은 기관의 다른 이름)가 있어 자동 할당하지 않는다. 코드가 없는 것이 확실한 곳만 목록에 둔다.
  if (k.startsWith('nat-agency:jeju:') && !EXTRA_JEJU.has(k)) continue;
  if (!sp || !fs.existsSync(path.join(root, sp))) continue;
  const n = k.startsWith('do-dept:') ? kind.replace(/ 부서$/, '') + ' ' + name : name;
  out['0992' + pad(++on)] = { n, k: kind, sp, g: k, tmp: 1 }; added++;
}
if (check) { if (moved + added + Object.keys(promote).length) { console.error('변경 필요: 옮김 ' + moved + ', 추가 ' + added + ', 실번호 전환 ' + Object.keys(promote).length); process.exit(1); } console.log('변경 필요 0개'); process.exit(0); }
if (moved + added + Object.keys(promote).length) {
  fs.writeFileSync(CP, JSON.stringify(out)); fs.writeFileSync(DP, duties);
}
console.log('실번호 전환 ' + Object.keys(promote).length + ', 옮김(제주 옛 임시 → 0991) ' + moved + ', 추가(0992) ' + added + ', 총 ' + Object.keys(out).length);
