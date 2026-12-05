
test('worker.js: /kmail/assist 는 빠른 규칙·AI 호출보다 먼저 서버에서 가리고, 응답에 masked 종류를 싣는다', async () => {
  const { readFileSync } = await import('node:fs');
  const w = readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
  assert.match(w, /_maskPII\(clean\[i\]\.content\)[\s\S]{0,400}const last = clean\[clean\.length - 1\]\.content;[\s\S]{0,3000}_assistQuick\(last/);
  assert.ok((w.match(/\.\.\._mk/g) || []).length >= 4);
});
