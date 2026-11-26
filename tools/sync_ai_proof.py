#!/usr/bin/env python3
"""auth/ai-proof.js 를 gopang-wallet.js 와 auth/k-service-auth-client.js 끝에 넣거나 갱신한다."""
import pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
BEGIN, END = '// >>> hondi-ai-proof', '// <<< hondi-ai-proof'
block = BEGIN + '\n' + (root / 'auth/ai-proof.js').read_text(encoding='utf-8').rstrip('\n') + '\n' + END + '\n'
for name in ('gopang-wallet.js', 'auth/k-service-auth-client.js'):
    p = root / name
    s = p.read_bytes().decode('utf-8')
    crlf = '\r\n' in s
    b = block.replace('\n', '\r\n') if crlf else block
    pat = re.compile(re.escape(BEGIN) + r'.*?' + re.escape(END) + r'\r?\n?', re.S)
    s = pat.sub(lambda _: b, s) if pat.search(s) else s.rstrip('\r\n') + ('\r\n\r\n' if crlf else '\n\n') + b
    p.write_bytes(s.encode('utf-8'))
    print('갱신:', name)
