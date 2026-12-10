#!/usr/bin/env python3
"""화면용 기관 목록(mail/manual/*-sp-directory.json)의 각 항목에 SP 버전(v)과 최종 수정일(d)을 적는다 (2026-12-10).
v: SP 파일 이름의 _v숫자.숫자 (없으면 적지 않음), d: 그 파일이 hondi 저장소에서 마지막으로 바뀐 커밋 날짜(YYYY-MM-DD).
전용 SP 가 없는 항목은 기본 SP 초안(SP-LOCAL-AGENCY-DRAFT)을 쓰므로 화면에서 그 값을 대신 보여 준다(meta.draft).
사용: python3 tools/stamp_sp_meta.py --mail-dir /path/to/mail/manual  (멱등)"""
import json, re, subprocess, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
md = pathlib.Path(sys.argv[sys.argv.index('--mail-dir') + 1])
DRAFT = 'prompts/gov-tree/10-local/SP-LOCAL-AGENCY-DRAFT_v1.0.md'
cache = {}
def info(sp):
    if sp in cache: return cache[sp]
    p = root / sp
    d = subprocess.run(['git', 'log', '-1', '--format=%cs', '--', sp], cwd=root, capture_output=True, text=True).stdout.strip() if p.exists() else ''
    m = re.search(r'_v(\d+(?:\.\d+)*)\.[a-z]+$', sp)
    cache[sp] = (('v' + m.group(1)) if m else '', d)
    return cache[sp]
def items(j):
    if 'items' in j and 'cats' not in j: return j['items']
    return [e for c in j['cats'] for e in c['items'] + (c['sub']['items'] if 'sub' in c else [])]
TYPES = json.loads((root / 'assets/agency-type-sp.json').read_text(encoding='utf-8'))
CAT_TY = {'do': 'MAIN', 'agy': 'AGENCY', 'city': 'SIGUNGU', 'emd': 'EMD', 'nat': 'NATIONAL'}
SUB_TY = {'do': 'DEPT', 'nat': 'COURT'}   # 칸 아래 sub 항목(실국 아래 과, 법원 아래 법정·부서)
def type_info():
    out = {}
    for t in sorted(set(CAT_TY.values()) | set(SUB_TY.values())):
        f = TYPES['prefix'] + t + TYPES['suffix']; v, d = info(f)
        out[t] = {'v': v, 'd': d, 'f': f.rsplit('/', 1)[-1]}
    return out
tot = miss = 0
for f in sorted(md.glob('*-sp-directory.json')):
    j = json.loads(f.read_text(encoding='utf-8'))
    for e in items(j):
        if not e.get('sp'): continue
        v, d = info(e['sp']); tot += 1
        for k, x in (('v', v), ('d', d)):
            if x: e[k] = x
            else: e.pop(k, None)
        if not d: miss += 1
    if 'cats' in j and all(c['id'] in CAT_TY for c in j['cats'] if c['id'] != 'comm'):
        for c in j['cats']:
            for e in c['items']:
                if not e.get('sp'): e['ty'] = CAT_TY[c['id']]
            for e in (c['sub']['items'] if 'sub' in c else []):
                if not e.get('sp'): e['ty'] = SUB_TY.get(c['id'], CAT_TY[c['id']])
        j.setdefault('meta', {})['types'] = type_info()
    v, d = info(DRAFT); j.setdefault('meta', {})['draft'] = {'v': v, 'd': d}
    raw = f.read_text(encoding='utf-8')   # 원래 파일 모양(한 줄 / 들여쓰기)을 그대로 따른다
    f.write_text(json.dumps(j, ensure_ascii=False, indent=1) + '\n' if raw.startswith('{\n') else json.dumps(j, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
print('SP 있는 항목', tot, '/ 수정일을 못 읽은 항목', miss)
