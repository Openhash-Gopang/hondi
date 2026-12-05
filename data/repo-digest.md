# hondi.net 저장소 요약
- 갱신: 2026-12-05 19:15 KST · 기준 커밋 24c5d51a
- 전문가 페르소나 전용 페이지 154개 · 등록된 SP 886건
- 이 요약은 자동 생성되며 저장소의 확정된 내용만 담는다. 계획·논의 단계 항목은 확정이 아니다.

## 최근 변경(최신순)
- 2026-12-05 Merge pull request #1374 from Openhash-Gopang/fix/chat-sync-clean-start
- 2026-12-05 fix: 폰 화면 초기화 — PC 가 대화를 새로 시작하면 폰의 PC 대화도 비우고, 패널을 닫을 때 지시 카드 목록도 비움
- 2026-12-05 Merge pull request #1373 from Openhash-Gopang/perf/chat-sync-auth-cache
- 2026-12-05 perf: 폰↔PC 동기화 인증 결과 60초 기억(요청당 프로필 조회 제거)
- 2026-12-05 Merge pull request #1372 from Openhash-Gopang/perf/chat-sync-do-store
- 2026-12-05 perf: 폰↔PC 지시·기기 현황을 허브(Durable Object) 저장소로 — PocketBase 왕복 제거
- 2026-12-05 Merge pull request #1371 from Openhash-Gopang/feat/chat-sync-fast
- 2026-12-05 feat: 폰 지시를 열려 있는 페이지의 대화창에 입력(hondi-embed-type), 끼워 넣은 대화창은 폰 연결 제외
- 2026-12-05 feat: 폰↔PC 동기화 즉시 전달 — ChatSyncHub(WebSocket 깨우기) + /chat/sync/ws
- 2026-12-05 Merge pull request #1370 from Openhash-Gopang/fix/pc-link-log
- 2026-12-05 fix: 폰에서 PC 직접 입력 대화 이어 보기(로그 역할명 assistant 처리, 중복 제거)
- 2026-12-05 Merge pull request #1369 from Openhash-Gopang/feat/chat-sync-phone
- 2026-12-05 feat: 폰 입력창을 PC 대화창으로 — PC 켜짐 시 지시 전송, 승인 카드(pc-link.js)
- 2026-12-05 Merge pull request #1368 from Openhash-Gopang/feat/chat-sync-since
- 2026-12-05 feat(worker): 지시 목록을 since 로 바뀐 것만 읽게 함
- 2026-12-05 Merge pull request #1367 from Openhash-Gopang/feat/chat-sync
- 2026-12-05 feat(worker): 폰↔PC 대화 동기화·원격 실행 서버(/chat/sync/*)
- 2026-12-05 Merge pull request #1366 from Openhash-Gopang/feat/doc-find-expand
- 2026-12-05 서류 검색: 서술형 설명을 서류 이름으로 풀어 주는 /doc-find/expand 추가
- 2026-12-05 Merge pull request #1365 from Openhash-Gopang/feat/doc-form-sp-v14
- 2026-12-05 SP_DOC_FORM v1.4: 서류 목록·서식 DB에 없는 서류는 새로 구성하고 DB 추가를 제안
- 2026-12-05 Merge pull request #1364 from Openhash-Gopang/feat/plan-streak-20261205
- 2026-12-05 계획서 DB: 연속 3회 같은 수정 판정(이용 기록), 자동 되돌림, 자동 변경 목록
- 2026-12-05 Merge pull request #1363 from Openhash-Gopang/feat/plan-change-triage-20261205
- 2026-12-05 계획서 DB: 최초 템플릿 + 이용 중 수정의 즉시 반영·추후 검증·무시 분류(/procedures/change)
- 2026-12-05 Merge pull request #1362 from Openhash-Gopang/feat/plan-final-20261205
- 2026-12-05 계획서 DB: 최종본 저장(/procedures/final) — 검증 중 상태, 서로 다른 사용자 3명이면 자동 승인
- 2026-12-05 Merge pull request #1361 from Openhash-Gopang/feat/plan-seed-20261205
- 2026-12-05 계획서 DB: 첫 계획서 초안(민사 소송 소장 접수)과 초안 올리기 스크립트
- 2026-12-05 Merge pull request #1360 from Openhash-Gopang/feat/plan-db-design-20261205
- 2026-12-05 계획서 DB: 단계 필드 확장, 차이 기록(plan_deviations)·API, K-Compose가 승인된 템플릿을 참고
- 2026-12-04 Merge pull request #1359 from Openhash-Gopang/feat/kseries-exec-mode-20261204
- 2026-12-04 K-Compose 단계별 exec_mode(api|helper) + K-Execute 분배, /kmail/assist 단계 실행
- 2026-12-04 Merge pull request #1358 from Openhash-Gopang/fix/kseries-internal-tags-20261204
- 2026-12-04 K-Series: 내부 태그(PROCEDURE_MAP_LOOKUP·*_AWAIT_USER) 숨김, 본문 없는 K-Compose 는 목표 확인으로
- 2026-12-04 Merge pull request #1357 from Openhash-Gopang/feat/assist-force-intent-20261204
- 2026-12-04 /kmail/assist: force_intent 요청은 AC 를 거치지 않고 K-Intent → K-Compose 로 시작
- 2026-12-04 Merge pull request #1356 from Openhash-Gopang/feat/assist-kintent-20261204
- 2026-12-04 /kmail/assist: AC 의 CALL_KINTENT 를 받아 K-Intent → K-Compose 호출, intent 경로 반환
- 2026-12-01 Merge pull request #1353 from Openhash-Gopang/feat/plan-credit-expiry-refund-20261201

## 주요 페이지(전문가 페르소나 전용 페이지 제외)
- /pages/about-hondi.html — about-hondi.html
- /pages/administration-research.html — 행정 자동화의 경계
- /pages/administrative-scrivener-simulation.html — 행정 시뮬레이션 — 행정사 보조 AI
- /pages/advisor-steps.html — 단계별 구매 자문 — K-Advisor
- /pages/agents.html — 에이전트
- /pages/ai-engine.html — AI 엔진
- /pages/ai-types.html — ai-types.html
- /pages/appraiser-simulation.html — 감정 시뮬레이션 — 감정평가사 보조 AI
- /pages/appraiser-valuation.html — 가치평가 — 감정평가사 보조 AI
- /pages/core-prompts.html — 핵심 프롬프트
- /pages/dashboard.html — 대시보드
- /pages/digit-code.html — 나비 숫자 코드
- /pages/equity-bid-competition.html — 서비스·가격 경쟁력 분석 (시스템 테스트)
- /pages/equity-bid-pricing.html — 요금·매출 (시스템 테스트)
- /pages/equity-bid-scenarios.html — 점유율 시나리오 (시스템 테스트)
- /pages/equity-bid-subscribers.html — 직역별 잠재 가입자 (시스템 테스트)
- /pages/equity-bid-test.html — 자회사 지분 5% 입찰 (시스템 테스트)
- /pages/expert-chat.html — 전문가 업무 보조 AI
- /pages/expert-counsel.html — 단계별 상담 — 상담 AI
- /pages/expert-personas-docs.html — 문서 양식 — 전문가 페르소나
- /pages/expert-personas.html — 전문가 페르소나
- /pages/expert-write.html — 서류 작성하기 — 보건의료 보조 AI
- /pages/intro-administrative-scrivener.html — 행정사 보조 AI 소개서
- /pages/intro-appraiser.html — 감정평가사 보조 AI 소개서
- /pages/intro-judicial-scrivener.html — 법무사 보조 AI 소개서
- /pages/intro-patent-attorney.html — 변리사 보조 AI 소개서
- /pages/intro-tax-accounting.html — 세무·회계 보조 AI 소개서
- /pages/jeju-gov-automation-draft.html — 제주 AI 행정 — 기관·실국과·읍면동 실행 지도
- /pages/judicial-simulation.html — 법무 시뮬레이션 — 법무사 보조 AI
- /pages/k-evaluation.html — K-Evaluation — 감정평가사 보조 AI 성능 시험
- /pages/klaw-llm-verdict-validation.html — K-Law 후보 LLM 가상 판결문 검증
- /pages/klaw-research.html — 법원 중심에서 당사자 합의 중심으로 축의 이동
- /pages/klaw-simulation-record.html — 가상 판결문 생성 테스트 기록
- /pages/ktax-simulation.html — 절세 시뮬레이션 — K-Tax
- /pages/lawyer-simulation.html — 법률 시뮬레이션 — 변호사 보조 AI
- /pages/legislative-research.html — 입법 — DAWN과 선례의 순환
- /pages/naviwb.html — naviwb
- /pages/openhash.html — OpenHash
- /pages/openrouter-key-guide.html — OpenRouter API Key 발급 절차 안내
- /pages/org-admin.html — 나비 AI 사이트 관리
- /pages/org-ai.html — 나비 AI
- /pages/overview.html — 개요
- /pages/patent-attorney-bio-pharma-simulation.html — 바이오·제약 출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-chemistry-materials-simulation.html — 화학·소재 출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-design-simulation.html — 디자인 출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-ip-strategy-simulation.html — IP전략·특허맵 분석 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-it-software-simulation.html — IT·소프트웨어 출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-licensing-simulation.html — 라이선싱·기술이전계약 계약 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-mechanical-electrical-simulation.html — 기계·전기전자 출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-pct-international-simulation.html — PCT·해외출원 해외출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-simulation.html — 출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-trademark-simulation.html — 상표 출원 시뮬레이션 — 변리사 보조 AI
- /pages/patent-attorney-trial-litigation-simulation.html — 심판·심결취소소송 심판청구 시뮬레이션 — 변리사 보조 AI
- /pages/plan-architecture.html — K-Plan 아키텍처 — 나비 (Navi)
- /pages/presentations.html — 나비 프레젠테이션
- /pages/professor.html — 학습 트랙 — K-Professor
- /pages/profile-assistant.html — 나비 프로필 작성
- /pages/project-support-technical.html — 기술적 상세 — 국내 서버 전환 검토
- /pages/project-support.html — 나비 프로젝트 지원 — 국내 AI 서버 구축
- /pages/prompt-editor.html — Prompt Editor
- /pages/prompt-status.html — 프롬프트 작성 상황
- /pages/prompts.html — 프롬프트(SP) 검색
- /pages/regional-gov.html — 전국 지방행정 AI
- /pages/routing-architecture.html — 라우팅 아키텍처 — 나비 (Navi)
- /pages/rule-of-law.html — 법치국가
- /pages/scenario-test.html — 시나리오 테스트
- /pages/scenarios.html — scenarios.html
- /pages/scrivener-write.html — 서류 작성하기 — 보조 AI
- /pages/search-tab.html — 사용자 검색
- /pages/sp-editor.html — SP 편집기

## 전문가 페르소나 전용 페이지 id
accountant-audit, accountant-due-diligence, accountant-forensic, accountant-ifrs, accountant-internal-control, accountant-ipo, accountant-nonprofit-public, accountant-restructuring, accountant-valuation, accountant, administrative-scrivener, advanced-practice-nurse, advisor, ai-assistant, appraiser, architect, chef, consent-sale, customs-broker, dental-hygienist, dental-technician, dentist, dietitian, electrical-safety-engineer, financial-planner, fire-safety-manager, gas-safety-engineer, gov-agency, hairdresser, health-educator, hondi-market, indtransform-01, indtransform-10, indtransform-56, industrial-safety-consultant, jeju-gov-automation, judicial-scrivener, k-government, k-services, klaw, labor-attorney, landscape-engineer, lawyer-administrative, lawyer-antitrust, lawyer-arbitration, lawyer-auction, lawyer-broadcasting, lawyer-civil, lawyer-collection, lawyer-commercial, lawyer-constitutional, lawyer-construction, lawyer-corporate, lawyer-criminal, lawyer-damages, lawyer-energy, lawyer-entertainment, lawyer-environmental, lawyer-execution, lawyer-expropriation, lawyer-family, lawyer-finance, lawyer-foodpharma, lawyer-government-contract, lawyer-guardianship, lawyer-immigration, lawyer-inheritance, lawyer-insolvency, lawyer-insurance, lawyer-international-arbitration, lawyer-international-relations, lawyer-international-transactions, lawyer-it, lawyer-juvenile, lawyer-legislation, lawyer-maritime, lawyer-military, lawyer-overseas-investment, lawyer-realestate, lawyer-redevelopment, lawyer-religious, lawyer-school-violence, lawyer-securities, lawyer-shipbuilding, lawyer-sports, lawyer-startup, lawyer-trade, lawyer-traffic, lawyer, loss-adjuster, marine-engineer, marine-pilot, medical-lab-technologist, midwife, naval-architect, navigation-officer, nurse, occupational-therapist, optician, paramedic, patent-attorney-bio-pharma, patent-attorney-chemistry-materials, patent-attorney-design, patent-attorney-ip-strategy, patent-attorney-it-software, patent-attorney-licensing, patent-attorney-mechanical-electrical, patent-attorney-pct-international, patent-attorney-trademark, patent-attorney-trial-litigation, patent-attorney, pharmacist, physical-therapist, physician-anesthesiology, physician-cardiothoracic, physician-dermatology, physician-emergency, physician-ent, physician-internal-medicine, physician-lab-medicine, physician-neurology, physician-nuclear-medicine, physician-obgyn, physician-occupational, physician-ophthalmology, physician-orthopedics, physician-pathology, physician-pediatrics, physician-plastic, physician-preventive, physician-psychiatry, physician-radiation-oncology, physician-radiology, physician-rehabilitation, physician-surgery, physician-urology, physician, professional-ai, professional-engineer, professor-persona, radiologic-technologist, real-estate-agent, sanitarian, security-engineer, speech-language-pathologist, sports-instructor, surveying-engineer, tax-accountant, tour-guide, traditional-medicine-doctor, translator-interpreter, usage-guide, veterinarian, weather-forecaster

## ROADMAP.md 발췌(계획 — 확정 아님)
# ROADMAP — 나비 디지털 여권

각 Phase는 이전 Phase의 신뢰·표준 정합을 전제로 하며, 되돌아가 재작업하지 않는 것을 목표로 한다.
표준 기종은 전 Phase에서 **Galaxy Z Fold 8**로 고정.

---

## Phase 0 — 국내용 신뢰 구축 (제주 → 전국)

**목표**: 국제 확장 이전에 국내에서 "나비 지갑에 담긴 신원 credential이 실제로 신뢰할 만하다"는
실적을 쌓는다. 기존 Navi 인프라(GWP, PDV, device-link 인증)를 재사용한다.

### 0.1 신원 credential 스키마 설계
- W3C Verifiable Credentials 포맷 채택 (국제표준 정합을 염두에 둔 선제 설계)
- 기존 `users` 저장소의 GUID 체계 위에 DID(분산신원) 레이어 추가
- Knox Vault에 서명키 격리 저장 — device-link 인증 흐름(X25519/Ed25519)에서 이미 확립된
  "서버는 개인키를 절대 보지 않는다" 패턴 그대로 승계

### 0.2 지자체 발급 연동
- 제주도청(kgov) 발급 절차와 연동 — G18 HUMAN-AUTHORITY-GATE-SCHEMA(담당부서 확인·승인 게이트) 재사용
- 정부24 연동 시 §REQUIRED-DOCUMENTS 흐름 활용 (kgov SP-10에 이미 존재)

### 0.3 이동수단 실증
- 제주 내 신원 확인이 필요한 서비스(대중교통, 공공시설 출입 등) 1~2개 파일럿
- NFC(eSE) 제시 UX를 Z Fold 8에서 실제 하드웨어로 검증

### 0.4 전국 확장
- 기존 진행 중인 Navi 전국 확장(province-master-data) 작업과 동기화
- 시/도별 발급기관 차이를 흡수하는 어댑터 레이어 설계

**Phase 0 완료 기준**: 최소 1개 지자체에서 발급~검증까지 엔드투엔드 실사용 사례 확보

---

## Phase 1 — 국제표준 참조 구현체화

**목표**: 나비 지갑을 "새로운 시스템"이 아니라 "각국이 이미 합의한 국제표준을 지키는 도구"로
포지셔닝해 각국의 채택 저항을 최소화한다.

### 1.1 표준 정합 작업
| 표준 | 대응 작업 |
|---|---|
| ICAO Doc 9303 / DTC Type 1~3 | credential 구조를 DTC 스키마에 맞춰 매핑 |
| ISO/IEC 18013-5 (mDL) | NFC/BLE 근접 제시 프로토콜 구현 — Z Fold 8 eSE 활용 |
| W3C Verifiable Credentials + DID | Phase 0에서 선제 설계한 스키마를 정식 스펙에 맞춰 검증 |
| eIDAS 2.0 (EU Digital Identity Wallet) | 신뢰목록(Trust List) 상호운용 방식을 참고 모델로 채택 |

### 1.2 PKI 신뢰 구조
- 각국 발급기관 루트 인증서를 ICAO PKD(Public Key Directory)에 등록하는 절차는
  **국가의 몫**으로 남겨둔다 — 나비/오픈해시가 이를 대신 발급하지 않음
- 나비 지갑은 PKD에 등록된 루트만 신뢰하는 검증기(verifier) 역할

### 1.3 생체정보 국경 간 처리
- ZK(영지식증명) 방식 설계: "이 사람이 이 credential의 소유자임"만 증명, 생체정보 원본 미전송
- Knox Vault 내 로컬 생체인증(지문/얼굴)으로 credential 잠금 해제 — 분실 시에도 credential 노출 방지

### 1.4 대외 포지셔닝
- ICAO/eIDAS 워킹그룹 대상 "참조 구현체" 문서 작성 (기술 스펙 + 국내 실적 근거)
- 신규 프로토콜 제안이 아니라 기존 표준의 오픈소스 구현 사례로 제출

**Phase 1 완료 기준**: 최소 1개 국제표준(예: ISO 18013-5)에 대한 상호운용성 테스트 통과

---

## Phase 2 — 오픈해시 감사·투명성 레이어 통합

**목표**: 오픈해시 분산원장을 국가 시스템의 대체물이 아니라 **감사 로그**로만 통합한다.
신원정보 원본은 어떤 경우에도 오픈해시에 기록되지 않는다.

### 2.1 기록 대상 (해시만)

## README.md 발췌
# Openhash-Gopang / Passport

**나비(Navi) 오픈해시 기반 디지털 여권 프로젝트**

## 한 줄 요약

각국이 이미 채택 중인 국제 신원 표준(ICAO DTC, ISO/IEC 18013-5 mDL, eIDAS 2.0)의
**참조 구현체(reference implementation)**로서 나비 지갑을 제공하고, 오픈해시 분산원장은
신원정보 자체가 아니라 **폐기/신뢰목록 변경 이력의 위변조 불가능한 감사 로그**로만 기여한다.

국가의 발급 권한을 대체하지 않는다. 국가 시스템 위에 얹히는 감사·투명성 레이어다.

## 표준 기종

**Samsung Galaxy Z Fold 8** (SM-F971N)

| 항목 | 사양 | 여권 프로젝트에서의 역할 |
|---|---|---|
| AP | Snapdragon 8 Elite Gen 5 | TEE 연산 |
| 보안 | Knox Vault | 개인키(서명키) 격리 저장 — OS/앱 레벨 노출 차단 |
| 통신 | eSE 기반 NFC | mDL 표준 근접 제시 (공항 게이트 리더기 호환) |
| 배터리 | 4,800mAh | — |
| 화면 | 커버 + 메인(4:3 와이드) 듀얼 디스플레이 | 본인 확인용/심사관용 화면 분리 제시 UX |
| OS | Android 17 (One UI 8) | Personal Data Engine 로컬 처리 활용 가능성 |

## 핵심 원칙 (나비 기존 원칙 승계)

- **"서버는 평문을 못 읽는다"**: 신원정보 원본은 각국 로컬 시스템 + 사용자 기기에만 존재
- **절차가 기관보다 먼저**: 국가별 발급 절차 차이를 흡수하는 것은 나비 지갑, 오픈해시는 결과(해시)만 앵커링
- **감사 로그 ≠ 신원 데이터베이스**: 오픈해시 노드는 신원정보 대신 폐기·서명키 교체 이력의 해시만 기록

## 3단계 로드맵

1. **Phase 0 — 국내 신뢰 구축**: 제주 → 전국 디지털 신분증/이동수단 (기존 Navi 인프라 확장)
2. **Phase 1 — 국제표준 정합**: ICAO DTC / ISO 18013-5 / eIDAS 2.0 참조 구현체화
3. **Phase 2 — 감사·투명성 레이어**: 오픈해시를 국가 PKI 루트 대체가 아닌 폐기·신뢰목록 이력 앵커링 레이어로 통합

자세한 내용은 [ROADMAP.md](./ROADMAP.md) 참고.

## 관련 저장소
