#!/usr/bin/env python3
"""시·군·구 부서(국·과)를 나비웹 화면 목록(mail 저장소 manual/<slug>-sp-directory.json)의 '시·군·구' 항목 아래에 넣는다. 멱등.
자료: assets/agency-codes.json 의 k == '<시도> · 시·군·구 아래 과' 항목(tools/build-sgg-dept.py 가 등록).
사용: python3 tools/add-sgg-dept-to-directory.py --mail-dir /path/to/mail/manual [--check]"""
import json, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
mail = pathlib.Path(sys.argv[sys.argv.index('--mail-dir') + 1])
SLUG = {'서울특별시': 'seoul', '부산광역시': 'busan', '대전광역시': 'daejeon', '울산광역시': 'ulsan', '인천광역시': 'incheon', '전남광주통합특별시': 'jeonnam-gwangju',
        '대구광역시': 'daegu', '경기도': 'gyeonggi', '강원특별자치도': 'gangwon', '충청북도': 'chungbuk', '충청남도': 'chungnam', '전북특별자치도': 'jeonbuk',
        '경상북도': 'gyeongbuk', '경상남도': 'gyeongnam', '세종특별자치시': 'sejong'}
TN = '임시 번호(실제 전화번호 확인 후 교체) — 부서 이름은 구·군 누리집 조직도에서 읽음, 업무는 확인 필요'
codes = json.load(open(root / 'assets/agency-codes.json', encoding='utf-8'))
bad = 0
for region, slug in SLUG.items():
    K = f'{region} · 시·군·구 아래 과'
    items = [{'n': v['n'], 'c': c, 'tmp': 1, 'ts': 'temp', 'tn': TN, 'ty': 'DEPT'} for c, v in sorted(codes.items()) if v['k'] == K]
    f = mail / f'{slug}-sp-directory.json'
    if not items or not f.exists(): continue
    d = json.loads(f.read_text(encoding='utf-8'))
    city = next((c for c in d['cats'] if c['id'] == 'city'), None)
    if not city: print('city 항목 없음', slug); continue
    old = city.get('sub', {}).get('items', [])
    base = [e for c in d['cats'] for e in c['items'] + (c['sub']['items'] if 'sub' in c else [])]
    prev = len(old)
    city['sub'] = {'name': '시·군·구 아래 국·과(부서 이름만, 업무는 확인 필요)', 'items': items}
    allitems = [e for c in d['cats'] for e in c['items'] + (c['sub']['items'] if 'sub' in c else [])]
    d['meta']['total'] = len(allitems)
    d['meta']['tempCodes'] = sum(1 for e in allitems if e.get('tmp'))
    d['meta']['withPhone'] = sum(1 for e in allitems if e.get('t') and not e.get('tmp'))
    out = json.dumps(d, ensure_ascii=False, indent=1) + '\n'
    if '--check' in sys.argv:
        if f.read_text(encoding='utf-8') != out: print('다름', slug); bad += 1
    else:
        f.write_text(out, encoding='utf-8'); print(slug, '부서', len(items), '전체', d['meta']['total'])
sys.exit(1 if bad else 0)
