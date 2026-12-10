#!/usr/bin/env python3
"""기관·부서의 설치·운영 근거 법령(law)을 유형별로 일괄 부여한다 (2026-12-11).
- 근거: 국가법령정보센터(law.go.kr)에서 조문 제목을 직접 확인한 것만 쓴다(확인일 2026-12-11).
- 이름·분류가 맞는 유형에만 붙이고, 맞는 유형이 없으면 law 를 비워 둔다(공란 = 확인 필요).
- 사용: python3 tools/build-agency-law.py        (assets/agency-duties.json 의 law 필드를 갱신)
"""
import json, re, sys, os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
P = os.path.join(ROOT, 'assets/agency-duties.json')
C = os.path.join(ROOT, 'assets/agency-codes.json')
d = json.load(open(P)); codes = json.load(open(C))

def U(name): return 'https://www.law.go.kr/법령/' + name.replace(' ', '')
def L(title, name): return {'t': title, 'u': U(name)}
ORD = {'t': '해당 자치단체의 행정기구 설치 조례·규칙 — 조례명·조문 확인 필요(공란)', 'u': ''}
LAW = {
 'LG125': L('지방자치법 제125조(행정기구와 공무원) — 시행 2026-10-15', '지방자치법'),
 'LG131': L('지방자치법 제131조(하부행정기관의 장)·제133조(직무권한)·제134조(하부행정기구) — 시행 2026-10-15', '지방자치법'),
 'ORG9': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제9조(시·도의 기구설치기준)·제11조(시·도의 과·담당관 등의 설치) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'ORG13': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제13조(시·군·구의 기구설치기준) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'ORG11_2': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제11조의2(시·도자치경찰위원회) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'ORG15': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제15조(의회사무기구의 설치기준 등) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'ORG16': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제16조(지방농촌진흥기구) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'ORG18': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제18조(지방공무원교육훈련기관) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'ORG19': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제19조(보건환경연구원 등) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'ORG20': L('지방자치단체의 행정기구와 정원기준 등에 관한 규정 제20조(사업소, 출장소, 사업본부 및 지역본부 등) — 시행 2026-07-01', '지방자치단체의행정기구와정원기준등에관한규정'),
 'POL13': L('국가경찰과 자치경찰의 조직 및 운영에 관한 법률 제13조(경찰사무의 지역적 분장기관) — 시행 2026-10-02', '국가경찰과자치경찰의조직및운영에관한법률'),
 'POL18': L('국가경찰과 자치경찰의 조직 및 운영에 관한 법률 제18조(시·도자치경찰위원회의 설치)·제24조(소관 사무) — 시행 2026-10-02', '국가경찰과자치경찰의조직및운영에관한법률'),
 'POLREG': L('자치경찰사무와 시·도자치경찰위원회의 조직 및 운영 등에 관한 규정(대통령령) — 시행 2026-07-01', '자치경찰사무와시ㆍ도자치경찰위원회의조직및운영등에관한규정'),
 'POLORG': L('경찰청과 그 소속기관 직제 제2조(소속기관)·제39조(시·도경찰청장)·제42조(경찰서) — 시행 2026-10-01', '경찰청과그소속기관직제'),
 'FIRE3': L('소방기본법 제3조(소방기관의 설치 등) — 시행 2026-09-03', '소방기본법'),
 'FIRE4': L('소방기본법 제4조(119종합상황실의 설치와 운영) — 시행 2026-09-03', '소방기본법'),
 'FIREORG': L('지방소방기관 설치에 관한 규정(대통령령) — 시행 2026-07-01', '지방소방기관설치에관한규정'),
 'FIRE8': L('지방소방기관 설치에 관한 규정 제8조(119출장소ㆍ119안전센터 등) — 시행 2026-07-01', '지방소방기관설치에관한규정'),
 'RESCUE': L('119구조ㆍ구급에 관한 법률 제8조(119구조대의 편성과 운영)·제10조(119구급대의 편성과 운영) — 시행 2025-06-04', '119구조ㆍ구급에관한법률'),
 'DISASTER': L('재난 및 안전관리 기본법 — 시행 2026-07-22', '재난및안전관리기본법'),
 'DISASTER18': L('재난 및 안전관리 기본법 제18조(재난안전상황실) — 시행 2026-07-22', '재난및안전관리기본법'),
 'COURT3': L('법원조직법 제3조(법원의 종류)·제7조(심판권의 행사) — 시행 2026-10-02', '법원조직법'),
 'COURT31': L('법원조직법 제31조(지원) — 시행 2026-10-02', '법원조직법'),
 'COURT33': L('법원조직법 제33조(시·군법원)·제34조(시·군법원의 관할) — 시행 2026-10-02', '법원조직법'),
 'COURTSET': L('각급 법원의 설치와 관할구역에 관한 법률 제2조(설치)·제4조(관할구역) — 시행 2026-03-17', '각급법원의설치와관할구역에관한법률'),
 'SPO': L('공소청법 제2조(공소청)·제3조(공소청의 설치와 관할구역)·제6조(공소청의 장 등) — 시행 2026-10-02', '공소청법'),
 'NTS': L('국세청과 그 소속기관 직제 제2조(소속기관)·제3조(직무) — 시행 2026-08-28', '국세청과그소속기관직제'),
 'NTS34': L('국세청과 그 소속기관 직제 제34조(세무서장) — 시행 2026-08-28', '국세청과그소속기관직제'),
 'MMA': L('병무청과 그 소속기관 직제 제2조·제3조·제21조 — 2026-12-11 확인', '병무청과그소속기관직제'),
 'MOEL': L('고용노동부와 그 소속기관 직제 제2조·제19조 — 2026-12-11 확인', '고용노동부와그소속기관직제'),
 'RDA3': L('농촌진흥법 제3조(지방농촌진흥기관) — 시행 2026-08-28', '농촌진흥법'),
 'TRAIN8': L('지방공무원 교육훈련법 제8조(교육훈련기관) — 시행 2022-01-13', '지방공무원교육훈련법'),
 'LIB29': L('도서관법 제29조(공공도서관의 설치 등) — 시행 2026-12-03', '도서관법'),
 'MUSEUM': L('박물관 및 미술관 진흥법 — 시행 2026-07-01(공립 박물관·미술관 설립 조문은 확인 필요)', '박물관및미술관진흥법'),
 'HOSP4': L('지방의료원의 설립 및 운영에 관한 법률 제4조(설립 및 등기) — 시행 2022-01-13', '지방의료원의설립및운영에관한법률'),
 'WATER': L('수도법 — 시행 2026-09-18(지방자치단체 수도사업 관련 조문은 확인 필요)', '수도법'),
 'MARKET17': L('농수산물 유통 및 가격안정에 관한 법률 제17조(도매시장의 개설 등) — 시행 2026-10-02', '농수산물유통및가격안정에관한법률'),
 'INVEST': L('지방자치단체 출자ㆍ출연 기관의 운영에 관한 법률 — 시행 2026-10-20(해당 기관의 설립 근거 조례·정관은 확인 필요)', '지방자치단체출자ㆍ출연기관의운영에관한법률'),
 'LGCORP': L('지방공기업법 — 시행 2026-10-20(해당 기업의 설립 조례는 확인 필요)', '지방공기업법'),
 'PUBINST': L('공공기관의 운영에 관한 법률 제4조(공공기관)·제5조(공공기관의 구분) — 시행 2026-10-02(해당 기관의 설립 근거법은 확인 필요)', '공공기관의운영에관한법률'),
 'GOVORG': L('정부조직법 제2조(중앙행정기관의 설치와 조직 등)·제3조(특별지방행정기관의 설치) — 시행 2026-10-02', '정부조직법'),
}
STRIP = re.compile(r'\s*\((구|전)[^)]*\)')
REG = re.compile(r'^(서울특별시|부산광역시|대구광역시|인천광역시|광주광역시|대전광역시|울산광역시|세종특별자치시|경기도|강원특별자치도|충청북도|충청남도|전북특별자치도|전라남도|경상북도|경상남도|제주특별자치도|전남광주통합특별시) ')
def clean(n): return REG.sub('', STRIP.sub('', n)).strip()

def laws_for(code):
    e = codes.get(code); n = d[code].get('n') or (e or {}).get('n', '')
    if not e: return []
    k = e.get('k', ''); t = clean(n); last = t.split(' ')[-1]; ids = []
    A = ids.append
    top = '·'.join(k.split(' · ')[-1:]) if ' · ' in k else k
    if '읍·면·동' in k or k.endswith('동 행정복지센터'): A('LG131')
    elif re.search(r'(시청|군청|구청)$', n) and ('시·군·구' in k or '구·군' in k or '서귀포시' in k): ids += ['LG125', 'ORG13', 'ORD']
    elif re.search(r'(특별시청|광역시청|특별자치시청|도청|특별자치도청)$', n): ids += ['LG125', 'ORG9', 'ORD']
    elif re.search(r'(청 · 실국 아래 과|청 · 본청|청 · 실국|실국 아래 과|청 아래 국·과|^본청$|^실국$)', k) or k.endswith('· 본청') or k.endswith('실국') or k.endswith('본청'): ids += ['LG125', 'ORG9', 'ORD']
    elif k.endswith(' 부서') and not re.search(r'(소방|경찰)', n): ids += ['LG125', 'ORG9', 'ORD']
    # 유형별(이름 기준)
    if '자치경찰위원회' in n: ids += ['POL18', 'ORG11_2', 'POLREG']
    if re.search(r'(경찰청)$', last) and '자치' not in last: ids += ['POL13', 'POLORG']
    if re.search(r'소방본부|소방재난본부|소방학교|소방서|소방행정과|소방감사담당관', n): ids += ['FIRE3', 'FIREORG']
    if '119종합상황실' in n or '종합방재센터' in last: ids += ['FIRE4']
    if re.search(r'119안전센터|119지역대|119출장소|안전센터$', last): ids += ['FIRE8']
    if re.search(r'(119구조대|119특수대응단|구조대|구급대|구조구급과)', last): ids += ['RESCUE']
    if re.search(r'(자연재난과|사회재난과|재난안전상황실)', last): ids += ['DISASTER18' if '상황실' in last else 'DISASTER']
    if last.endswith('보건환경연구원'): ids += ['ORG19']
    if last.endswith('농업기술센터') or '농업기술원' in n: ids += ['RDA3', 'ORG16']
    if last.endswith('인재개발원') or last.endswith('지방공무원교육원'): ids += ['ORG18', 'TRAIN8']
    if last.endswith('도서관') and '공원' not in last: ids += ['LIB29']
    if last.endswith('박물관') or last.endswith('미술관'): ids += ['MUSEUM']
    if last.endswith('의료원'): ids += ['HOSP4']
    if '상수도' in last and (last.endswith('본부') or last.endswith('사업소')): ids += ['WATER']
    if '도매시장' in last: ids += ['MARKET17']
    if '의회사무처' in n or last.endswith('의회사무처'): ids += ['ORG15']
    if '직속기관 · 사업소' in k or k.endswith('사업소'): ids += ['ORG20']
    # 법원
    if '소재 법원' in k or re.search(r'법원( |$)', n) and ('지원' in n or n.endswith('법원') or '원외재판부' in n):
        if re.search(r'(시법원|군법원)$', last): ids += ['COURT33', 'COURTSET']
        elif last.endswith('지원') or '원외재판부' in n: ids += ['COURT3', 'COURT31', 'COURTSET']
        else: ids += ['COURT3', 'COURTSET']
    if '공소청' in n or last.endswith('지청') and '공소청' in n: ids += ['SPO']
    if last.endswith('지방국세청'): ids += ['NTS']
    if last.endswith('세무서'): ids += ['NTS', 'NTS34']
    if '병무청' in last or last.endswith('병무지청'): ids += ['MMA']
    if '고용노동청' in last or last.endswith('고용노동지청'): ids += ['MOEL']
    # 출자·출연·공공기관
    if '출자출연' in k or '출연기관' in k: ids += ['INVEST']
    if k.endswith('공기업'): ids += ['LGCORP']
    if k.endswith('기타공공기관') or k.endswith('공공기관') and '기타' in k: ids += ['PUBINST']
    if k.endswith('처·청'): ids += ['GOVORG']
    seen = []; [seen.append(i) for i in ids if i not in seen]
    return seen

# 시·도 본청 행정기구 설치 조례 — 자치법규(law.go.kr)에서 2026-12-11 조회로 확인한 것만 적는다.
# (이름, 시행일, 확인한 조문). 전북·제주는 조례명을 확인하지 못해 넣지 않는다(공란 유지).
SIDO = {
    '서울': ('서울특별시 행정기구 설치 조례', '2025-07-01', '제3조(과·담당관 등의 설치)·제4조(실·본부·국의 설치)'),
    '부산': ('부산광역시 행정기구 설치 조례', '2026-09-23', '제3조(실·국·본부의 설치)'),
    '대구': ('대구광역시 행정기구 및 정원 조례', '2026-09-21', ''),
    '인천': ('인천광역시 행정기구 설치 조례', '2026-08-24', ''),
    '대전': ('대전광역시 행정기구 및 정원 조례', '2026-08-31', ''),
    '울산': ('울산광역시 행정기구 설치 조례', '2026-08-13', ''),
    '세종': ('세종특별자치시 행정기구 및 정원 조례', '2027-01-01', ''),
    '경기': ('경기도 행정기구 및 정원 조례', '2026-06-30', ''),
    '강원': ('강원특별자치도 행정기구설치 조례', '2026-12-04', ''),
    '충북': ('충청북도 행정기구 설치 조례', '2026-01-01', ''),
    '충남': ('충청남도 행정기구 및 정원 운영에 관한 조례', '2026-09-21', '제5조(실ㆍ국ㆍ본부의 설치)'),
    '경북': ('경상북도 행정기구 설치 조례', '2026-08-10', ''),
    '경남': ('경상남도 행정기구 설치 조례', '2026-10-01', ''),
    '전남광주': ('전남광주통합특별시 행정기구 설치 조례', '2026-09-21', '제6조(행정기구 설치기준)·제7조(본청 기구의 설치)'),
}
PREFIX = {'서울특별시청': '서울', '부산광역시청': '부산', '대구광역시청': '대구', '인천광역시청': '인천', '대전광역시청': '대전',
          '울산광역시청': '울산', '세종특별자치시청': '세종', '전남광주통합특별시청': '전남광주', '강원특별자치도청': '강원',
          '경기도청': '경기', '충청북도청': '충북', '충청남도청': '충남', '경상북도청': '경북', '경상남도청': '경남'}
SLUG = {'seoul': '서울', 'busan': '부산', 'daegu': '대구', 'incheon': '인천', 'daejeon': '대전', 'ulsan': '울산', 'sejong': '세종',
        'gyeonggi': '경기', 'gangwon': '강원', 'chungbuk': '충북', 'chungnam': '충남', 'gyeongbuk': '경북', 'gyeongnam': '경남'}
def sido_of(code):
    e = codes.get(code) or {}; k = e.get('k', '')
    head = k.split(' · ')[0]
    if ' · ' in k and head in PREFIX and not k.endswith('시·군·구') and not k.endswith('구·군'): return PREFIX[head]
    g = e.get('g') or ''
    m = re.match(r'do-dept:([a-z]+):', g)
    if m and m.group(1) in SLUG: return SLUG[m.group(1)]
    return None
def ord_item(code):
    r = sido_of(code)
    if r not in SIDO: return dict(ORD)
    nm, dt, art = SIDO[r]
    t = nm + (' ' + art if art else '') + ' — 시행 ' + dt + ('(조회 시점 표시)' if dt > '2026-12-11' else '') + (' (다른 조문은 확인 필요)' if art else ' (조문 확인 필요)')
    return {'t': t, 'u': 'https://www.law.go.kr/자치법규/' + nm.replace(' ', '')}

def build(ids, code):
    out = []
    for i in ids:
        out.append(ord_item(code) if i == 'ORD' else dict(LAW[i]))
    return out

n_with = 0; n_without = 0; byid = {}
for code, e in d.items():
    if code.startswith('_'): continue
    ids = laws_for(code)
    if ids:
        e['law'] = build(ids, code); n_with += 1
        for i in ids: byid[i] = byid.get(i, 0) + 1
    else:
        e.pop('law', None); n_without += 1
open(P, 'w').write(json.dumps(d, ensure_ascii=False, indent=2) + '\n')
print('law 있음', n_with, '공란', n_without)
print(sorted(byid.items(), key=lambda x: -x[1]))
