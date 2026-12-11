#!/usr/bin/env python3
"""유사 기관·부서 인덱스 생성기 — SP Author 확산 범위 결정의 입력(docs/SP-CONVERSATION-LEARNING-AND-DIFFUSION_v1_0.md §5-1).

기관 종류(agency-codes.json k) + 업무 유형(이름의 마지막 말마디에서 접미를 뗀 어간)으로 묶는다.
복수(2곳 이상)인 묶음만 남긴다. 결과: assets/agency-similar.json. 다시 돌려도 결과가 같다.
"""
import json, re, collections, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
codes = json.load(open(os.path.join(ROOT, 'assets/agency-codes.json')))
duties = json.load(open(os.path.join(ROOT, 'assets/agency-duties.json')))
OUT = os.path.join(ROOT, 'assets/agency-similar.json')
PAREN = re.compile(r'\s*\([^)]*\)')
REG = re.compile(r'^(서울특별시|부산광역시|대구광역시|인천광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|경기도|강원특별자치도|충청북도|충청남도|전북특별자치도|전라남도|경상북도|경상남도|제주특별자치도|전남광주통합특별시|서울|부산|대구|인천|대전|울산|세종|경기|강원|충북|충남|전북|경북|경남|제주|전남|광주)\s+')
SUF = re.compile(r'(담당관|추진단|사업소|센터|과|팀|단|실|국|본부)$')

def cls_of(k, n):
    if k.endswith('읍·면·동') or k.endswith('읍·면·동 행정복지센터') or k == '읍·면·동 행정복지센터': return 'EMD'
    if k.endswith('시·군·구 아래 과'): return 'SGG_DEPT'
    if k.endswith('시·군·구') or k.endswith('구·군') or k == '제주시 · 서귀포시': return 'SGG'
    if k.endswith('실국 아래 과') or k == '시청 아래 국·과': return 'SIDO_DEPT' if k != '시청 아래 국·과' else 'CITY_DEPT'
    if k.endswith('· 본청') or k.endswith('· 실국') or k in ('본청', '실국'): return 'SIDO_DEPT'
    if '직속기관' in k and '사업소' in k: return 'SIDO_AGENCY'
    if '소재 법원' in k: return 'COURT'
    if '국가기관' in k: return 'NATIONAL'
    if '출자출연' in k or '출연기관' in k: return 'INVEST'
    if k.endswith('공기업'): return 'LGCORP'
    if '공공기관' in k: return 'PUBINST'
    if '소방' in k or '현장 조직' in k: return 'FIELD'
    return None

def stem_of(cls, n):
    t = PAREN.sub('', n).strip()
    if cls == 'EMD':
        m = re.search(r'(읍|면|동)(\s*행정복지센터)?$', t)
        return m.group(1) if m else None
    if cls == 'SGG':
        t = re.sub(r'청$', '', REG.sub('', t)); return t[-1] if t and t[-1] in '시군구' else None
    last = REG.sub('', t).split(' ')[-1]
    s = SUF.sub('', last)
    return s if len(s) >= 2 else None

groups = collections.defaultdict(list)
for code, e in codes.items():
    if code.startswith('_'): continue
    c = cls_of(e.get('k', ''), e.get('n', ''))
    if not c: continue
    s = stem_of(c, e.get('n', ''))
    if not s: continue
    groups[(c, s)].append(code)

out = []
for (c, s), mem in sorted(groups.items()):
    if len(mem) < 2: continue
    # 근거 법령 ID 집합이 서로 같은 구성원 비율(유사성 근거)
    sigs = collections.Counter(tuple(sorted(x['t'].split(' — ')[0].split(' 제')[0] for x in (duties.get(m, {}).get('law') or []) if '조례' not in x['t'])) for m in mem)
    agree = round(sigs.most_common(1)[0][1] / len(mem), 2)
    out.append({'id': c + ':' + s, 'cls': c, 'stem': s, 'n': len(mem), 'lawAgree': agree, 'members': sorted(mem)})
out.sort(key=lambda g: (-g['n'], g['id']))
text = json.dumps({'asOf': '2026-12-11', 'groups': out}, ensure_ascii=False, separators=(',', ':')) + '\n'
import sys
if '--check' in sys.argv:
    same = os.path.exists(OUT) and open(OUT).read() == text
    print('동기화됨' if same else '어긋남 — python3 tools/build-similar-agencies.py 를 다시 실행'); sys.exit(0 if same else 1)
open(OUT, 'w').write(text)
tot = sum(g['n'] for g in out)
print('묶음', len(out), '구성원 합', tot, '파일 크기', os.path.getsize(OUT))
by = collections.Counter(); 
for g in out: by[g['cls']] += 1
print(dict(by))
if '--check' not in sys.argv:
    for g in out[:10]: print(g['n'], g['id'], g['lawAgree'])
