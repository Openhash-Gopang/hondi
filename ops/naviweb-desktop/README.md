# 나비웹 데스크톱

naviweb.kr/desktop 을 PC 프로그램(Electron)으로 엽니다. 화면은 사이트 그대로이고, 웹 브라우저로는 못 하던 것을 더합니다.

- 트레이 상주(창을 닫아도 폰 지시를 받음), 로그인 시 자동 실행, 전역 단축키 `Ctrl+Alt+N`, naviweb:// 링크, 네이티브 알림
- 사이트 자동 반영: 10분마다 naviweb.kr 이 바뀌었는지 보고, 쓰는 중이 아닐 때 새로 불러옵니다
- 프로그램 자동 업데이트: 4시간마다 확인해 내려받고, 다음 실행·종료 때 적용합니다(electron-updater, 릴리스 `desktop-latest`)
- 웹에는 `window.naviwebDesktop`(앱 여부·버전·내 PC 여부)만 알리고, 사용자 에이전트에 `NaviwebDesktop/버전` 을 붙입니다

## 내장 도우미 (0.2.0)
Chrome 확장 "나비웹 도우미"를 설치하지 않아도 앱이 같은 일을 합니다. 확장과 같은 소스(`helper/`, 확장 0.7.14)를 앱 안에서 돌리고, 확장이 쓰던 `chrome.*` 기능은 `src/helper-host.js` 가 Electron 으로 대신합니다.
- 나비웹 화면은 확장이 있을 때와 똑같이 `postMessage` 로 도우미를 찾고 일을 맡깁니다(다리 `bridge.js` 를 preload 가 넣음).
- 기관 사이트는 별도 작업 창에서 열립니다. 이 창의 로그인 상태는 나비웹 화면과 분리된 보관소(`persist:naviweb-task`)에 남습니다.
- 화면 조작 스크립트(`content.js`)는 `src/task-preload.js` 가 페이지와 분리된 환경에 넣습니다.
- 도우미는 앱과 함께 갱신됩니다(확장 스토어·설치 안내·사이트 접근 허용 창 없음). `helper/` 를 확장 소스와 맞출 때는 파일을 그대로 덮어쓰고 `npm run test:helper` 를 돌립니다.
- 시험: `xvfb-run -a npm run test:helper`(Linux) — 나비웹 화면 연결, 작업 창, 읽기·클릭·입력, 액자, 팝업, 실제 마우스 입력, PDF 를 확인합니다.

다음 단계(설계: 사용법 고급 24장): 폰 PDV 와 잠금 백업, 사이트 로그인 정보 보관·승인 후 대신 로그인.

## 빌드·배포
`.github/workflows/desktop-build.yml` 이 Windows 설치 파일을 만들어 릴리스 `desktop-latest` 에 올립니다(수동 실행 또는 이 폴더 변경이 main 에 병합될 때).
설치 파일 주소: https://github.com/Openhash-Gopang/hondi/releases/download/desktop-latest/NaviwebDesktop-Setup.exe
코드 서명 인증서가 없는 동안에는 Windows SmartScreen 이 경고를 보일 수 있습니다(추가 정보 → 실행).

로컬 실행: `cd ops/naviweb-desktop && npm i && npm start`

## Electron 버전 주의 (2026-12-06)
나비웹의 키 서명은 WebCrypto `Ed25519`를 쓴다. 이 알고리즘은 Chromium 137부터 기본 지원이므로 Electron 33(Chromium 130)에서는 로그인 시 `generateKey ... Unrecognized name` 오류가 났다. Electron은 40 이상을 유지한다.
