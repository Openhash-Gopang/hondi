# 나비웹 데스크톱

naviweb.kr/desktop 을 PC 프로그램(Electron)으로 엽니다. 화면은 사이트 그대로이고, 웹 브라우저로는 못 하던 것을 더합니다.

- 트레이 상주(창을 닫아도 폰 지시를 받음), 로그인 시 자동 실행, 전역 단축키 `Ctrl+Alt+N`, naviweb:// 링크, 네이티브 알림
- 사이트 자동 반영: 10분마다 naviweb.kr 이 바뀌었는지 보고, 쓰는 중이 아닐 때 새로 불러옵니다
- 프로그램 자동 업데이트: 4시간마다 확인해 내려받고, 다음 실행·종료 때 적용합니다(electron-updater, 릴리스 `desktop-latest`)
- 웹에는 `window.naviwebDesktop`(앱 여부·버전·내 PC 여부)만 알리고, 사용자 에이전트에 `NaviwebDesktop/버전` 을 붙입니다

다음 단계(설계: 사용법 고급 24장): 폰 PDV 와 잠금 백업, 폰 지문 승인으로 사이트 인증 대행, 나비웹 도우미 내장.

## 빌드·배포
`.github/workflows/desktop-build.yml` 이 Windows 설치 파일을 만들어 릴리스 `desktop-latest` 에 올립니다(수동 실행 또는 이 폴더 변경이 main 에 병합될 때).
설치 파일 주소: https://github.com/Openhash-Gopang/hondi/releases/download/desktop-latest/NaviwebDesktop-Setup.exe
코드 서명 인증서가 없는 동안에는 Windows SmartScreen 이 경고를 보일 수 있습니다(추가 정보 → 실행).

로컬 실행: `cd ops/naviweb-desktop && npm i && npm start`

## Electron 버전 주의 (2026-12-06)
나비웹의 키 서명은 WebCrypto `Ed25519`를 쓴다. 이 알고리즘은 Chromium 137부터 기본 지원이므로 Electron 33(Chromium 130)에서는 로그인 시 `generateKey ... Unrecognized name` 오류가 났다. Electron은 40 이상을 유지한다.
