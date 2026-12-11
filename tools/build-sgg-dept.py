#!/usr/bin/env python3
"""시·군·구 부서(국·과) 등록기 — tools/region-data/sgg-dept.json 의 부서를 agency-codes.json 과 agency-duties.json 에 올린다.

규칙(나비웹 방침)
- 부서 이름과 소속 국은 해당 자치단체 누리집에서 읽은 것만 적는다(출처 주소·수집일은 자료 파일에 있다).
- 업무 내용은 확인하지 못했으므로 상태는 inferred(이름으로 유추한 일반 설명)이고, 해당 부서가 직접 수정한다.
- 번호는 임시 번호 <지역 접두 6자리>NNNN 이다(서울 099401, 부산 099300). 같은 (이름, 구분)이면 같은 번호를 쓴다(멱등).
- 법규는 tools/build-agency-law.py 가 이 구분('<지역> · 시·군·구 아래 과')에 대해 지방자치법·기구 규정·해당 구 행정기구 설치 조례를 넣는다.
사용: python3 tools/build-sgg-dept.py [--check]
"""
import json, os, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CP = os.path.join(ROOT, 'assets/agency-codes.json')
DP = os.path.join(ROOT, 'assets/agency-duties.json')
DATA = json.load(open(os.path.join(ROOT, 'tools/region-data/sgg-dept.json'), encoding='utf-8'))
REGION_PRE = {'서울특별시': '099401', '부산광역시': '099300', '대전광역시': '099404', '울산광역시': '099405', '인천광역시': '099402', '전남광주통합특별시': '099407', '대구광역시': '099403', '경기도': '099409', '강원특별자치도': '099408', '충청북도': '099410', '충청남도': '099411', '전북특별자치도': '099412', '경상북도': '099413', '경상남도': '099414', '세종특별자치시': '099406'}   # 임시 번호 접두(서울=build_region_directories.py 의 지역 번호, 부산=기존 부산 목록의 접두)

# 이름 어간 → 일반적으로 이런 일을 하는 부서라는 짧은 설명(유추). 없는 어간은 아래 기본 문구를 쓴다.
STEM = {
 '건축': ['건축허가·신고·사용승인 등 건축 인허가', '건축물대장 관리와 위반건축물 정리', '건축물 안전·유지관리 관련 업무'],
 '도시계획': ['도시관리계획과 지구단위계획 관련 업무', '개발행위허가 등 토지 이용 관련 업무'],
 '주택': ['주택 정책과 공동주택 관련 업무', '주택 인허가·관리 관련 업무'],
 '부동산정보': ['개별공시지가·부동산 가격 공시 관련 업무', '지적·토지 관련 민원'],
 '공원녹지': ['공원·녹지 조성과 관리', '가로수·도시숲 관리'],
 '도로': ['도로 건설·유지관리', '도로 점용 등 도로 관련 업무'],
 '치수': ['하천·하수도·침수 예방 관련 업무'],
 '교통행정': ['교통 정책과 대중교통 관련 업무', '교통 시설과 주정차 관련 업무'],
 '주차관리': ['주차장 설치·관리와 주차 단속 관련 업무'],
 '청소행정': ['생활폐기물 수거·처리와 청소 관련 업무'],
 '환경': ['환경 보전과 오염 관리 관련 업무'],
 '복지정책': ['지역 복지 정책 수립과 복지 사업 총괄'],
 '생활보장': ['기초생활보장 등 저소득층 지원 업무'],
 '어르신복지': ['어르신 복지와 노인 일자리 관련 업무'],
 '장애인복지': ['장애인 복지와 지원 관련 업무'],
 '아동청소년': ['아동·청소년 복지와 지원 관련 업무'],
 '가족정책': ['가족·돌봄 지원 정책 관련 업무'],
 '민원여권': ['민원 발급과 여권 업무'],
 '총무': ['구청 조직·인사·서무 등 일반 행정'],
 '자치행정': ['자치행정과 주민자치 관련 업무'],
 '행정지원': ['구청 내부 행정 지원과 청사 관리'],
 '기획예산': ['구 정책 기획과 예산 편성'],
 '재무': ['구 재산과 회계 관리'],
 '세무관리': ['지방세 부과·관리 관련 업무'],
 '재산세': ['재산세 부과·관리 관련 업무'],
 '지방소득세': ['지방소득세 부과·관리 관련 업무'],
 '감사': ['구청 감사와 청렴 시책'],
 '홍보': ['구정 홍보와 언론 관련 업무'],
 '지역경제': ['지역 경제·상권·소상공인 지원 관련 업무'],
 '일자리': ['일자리 창출과 취업 지원 관련 업무'],
 '문화': ['문화·예술 진흥과 문화 행사 관련 업무'],
 '체육': ['체육 진흥과 체육 시설 관련 업무'],
 '관광': ['관광 진흥 관련 업무'],
 '교육지원': ['교육 경비 지원과 지역 교육 협력 업무'],
 '보건행정': ['보건소 일반 행정과 보건 사업 총괄'],
 '위생': ['식품·공중위생 관련 지도·점검 업무'],
 '건강증진': ['건강 증진과 예방 사업 관련 업무'],
 '의약': ['의료기관·약국 관련 업무'],
 '재난안전': ['재난 예방·대응과 안전 관리 관련 업무'],
 '도시안전': ['도시 안전 관리와 재난 대응 관련 업무'],
 '건설관리': ['구 관내 건설 공사와 시설물 관리'],
 '스마트도시': ['스마트도시와 정보화 관련 업무'],
 '통합돌봄': ['돌봄이 필요한 주민의 통합 지원 업무'],
 '청년정책': ['청년 정책과 지원 관련 업무'],
 '재건축사업': ['재건축 사업 관련 업무'],
 '도시정비': ['재개발·정비사업 관련 업무'],
}
DEFAULT_D = '이름으로 유추한 일반 설명 — 구체 업무는 해당 부서가 확인해 채운다.'
NOTE = ('이 부서의 이름과 소속 국은 {src} 에서 {date}에 읽었습니다. 업무 내용은 확인하지 못해 이름으로 유추한 일반 설명이며, '
        '해당 부서가 직접 수정할 예정입니다. 구체 업무·담당·연락처는 확인 필요.')

def stem_of(name):
    import re
    last = name.split(' ')[-1]
    s = re.sub(r'(담당관|추진단|사업단|사무국|센터|과|팀|단|실|국|본부|소)$', '', last)
    return s

def d_for(name):
    s = stem_of(name)
    for key, lst in STEM.items():
        if s == key or s.startswith(key):
            return lst[:]
    return [DEFAULT_D]

codes = json.load(open(CP, encoding='utf-8'))
duties = json.load(open(DP, encoding='utf-8'))
made = 0; nxt_by = {}
for region, gus in DATA['regions'].items():
    pre = REGION_PRE[region]
    have = {(v['n'], v['k']): k for k, v in codes.items() if k.startswith(pre)}
    nxt = max([int(k[6:]) for k in codes if k.startswith(pre)] or [0]) + 1
    K = f'{region} · 시·군·구 아래 과'
    for gu, g in gus.items():
        names = []
        for up, items in g['org']:
            if up != '-': names.append((up, up, None))
            for it in items: names.append((it, it, up if up != '-' else None))
        for _, leaf, up in names:
            n = f'{region} {gu} {leaf}'
            c = have.get((n, K))
            if not c:
                c = pre + '%04d' % nxt; nxt += 1; have[(n, K)] = c
            codes[c] = {'n': n, 'k': K, 'sp': None, 'g': None, 'tmp': 1}
            note = NOTE.format(src=g['src'], date=g['date'])
            if up: note += f' 소속 국: {up}(누리집 표시 순서로 묶은 것이라 확인 필요).'
            if g.get('note'): note += ' 참고: ' + g['note']
            if c not in duties or duties[c].get('st') == 'inferred':
                law = (duties.get(c) or {}).get('law', [])   # 법규는 build-agency-law.py 가 채우므로 있으면 그대로 둔다
                duties[c] = {'n': n, 'st': 'inferred', 'ver': 'v1.0', 'v': DATA['asOf'], 'note': note, 'd': d_for(leaf), 'c': [], 'l': [], 's': [], 'law': law}
            made += 1
text_c = json.dumps(codes, ensure_ascii=False, separators=(',', ':'))
text_d = json.dumps(duties, ensure_ascii=False, separators=(',', ':')) + '\n'
if '--check' in sys.argv:
    same = open(CP, encoding='utf-8').read() == text_c and open(DP, encoding='utf-8').read() == text_d
    print('동기화됨' if same else '어긋남 — python3 tools/build-sgg-dept.py 를 다시 실행'); sys.exit(0 if same else 1)
open(CP, 'w', encoding='utf-8').write(text_c)
open(DP, 'w', encoding='utf-8').write(text_d)
print('부서', made, '건 반영')
