#!/usr/bin/env python3
"""광역자치단체별 기관 목록 만들기 (2026-12-10, 부산·제주 사례를 모형으로 나머지 광역에 같은 방식으로 적용).
범위: 본청 1곳 + 시·군·구청. 나비웹은 기관·부서의 '프로필'(이름·구분·나비 번호)과 SP 초안만 만든다.
      실·국·과 같은 상세 구성과 업무 내용은 해당 기관이 '갱신 제안'으로 채운다.
규칙: 공식 출처에서 확인한 대표전화만 코드로 쓴다(ts='official'). 그 밖은 임시 코드 0994RRNNNN(RR=지역 번호)과 '확인 필요'.
      서울 25개 구(서울시 누리집 autonomy.do)와 인천 2군 9구(인천시 누리집 IC040102, 2026-07-01 개편 반영)는 출처에서 읽은 값이다.
      그 밖의 시·군·구 이름은 구성 목록일 뿐이며, 개편되었을 수 있어 '확인 필요'로 둔다.
산출: assets/agency-codes.json 에 코드 등록(멱등), --mail-dir 아래에 <slug>-sp-directory.json.
사용: python3 tools/build_region_directories.py --mail-dir /path/to/mail/manual"""
import json, sys, re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
CP = root / 'assets/agency-codes.json'
outdir = pathlib.Path(sys.argv[sys.argv.index('--mail-dir') + 1]) if '--mail-dir' in sys.argv else None
SRC_SEOUL = '서울특별시 누리집 자치구 현황(www.seoul.go.kr/seoul/autonomy.do)'
SRC_INC = '인천광역시 누리집 군·구청 소재지 및 전화번호(www.incheon.go.kr/IC040102, 2026-07-01 기준 2군 9구)'
TEMP_NOTE = '임시 번호(실제 전화번호 확인 후 교체)'

def names(s, suf): return [(x, None, None) for x in s.split()]
SEOUL = [('강남구', '서울시 강남구 학동로 426 (삼성동)', '02-3423-5114'), ('강동구', '서울시 강동구 성내로 25 (성내동)', None),
 ('강북구', '서울시 강북구 덕릉로 138 (번동)', '02-901-6114'), ('강서구', '서울시 강서구 화곡로302 (화곡동)', '02-2600-6114'),
 ('관악구', '서울시 관악구 관악로145 (봉천동)', '02-879-5000'), ('광진구', '서울시 광진구 아차산로 400(자양동)', '02-450-1114'),
 ('구로구', '서울시 구로구 가마산로 245 (구로동)', '02-860-2114'), ('금천구', '서울시 금천구 시흥대로73길 70', '02-2627-2114'),
 ('노원구', '서울시 노원구 노해로 437 (상계동)', '02-2116-3114'), ('도봉구', '서울시 도봉구 마들로 656 (방학동)', '02-2091-2120'),
 ('동대문구', '서울시 동대문구 천호대로 145 (용두동)', '02-2127-5000'), ('동작구', '서울특별시 동작구 장승배기로 70', '02-820-1114'),
 ('마포구', '서울시 마포구 월드컵로 212 (성산동)', '02-3153-8114'), ('서대문구', '서울시 서대문구 연희로 248 (연희동)', '02-330-1114'),
 ('서초구', '서울시 서초구 남부순환로2584 (서초동)', '02-2155-6114'), ('성동구', '서울시 성동구 고산자로270', '02-2286-5114'),
 ('성북구', '서울시 성북구 보문로 168 (삼선동 5가)', '02-2241-3114'), ('송파구', '서울시 송파구 올림픽로 326 (신천동)', '02-2147-2000'),
 ('양천구', '서울시 양천구 목동동로 105 (신정동)', '02-2620-3114'), ('영등포구', '서울시 영등포구 당산로 123 (당산동3가)', '02-2670-3114'),
 ('용산구', '서울시 용산구 녹사평대로150 (이태원동)', '02-2199-6114'), ('은평구', '서울시 은평구 은평로195 (녹번동)', '02-351-6114'),
 ('종로구', '서울시 종로구 종로1길 50 케이트윈타워B동 (중학동)', '02-2148-1114'), ('중구', '서울시 중구 창경궁로 17 (예관동)', '02-3396-4114'),
 ('중랑구', '서울시 중랑구 봉화산로 179 (신내동)', '02-2094-0114')]
SEOUL_NOTE = {'강동구': '누리집 표에 02-1577-1188로 적혀 있으나 전국 대표번호(1577-1188) 표기로 보여 확인 필요'}
INCHEON = [('강화군', '인천광역시 강화군 강화읍 강화대로 394(관청리 163)', '032-930-3114'), ('옹진군', '인천광역시 미추홀구 매소홀로 120(용현동 627-608)', '032-899-2114'),
 ('제물포구', '인천광역시 제물포구 신포로 27번길 80 (관동1가 9-1, 신포청사)', '032-770-6114'), ('영종구', '인천광역시 영종구 하늘중앙로 201 (중산동 1886-23)', '032-760-7114'),
 ('미추홀구', '인천광역시 미추홀구 독정이로 95(숭의동 131-1)', '032-887-1011'), ('연수구', '인천광역시 연수구 원인재로 115(동춘3동 923-5)', '032-749-7114'),
 ('남동구', '인천광역시 남동구 소래로 633(만수동 1008)', '032-466-3811'), ('부평구', '인천광역시 부평구 부평대로 168(부평동 879)', '032-504-2114'),
 ('계양구', '인천광역시 계양구 계산새로 88(계산동 1079-1)', '032-551-5701'), ('서해구', '인천광역시 서해구 서곶로 307 (심곡동 244)', '032-562-5301'),
 ('검단구', '인천광역시 검단구 독정로125번길 12(당하동 1325)', '032-726-7000')]
def L(s): return [(x, None, None) for x in s.split()]
# slug, 지역 이름, 본청 이름, 하위 목록, 출처(공식 값이 있을 때), 지역 안내 문구
REGIONS = [
 ('seoul', '서울특별시', '서울특별시청', SEOUL, SRC_SEOUL, '구 25곳. 강동구 번호는 확인 필요.'),
 ('incheon', '인천광역시', '인천광역시청', INCHEON, SRC_INC, '2026-07-01 개편으로 2군 9구(제물포·영종·검단·서해 등)입니다. 옛 이름(중구·동구·서구)과 헷갈리지 않게 확인하세요.'),
 ('daegu', '대구광역시', '대구광역시청', L('중구 동구 서구 남구 북구 수성구 달서구 달성군 군위군'), None, '구·군 구성만 올렸습니다. 대구·경북 행정통합은 2026-02 국회 법사위에서 특별법 처리가 보류되어 통합특별시는 출범하지 않았습니다(2026-12-11 보도 확인). 재추진 여부는 확인 필요.'),
 ('daejeon', '대전광역시', '대전광역시청', L('동구 중구 서구 유성구 대덕구'), None, '구 구성만 올렸습니다. 대전·충남 행정통합은 2026-02 국회 법사위에서 특별법 처리가 보류되어 통합특별시는 출범하지 않았습니다(2026-12-11 보도 확인). 재추진 여부는 확인 필요.'),
 ('ulsan', '울산광역시', '울산광역시청', L('중구 남구 동구 북구 울주군'), None, '구·군 구성만 올렸습니다.'),
 ('sejong', '세종특별자치시', '세종특별자치시청', [], None, '하위 시·군·구가 없는 단층 구조입니다.'),
 ('jeonnam-gwangju', '전남광주통합특별시', '전남광주통합특별시청', L('목포시 여수시 순천시 나주시 광양시 동구 서구 남구 북구 광산구 담양군 곡성군 구례군 고흥군 보성군 화순군 장흥군 강진군 해남군 영암군 무안군 함평군 영광군 장성군 완도군 진도군 신안군'), None,
  '2026-07-01 광주광역시와 전라남도가 합쳐졌습니다(5시·5구·17군). 구성은 확인 필요.'),
 ('gangwon', '강원특별자치도', '강원특별자치도청', L('춘천시 원주시 강릉시 동해시 태백시 속초시 삼척시 홍천군 횡성군 영월군 평창군 정선군 철원군 화천군 양구군 인제군 고성군 양양군'), None, '시·군 구성만 올렸습니다.'),
 ('gyeonggi', '경기도', '경기도청', L('수원시 성남시 의정부시 안양시 부천시 광명시 평택시 동두천시 안산시 고양시 과천시 구리시 남양주시 오산시 시흥시 군포시 의왕시 하남시 용인시 파주시 이천시 안성시 김포시 화성시 광주시 양주시 포천시 여주시 연천군 가평군 양평군'), None, '시·군 31곳. 일반구(수원 등)와 개편 여부는 확인 필요.'),
 ('chungbuk', '충청북도', '충청북도청', L('청주시 충주시 제천시 보은군 옥천군 영동군 증평군 진천군 괴산군 음성군 단양군'), None, '시·군 구성만 올렸습니다.'),
 ('chungnam', '충청남도', '충청남도청', L('천안시 공주시 보령시 아산시 서산시 논산시 계룡시 당진시 금산군 부여군 서천군 청양군 홍성군 예산군 태안군'), None, '시·군 구성만 올렸습니다. 대전·충남 행정통합은 2026-02 국회 법사위에서 특별법 처리가 보류되어 통합특별시는 출범하지 않았습니다(2026-12-11 보도 확인). 재추진 여부는 확인 필요.'),
 ('jeonbuk', '전북특별자치도', '전북특별자치도청', L('전주시 군산시 익산시 정읍시 남원시 김제시 완주군 진안군 무주군 장수군 임실군 순창군 고창군 부안군'), None, '시·군 구성만 올렸습니다.'),
 ('gyeongbuk', '경상북도', '경상북도청', L('포항시 경주시 김천시 안동시 구미시 영주시 영천시 상주시 문경시 경산시 의성군 청송군 영양군 영덕군 청도군 고령군 성주군 칠곡군 예천군 봉화군 울진군 울릉군'), None, '시·군 구성만 올렸습니다(군위군은 대구광역시). 대구·경북 행정통합은 2026-02 국회 법사위에서 특별법 처리가 보류되어 통합특별시는 출범하지 않았습니다(2026-12-11 보도 확인). 재추진 여부는 확인 필요.'),
 ('gyeongnam', '경상남도', '경상남도청', L('창원시 진주시 통영시 사천시 김해시 밀양시 거제시 양산시 의령군 함안군 창녕군 고성군 남해군 하동군 산청군 함양군 거창군 합천군'), None, '시·군 구성만 올렸습니다.'),
]
codes = json.loads(CP.read_text(encoding='utf-8'))
_cj = json.loads((root / 'tools/region-data/courts.json').read_text(encoding='utf-8'))
COURTS, COURT_SRC = _cj['courts'], _cj['src']
_ej = json.loads((root / 'tools/region-data/emd.json').read_text(encoding='utf-8')); EMDS, EMD_SRC = _ej['emd'], _ej['src']
NATS, NAT_SRC = _cj.get('nat', {}), _cj.get('natSrc', '')
def digits(t): return re.sub(r'\D', '', t)
def suffix(n): return '청' if n[-1] in '시군구' else ''
metas = {}
for idx, (slug, region, hall, subs, src, note) in enumerate(REGIONS, start=1):
    pre = '0994%02d' % idx
    have = {(v['n'], v['k']): k for k, v in codes.items() if k.startswith(pre)}
    nxt = max([int(k[6:]) for k in codes if k.startswith(pre)] or [0]) + 1
    def entry(n, k, t=None, official=False, a=None, tn=None):
        e = {'n': n}
        if a: e['a'] = a
        if t and official and re.fullmatch(r'0[2-6]\d{8}', digits(t)) and codes.get(digits(t), {'n': n})['n'] == n:   # 같은 번호를 이미 다른 기관이 쓰면 임시 코드
            c = digits(t); e.update(t=t, ts='official', tn=tn, c=c)
            codes[c] = {'n': n, 'k': k, 'sp': None, 'g': None, 't': t}
        else:
            nonlocal_nxt = have.get((n, k))
            if not nonlocal_nxt:
                nonlocal_nxt = pre + '%04d' % entry.nxt; entry.nxt += 1; have[(n, k)] = nonlocal_nxt
            e.update(c=nonlocal_nxt, tmp=1, ts='temp', tn=tn or TEMP_NOTE)
            if t and official: e['t'] = t; e['tn'] = tn + ' — 나비 번호는 임시(전화가 9자리이거나 같은 번호를 쓰는 다른 기관이 있어 10자리 코드로 쓸 수 없음)'
            codes[nonlocal_nxt] = {'n': n, 'k': k, 'sp': None, 'g': None, 'tmp': 1}
        return e
    entry.nxt = nxt
    K_DO, K_CITY = f'{hall} · 본청', f'{region} · 시·군·구'
    do_items = [entry(hall, K_DO)]
    city_items = []
    sub_items, agy_items = [], []
    dp = root / 'tools/region-data' / f'{slug}.json'
    rd = json.loads(dp.read_text(encoding='utf-8')) if dp.exists() else None
    if rd:   # 실·국·과, 직속기관·사업소(공식 누리집 확인본)
        K_DIV, K_AGY = f'{hall} · 실국 아래 과', f'{region} 직속기관 · 사업소'
        for dept, divs in rd['org']:
            do_items.append(entry(dept, K_DO))
            for dv in divs: sub_items.append(entry(f'{dept} {dv}', K_DIV))
        for a in rd.get('agy', []): agy_items.append(entry(f'{region} {a}' if rd.get('agyPrefix') else a, K_AGY))
    for sn, addr, tel in subs:
        n = f'{region} {sn}{suffix(sn)}'
        tn = SEOUL_NOTE.get(sn) if slug == 'seoul' else None
        ph = (rd or {}).get('phones', {}).get(sn)   # 공식 누리집에서 확인한 대표전화(region-data의 phones: {이름: 전화})
        if ph and not tel: tel, addr2, src2 = ph, addr, rd.get('phoneSrc')
        else: src2 = src
        e = entry(n, K_CITY, t=tel, official=bool(src2 and tel), a=addr, tn=(src2 if (src2 and tel) else (TEMP_NOTE + (' — ' + tn if tn else ''))))
        city_items.append(e)
    emd_items = [entry(f'{region} {x}', f'{region} · 읍·면·동', tn=EMD_SRC) for x in EMDS.get(slug, [])]   # 읍·면·동 이름(tools/region-data/emd.json)
    court_items = []
    for cn, ct in (COURTS.get(slug) or []):
        court_items.append(entry(cn, f'{region} 소재 법원', t=ct, official=True, tn=COURT_SRC))
    nat_items = [entry(x[0], f'{region} 소재 국가기관', t=x[1], official=True, tn=(x[2] if len(x) > 2 else NAT_SRC)) for x in (NATS.get(slug) or [])]
    cats = [{'id': 'do', 'name': K_DO, 'items': do_items}]
    if sub_items: cats[0]['sub'] = {'name': K_DIV, 'items': sub_items}
    if agy_items: cats.append({'id': 'agy', 'name': K_AGY, 'items': agy_items})
    if city_items: cats.append({'id': 'city', 'name': K_CITY, 'items': city_items})
    if emd_items: cats.append({'id': 'emd', 'name': f'{region} 읍·면·동', 'items': emd_items})
    if court_items or nat_items: cats.append({'id': 'nat', 'name': f'{region} 소재 국가기관', 'items': nat_items, **({'sub': {'name': f'{region} 소재 법원', 'items': court_items}} if court_items else {})})
    allitems = [e for c in cats for e in c['items'] + (c['sub']['items'] if 'sub' in c else [])]
    meta = {'total': len(allitems), 'withPhone': sum(1 for e in allitems if e.get('t') and not e.get('tmp')), 'tempCodes': sum(1 for e in allitems if e.get('tmp')),
            'generated': '2026-12-10', 'basis': (rd['note'] + ' ' if rd else '') + note + ' 이름·구성만 올렸고 상세 업무는 해당 기관이 채웁니다.'}
    metas[slug] = meta
    if outdir: (outdir / f'{slug}-sp-directory.json').write_text(json.dumps({'cats': cats, 'meta': meta}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
CP.write_text(json.dumps(codes, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
for s, m in metas.items(): print(s, m['total'], m['withPhone'], m['tempCodes'])
