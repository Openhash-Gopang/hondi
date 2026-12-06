/* 사이트 로그인 금고 단위 시험(Electron 없이): node test/site-vault.test.js */
'use strict';
const assert = require('assert');
const { createVault, hostOf, hostMatches, maskId } = require('../src/site-vault.js');
let store = null, n = 0, can = true;
const io = { read: () => (store ? JSON.parse(JSON.stringify(store)) : null), write: (o) => { store = JSON.parse(JSON.stringify(o)); }, canEncrypt: () => can,
  enc: (s) => Buffer.from('E:' + s).toString('base64'), dec: (b) => Buffer.from(b, 'base64').toString().slice(2), now: () => 1000 + (++n), id: () => 'id' + (++n) };
const v = createVault(io);
assert.strictEqual(hostOf('https://nlogin.gov.kr/x?y=1'), 'nlogin.gov.kr'); assert.strictEqual(hostOf('GOV.kr'), 'gov.kr'); assert.strictEqual(hostOf('javascript:alert(1)'), ''); assert.strictEqual(hostOf('localhost'), '');
assert(hostMatches('gov.kr', 'nlogin.gov.kr') && hostMatches('gov.kr', 'gov.kr') && !hostMatches('gov.kr', 'evilgov.kr') && !hostMatches('gov.kr', 'gov.kr.evil.com'));
assert.strictEqual(maskId('hong1234'), 'ho******');
let r = v.put({ host: 'gov.kr', username: 'hong', password: 'p@ss', label: '정부24' }); assert(r.ok && r.created);
assert(!JSON.stringify(store).includes('p@ss'), '평문 비밀번호가 파일에 없다');
assert.deepStrictEqual(v.secretFor(r.id), { username: 'hong', password: 'p@ss' });
assert.strictEqual(v.list()[0].hasSecret, true); assert(!('secret' in v.list()[0]) && !JSON.stringify(v.list()).includes('p@ss'), '목록에 비밀번호 없음');
assert.strictEqual(v.sameSecret('gov.kr', 'hong', 'p@ss'), true); assert.strictEqual(v.sameSecret('gov.kr', 'hong', 'new'), false); assert.strictEqual(v.sameSecret('gov.kr', 'nobody', 'x'), null);
let r2 = v.put({ id: r.id, host: 'gov.kr', username: 'hong', method: 'password', password: 'new' }); assert(r2.ok && !r2.created && v.secretFor(r.id).password === 'new', '갱신');
v.put({ id: r.id, host: 'gov.kr', username: 'hong', method: 'password' }); assert.strictEqual(v.secretFor(r.id).password, 'new', '비밀번호 생략 시 유지');
assert.strictEqual(v.forHost('nlogin.gov.kr').length, 1); assert.strictEqual(v.forHost('example.com').length, 0);
const c = v.put({ host: 'hometax.go.kr', method: 'cert', username: '', label: '홈택스' }); assert(c.ok && v.list().find((x) => x.id === c.id).hasSecret === false, '인증서 방식은 비밀번호 없음');
const c2 = v.put({ host: 'x.go.kr', method: 'cert', username: 'a', password: 'zzz' }); assert(!v.secretFor(c2.id), '비밀번호 방식이 아니면 비밀번호를 받지 않는다');
assert(!v.put({ host: 'bad host', username: 'a' }).ok && !v.put({ host: 'a.kr', username: '' }).ok);
can = false; const cnt = v.list().length; const nr = v.put({ host: 'new.kr', username: 'u', password: 'pw' }); assert(!nr.ok && v.list().length === cnt, '암호화 불가면 저장하지 않고 항목도 만들지 않는다'); can = true;
assert(!v.isIgnored('a.kr')); v.ignore('a.kr'); assert(v.isIgnored('a.kr'));
assert(v.remove(r.id).ok && v.forHost('gov.kr').length === 0);
console.log('site-vault: 모든 시험 통과');
