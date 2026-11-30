#!/usr/bin/env node
// 사용법: node verify.js <검사묶음.json> <기준값.json>
// 종료 코드: 0 통과, 1 실패, 2 입력 오류. 기준값(장부 공개키 등)은 검사묶음과 다른 경로로 받아야 한다.
import { readFile } from 'node:fs/promises';
import { audit } from './lib/audit.js';
const [b, t] = process.argv.slice(2);
if (!b || !t) { console.error('사용법: node verify.js <검사묶음.json> <기준값.json>'); process.exit(2); }
let bundle, trust;
try { bundle = JSON.parse(await readFile(b, 'utf8')); trust = JSON.parse(await readFile(t, 'utf8')); }
catch (e) { console.error('입력을 읽지 못했습니다:', e.message); process.exit(2); }
const report = await audit(bundle, trust);
console.log(JSON.stringify(report, null, 2));
console.log(report.ok ? `통과 (${report.mode === 'full' ? '전체 감사' : '공개 감사: 서명·구조만 확인, 업무 규칙은 확인하지 않음'})` : '실패');
process.exit(report.ok ? 0 : 1);
