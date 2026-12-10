#!/usr/bin/env python3
"""부산 목록에 읍·면·동, 소재 국가기관(공소청·병무청), 법원을 덧붙인다 (2026-12-11).
부산 목록(busan-sp-directory.json)은 본청·직속기관·구·군청만 손으로 만든 것이라 build_region_directories.py 가 다시 만들지 않는다.
이 도구는 그 파일에 'emd' 와 'nat' 분류만 (다시) 붙이며, 이미 있으면 같은 임시 코드를 다시 쓴다(멱등).
입력: tools/region-data/emd.json 의 busan, tools/region-data/courts.json 의 courts/nat 의 busan.
사용: python3 tools/add_busan_extras.py --mail-dir /path/to/mail/manual   (그 다음 tools/stamp_sp_meta.py)"""
import json, re, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
CP = root / 'assets/agency-codes.json'
outdir = pathlib.Path(sys.argv[sys.argv.index('--mail-dir') + 1])
REGION, PRE = '부산광역시', '0993'   # 부산 목록의 임시 코드는 0993xxxxxx(손으로 만든 부분과 같은 대역)
codes = json.loads(CP.read_text(encoding='utf-8'))
cj = json.loads((root / 'tools/region-data/courts.json').read_text(encoding='utf-8'))
ej = json.loads((root / 'tools/region-data/emd.json').read_text(encoding='utf-8'))
digits = lambda t: re.sub(r'\D', '', t)
have = {(v['n'], v['k']): k for k, v in codes.items() if k.startswith(PRE)}
nxt = [max([int(k[4:]) for k in codes if k.startswith(PRE)] or [0]) + 1]
TEMP = '임시 번호(실제 전화번호 확인 후 교체)'
def entry(n, k, t=None, official=False, tn=None):
    e = {'n': n}
    if t and official and re.fullmatch(r'0[2-6]\d{8}', digits(t)) and codes.get(digits(t), {'n': n})['n'] == n:
        c = digits(t); e.update(t=t, ts='official', tn=tn, c=c); codes[c] = {'n': n, 'k': k, 'sp': None, 'g': None, 't': t}
    else:
        c = have.get((n, k))
        if not c:
            c = PRE + '%06d' % nxt[0]; nxt[0] += 1; have[(n, k)] = c
        e.update(c=c, tmp=1, ts='temp', tn=tn or TEMP)
        if t and official: e['t'] = t; e['tn'] = tn + ' — 나비 번호는 임시(같은 번호를 쓰는 다른 기관이 있어 10자리 코드로 쓸 수 없음)'
        codes[c] = {'n': n, 'k': k, 'sp': None, 'g': None, 'tmp': 1}
    return e
p = outdir / 'busan-sp-directory.json'
d = json.loads(p.read_text(encoding='utf-8'))
d['cats'] = [c for c in d['cats'] if c['id'] not in ('emd', 'nat')]
K_EMD, K_NAT, K_CT = f'{REGION} · 읍·면·동', f'{REGION} 소재 국가기관', f'{REGION} 소재 법원'
d['cats'].append({'id': 'emd', 'name': f'{REGION} 읍·면·동', 'items': [entry(f'{REGION} {x}', K_EMD, tn=ej['src']) for x in ej['emd']['busan']]})
courts = [entry(n, K_CT, t=t, official=True, tn=cj['src']) for n, t in cj['courts']['busan']]
nats = [entry(x[0], K_NAT, t=x[1], official=True, tn=x[2]) for x in cj['nat']['busan']]
d['cats'].append({'id': 'nat', 'name': K_NAT, 'items': nats, 'sub': {'name': K_CT, 'items': courts}})
items = [e for c in d['cats'] for e in c['items'] + (c['sub']['items'] if 'sub' in c else [])]
m = d['meta']; m['total'] = len(items); m['withPhone'] = sum(1 for e in items if e.get('t') and not e.get('tmp')); m['tempCodes'] = sum(1 for e in items if e.get('tmp'))
m['basis'] = m.get('basis', '') + ' 읍·면·동(통계청 행정동 기준)과 법원·공소청·병무청 이름은 2026-12-11에 올렸고 확인이 필요합니다.' if '2026-12-11에 올렸' not in m.get('basis', '') else m['basis']
p.write_text(json.dumps(d, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
CP.write_text(json.dumps(codes, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print(m['total'], m['withPhone'], m['tempCodes'])
