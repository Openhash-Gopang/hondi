#!/usr/bin/env python3
"""부산광역시 기관·부서 목록 만들기 (2026-12-10, 제주특별자치도 목록을 모형으로 한 첫 지방 사례).
출처(공식): 부산광역시 누리집 — 실·본부·국 소개(www.busan.go.kr/bhorganization02, 2026-11 확인본), 자치구·군 주소 및 전화번호(www.busan.go.kr/bhaddis04),
          행정전화번호부(www.busan.go.kr/telephone).
규칙: 공식 출처에서 확인한 전화번호만 코드로 쓴다(구·군청 16곳, 대변인). 나머지는 임시 코드 0993xxxxxx(부산 기관·부서 임시)를 달고 '확인 필요'로 둔다.
      읍·면·동, 출자·출연기관, 국가기관, 법원은 아직 넣지 않았다(목록이 없는 칩은 비어 보인다).
산출: assets/agency-codes.json 에 코드 등록(멱등), --mail-out 경로에 화면용 목록(manual/busan-sp-directory.json).
사용: python3 tools/build_busan_directory.py --mail-out /path/to/mail/manual/busan-sp-directory.json"""
import json, sys, re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
CP = root / 'assets/agency-codes.json'
out = sys.argv[sys.argv.index('--mail-out') + 1] if '--mail-out' in sys.argv else None
SRC_ORG = '부산광역시 누리집 실·본부·국 소개(www.busan.go.kr/bhorganization02, 2026-11 확인본)'
SRC_GU = '부산광역시 누리집 자치구·군 주소 및 전화번호(www.busan.go.kr/bhaddis04)'
SRC_TEL = '부산광역시 행정전화번호부(www.busan.go.kr/telephone)'
TEMP_NOTE = '임시 번호(실제 전화번호 확인 후 교체)'

# (실·국, [과...])  — 위원회·관·실·본부·국 순서는 누리집 소개 순
ORG = [
 ('대변인', ['미디어기획담당관', '공보담당관', '공간소통담당관']),
 ('자치경찰위원회', ['자치경찰행정과', '자치경찰관리과']),
 ('감사위원회', ['감사담당관', '청렴담당관']),
 ('금융창업정책관', ['창업벤처담당관', '금융블록체인담당관']),
 ('기획관', ['기획담당관', '조직담당관', '균형성장정책담당관', '법무담당관', '빅데이터담당관']),
 ('재정관', ['예산담당관', '공공기관담당관', '재정협력담당관', '세정정책담당관', '세정운영담당관', '회계재산담당관']),
 ('시민안전실', ['안전정책과', '중대재해예방과', '자연재난과', '사회재난과', '원자력안전과']),
 ('인구청년정책국', ['청년정책과', '인구정책과', '청년사업과']),
 ('사회복지국', ['복지정책과', '돌봄복지과', '장애인복지과', '노인복지과']),
 ('시민건강국', ['건강정책과', '보건위생과', '감염병관리과']),
 ('여성가족국', ['여성가족과', '출산보육과', '아동청소년과']),
 ('문화국', ['문화예술과', '문화유산과', '영상콘텐츠산업과']),
 ('체육국', ['체육정책과', '생활체육과', '전국체전기획단']),
 ('행정자치국', ['자치행정과', '총무과', '인사과', '교육협력과', '정보화정책과']),
 ('시민생활국', ['시민주권협치과', '통합민원과', '특별사법경찰과', '동물복지정책과']),
 ('부울경초광역경제동맹추진본부', ['초광역기획과', '초광역사업과']),
 ('도시공간계획실', ['도시계획과', '도시계획상임기획과', '생활권공간계획과', '시설계획과', '북항재개발추진과', '도시공공디자인과']),
 ('도시기반시설국', ['도로계획과', '도시안전과', '기술심사과', '토지공간정보과', '건설행정과']),
 ('주택건축국', ['주택정책과', '건축정책과', '도시정비과', '도시공간활력과']),
 ('교통국', ['교통정책과', '버스운영과', '철도시설과', '택시운수과']),
 ('경제정책실', ['경제일자리과', '투자유치과', '산업입지과', '지산학협력과', '농축산유통과']),
 ('AI산업혁신국', ['AI산업정책과', 'AI신산업과', '인공지능소프트웨어과', '바이오헬스과', '미래에너지산업과', '디자인산업혁신과']),
 ('시민경제국', ['중소상공인지원과', '노동정책과', '사회연대경제과']),
 ('관광콘텐츠산업국', ['관광정책과', '관광마이스산업과', '관광콘텐츠과']),
 ('해양수도전략실', ['해양수도정책과', '북극항로추진과', '해양산업과', '해양수도외교과', '수산정책과', '수산진흥과']),
 ('신공항국', ['공항기획과', '신공항도시과']),
 ('기후환경국', ['환경정책과', '탄소중립정책과', '자원순환과']),
 ('물정책국', ['맑은물정책과', '하천관리과', '공공하수인프라과']),
 ('푸른도시국', ['공원여가정책과', '공원도시과', '푸른숲도시과']),
 ('소방재난본부', ['소방행정과', '방호조사과', '구조구급과', '119종합상황실', '재난예방담당관', '소방감사담당관', '회계장비담당관', '인사담당관', '119특수대응단', '119안전체험관']),
]
AGY = ['건설본부', '건설안전시험사업소', '교통정보서비스센터', '국제수산물유통시설관리사업소', '금련산청소년수련원', '낙동강관리본부', '낙동강하구에코센터', '남항관리사업소', '농업기술센터',
       '반여농산물도매시장관리사업소', '보건환경연구원', '부산근현대역사관', '부산도서관', '상수도사업본부', '서울본부', '수산자원연구소', '시립미술관', '시립박물관', '아동보호종합센터',
       '엄궁농산물도매시장관리사업소', '여성문화회관', '여성회관', '인재개발원', '차량등록사업소', '체육시설관리사업소', '충렬사관리사무소', '푸른도시가꾸기사업소', '해양자연사박물관', '현대미술관', '클래식부산']
GU = [('중구', '중구로 120', '051-600-4000'), ('서구', '구덕로 120', '051-240-4000'), ('동구', '구청로 1', '051-440-4000'), ('영도구', '태종로 423', '051-419-4000'),
      ('부산진구', '시민공원로 30', '051-605-4000'), ('동래구', '충렬대로237번길 93', '051-550-4000'), ('남구', '못골로 19', '051-607-4000'), ('북구', '낙동대로1570번길 33', '051-309-4000'),
      ('해운대구', '중동2로 11', '051-749-4000'), ('사하구', '낙동대로398번길 12', '051-220-4000'), ('금정구', '중앙대로 1777', '051-519-4000'), ('강서구', '낙동북로 477', '051-970-4000'),
      ('연제구', '연제로 2', '051-665-4000'), ('수영구', '남천동로 100', '051-610-4000'), ('사상구', '학감대로 242', '051-310-4000'), ('기장군', '기장읍 기장대로 560', '051-709-4000')]
VERIFIED = {'대변인': ('051-888-1100', SRC_TEL)}   # 행정전화번호부 '본청>대변인' 행

codes = json.loads(CP.read_text(encoding='utf-8'))
have = {(v['n'], v['k']): k for k, v in codes.items() if k.startswith('0993')}
nxt = max([int(k) for k in codes if k.startswith('0993')] or [993000000]) + 1
def temp_code(n, k):
    global nxt
    if (n, k) in have: return have[(n, k)]
    c = '0%09d' % nxt; nxt += 1; have[(n, k)] = c; return c
def digits(t): return re.sub(r'\D', '', t)
def entry(n, k, t=None, ts=None, tn=None, a=None):
    e = {'n': n}
    if a: e['a'] = a
    if t and re.fullmatch(r'0[2-6]\d{8}', digits(t)) and ts == 'official':
        c = digits(t); e.update(t=t, ts=ts, tn=tn, c=c)
        codes[c] = {'n': n, 'k': k, 'sp': None, 'g': None, 't': t}
    else:
        c = temp_code(n, k); e.update(c=c, tmp=1, ts='temp', tn=TEMP_NOTE)
        codes[c] = {'n': n, 'k': k, 'sp': None, 'g': None, 'tmp': 1}
        if t: e['t'] = t
    return e

K_DO, K_DIV, K_AGY = '부산광역시청 · 실국', '실국 아래 과', '부산광역시 직속기관 · 사업소'
do_items = [entry('부산광역시청', K_DO, t='051-120', a='부산광역시 연제구 중앙대로 1001')]
do_items[0]['tn'] = '임시 번호 — 누리집 안내 전화는 민원 120콜센터(051-120)이며, 청사 대표번호는 확인 필요'
sub = []
for dept, divs in ORG:
    t = VERIFIED.get(dept)
    do_items.append(entry(dept, K_DO, t=t[0] if t else None, ts='official' if t else None, tn=t[1] if t else None))
    for d in divs: sub.append(entry(f'{dept} {d}', K_DIV))
agy_items = [entry(f'부산광역시 {n}', K_AGY) for n in AGY]
city_items = [entry(f'부산광역시 {n}청', '부산광역시 · 구·군', t=t, ts='official', tn=SRC_GU, a=f'부산광역시 {n} {a}') for n, a, t in GU]
cats = [{'id': 'do', 'name': K_DO, 'items': do_items, 'sub': {'name': K_DIV, 'items': sub}},
        {'id': 'agy', 'name': K_AGY, 'items': agy_items},
        {'id': 'city', 'name': '부산광역시 · 구·군', 'items': city_items}]
allitems = [e for c in cats for e in c['items'] + (c['sub']['items'] if 'sub' in c else [])]
meta = {'total': len(allitems), 'withPhone': sum(1 for e in allitems if e.get('t') and not e.get('tmp')), 'tempCodes': sum(1 for e in allitems if e.get('tmp')), 'generated': '2026-12-10', 'basis': '실·국·과 구성은 2026-11 누리집 확인본(개편되면 달라질 수 있음)'}
CP.write_text(json.dumps(codes, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')   # 기존 파일 형식(한 줄, 끝 줄바꿈 없음) 그대로
if out: pathlib.Path(out).write_text(json.dumps({'cats': cats, 'meta': meta}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
print(meta)
