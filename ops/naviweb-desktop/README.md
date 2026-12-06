# 나비웹 데스크톱

naviweb.kr/desktop 을 PC 프로그램(Electron)으로 엽니다. 화면은 사이트 그대로이고, 웹 브라우저로는 못 하던 것을 더합니다.

- 트레이 상주(창을 닫아도 폰 지시를 받음), 로그인 시 자동 실행, 전역 단축키 `Ctrl+Alt+N`, naviweb:// 링크, 네이티브 알림
- 사이트 자동 반영: 10분마다 naviweb.kr 이 바뀌었는지 보고, 쓰는 중이 아닐 때 새로 불러옵니다
- 프로그램 자동 업데이트: 4시간마다 확인해 내려받고, 다음 실행·종료 때 적용합니다(electron-updater, Cloudflare R2 `download.naviweb.kr/desktop/`, 안 되면 GitHub 릴리스 `desktop-latest`)
- 웹에는 `window.naviwebDesktop`(앱 여부·버전·내 PC 여부)만 알리고, 사용자 에이전트에 `NaviwebDesktop/버전` 을 붙입니다

## 내장 도우미 (0.2.0)
Chrome 확장 "나비웹 도우미"를 설치하지 않아도 앱이 같은 일을 합니다. 확장과 같은 소스(`helper/`, 확장 0.7.14)를 앱 안에서 돌리고, 확장이 쓰던 `chrome.*` 기능은 `src/helper-host.js` 가 Electron 으로 대신합니다.
- 나비웹 화면은 확장이 있을 때와 똑같이 `postMessage` 로 도우미를 찾고 일을 맡깁니다(다리 `bridge.js` 를 preload 가 넣음).
- 기관 사이트는 별도 작업 창에서 열립니다. 이 창의 로그인 상태는 나비웹 화면과 분리된 보관소(`persist:naviweb-task`)에 남습니다.
- 화면 조작 스크립트(`content.js`)는 `src/task-preload.js` 가 페이지와 분리된 환경에 넣습니다.
- 도우미는 앱과 함께 갱신됩니다(확장 스토어·설치 안내·사이트 접근 허용 창 없음). `helper/` 를 확장 소스와 맞출 때는 파일을 그대로 덮어쓰고 `npm run test:helper` 를 돌립니다.
- 시험: `xvfb-run -a npm run test:helper`(Linux) — 나비웹 화면 연결, 작업 창, 읽기·클릭·입력, 액자, 팝업, 실제 마우스 입력, PDF 를 확인합니다.

## 사이트 로그인 금고 (0.3.0)
사이트마다 다른 아이디·비밀번호·인증 방식을 한곳에 정리하고, 사용자가 승인하면 앱이 대신 로그인합니다. 트레이 메뉴 “사이트 로그인 정보…”에서 보고 고칩니다.
- 비밀번호는 OS 보안 저장소(Windows DPAPI, Electron safeStorage)로 암호화해 `site-vault.json` 에 둡니다. 암호화를 쓸 수 없으면 비밀번호는 저장하지 않습니다(평문 저장 없음).
- 도우미가 연 작업 창에 로그인 화면이 보이면 앱의 기본 대화창(페이지가 흉내 낼 수 없음)으로 “로그인할까요?”를 묻고, 승인하면 아이디·비밀번호를 칸에 채우고 로그인 단추를 누릅니다. 값은 AI·나비웹 화면에 전달되지 않습니다.
- 사용자가 직접 로그인하면 “저장할까요?”, 비밀번호가 바뀌었으면 “갱신할까요?”를 묻습니다(사이트별로 묻지 않기 선택 가능).
- 공동인증서·문자·간편인증은 처음 한 번 사용자가 직접 로그인합니다. 로그인된 것이 확인되면 방식을 묻고 기록하며, 기록된 사이트의 로그인 상태(세션 쿠키)는 앱을 닫아도 최대 12시간 유지합니다(사이트가 서버에서 만료시키면 다시 직접 로그인). 앱이 인증서·문자 코드를 대신 입력하지는 않습니다.
- 보안 키패드를 쓰는 사이트(화면 표지로 판별하거나 자동 입력이 거부된 경우)는 목록에 "보안 키패드 — 직접 입력"으로 기록하고, 로그인 승인을 묻는 대신 직접 로그인하라고 안내합니다.
- 나비웹 화면(PDV)에는 `window.naviwebDesktop.vaultList()` 로 목록(아이디 일부 가림, 비밀번호 없음)만 줍니다.
- 시험: `npm run test:unit`, `xvfb-run -a npm run test:vault`.

다음 단계(설계: 사용법 고급 24장): 폰 PDV 와 잠금 백업, 공동인증서 보관.

## 빌드·배포
`.github/workflows/desktop-build.yml` 이 Windows 설치 파일을 만들어 Cloudflare R2 와 GitHub 릴리스 `desktop-latest` 에 올립니다(수동 실행 또는 이 폴더 변경이 main 에 병합될 때).
설치 파일 주소: https://download.naviweb.kr/desktop/NaviwebDesktop-Setup.exe
예비 주소(GitHub 릴리스): https://github.com/Openhash-Gopang/hondi/releases/download/desktop-latest/NaviwebDesktop-Setup.exe

R2 배포(0.5.4):
- 앱의 자동 업데이트(electron-updater)와 "지금 바로 업데이트"는 R2 주소(`src/config.js` 의 `UPDATE_BASE_R2`)를 먼저 쓰고, 접속·응답에 실패하면 GitHub 릴리스(`UPDATE_BASE_GITHUB`)로 되돌아갑니다.
- 워크플로 R2 단계에 필요한 저장소 시크릿: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`(없으면 `CLOUDFLARE_ACCOUNT_ID`). 버킷 이름은 `R2_BUCKET`(시크릿 또는 변수, 기본 `naviweb-desktop`). 시크릿이 없으면 R2 단계를 건너뛰고 GitHub 릴리스에만 올립니다.
- 버킷에 공개 도메인 `download.naviweb.kr` 을 연결해야 R2 주소가 열립니다(Cloudflare 대시보드 → R2 → 버킷 → Settings → Custom Domains). 연결 전에는 앱이 GitHub 릴리스로 되돌아가므로 업데이트는 계속 됩니다.
코드 서명 인증서가 없는 동안에는 Windows SmartScreen 이 경고를 보일 수 있습니다(추가 정보 → 실행).

로컬 실행: `cd ops/naviweb-desktop && npm i && npm start`

## Electron 버전 주의 (2026-12-06)
나비웹의 키 서명은 WebCrypto `Ed25519`를 쓴다. 이 알고리즘은 Chromium 137부터 기본 지원이므로 Electron 33(Chromium 130)에서는 로그인 시 `generateKey ... Unrecognized name` 오류가 났다. Electron은 40 이상을 유지한다.

## PDV 중심 기기와 백업 (0.4.0) · 변경 기록 방식 (0.5.0)

- 내 데이터(PDV)를 기록·갱신하는 **중심(원본) 기기**의 기본값은 **폰**이다. `사이트 로그인 정보` 창의 "PDV 중심 기기와 백업"에서 태블릿·이 PC·클라우드로 바꿀 수 있고, 나머지 기기는 백업이다. 중심 기기는 스냅샷·오래된 기록 정리를 맡는다.
- **클라우드를 먼저 거친다.** 어느 기기든 로그인 정보를 바꾸면 변경 1건을 암호화해 클라우드(`/pdv/backup/append`)에 추가하고, 서버가 순서 번호(seq)를 매긴다. 다른 기기는 자기가 반영한 마지막 번호 이후(`/pdv/backup/since`)를 받아 복호화해 번호 순서대로 반영한다. 폰·PC 가 꺼져 있어도 클라우드는 항상 켜져 있으므로, 켜질 때 밀린 변경을 따라잡는다. 오프라인에서 한 변경은 대기했다가 연결되면 올라간다.
- 비밀번호 포함 암호화: 서버는 암호문과 크기·시각만 본다. 형식은 폰·PC 공용 백업(`pdv/backup.js`: PBKDF2 600k + AES-256-GCM)을 그대로 쓴다(`pdv/backup.js` 는 hondi `src/gopang/pdv/backup.js` 의 복사본 — 원본이 바뀌면 맞춘다). 열쇠(DEK)는 복구 암호(12자 이상)로 감싼 헤더(`pdv/header.json`)에 있고 이 PC 에는 DPAPI 로 감싼 사본만 둔다. 복구 암호는 서버로 보내거나 저장하지 않는다(잊으면 복원 불가).
- 충돌: 같은 항목을 두 기기가 같은 기준(rev)에서 따로 고치면 서버 순서상 나중 것이 이기고, 덮인 값은 항목의 history(최대 3개)에 남고 "동시에 수정됨"으로 표시된다. 같은 사이트·아이디를 기기마다 따로 만들면 합치지 않고 둘 다 두되 "중복"으로 표시한다(자동 합치기는 기기마다 결과가 갈라져서 뺐다).
- 올리기·받기 순서: 먼저 올리고(flush) 그다음 받는다. 내가 올린 항목은 그 번호보다 앞선 남의 변경으로 덮지 않는다(own 번호 규칙). 응답이 끊겨 다시 올리는 변경은 받기를 먼저 해 이미 올라갔는지 확인한다. 스냅샷은 그 번호까지의 전체 상태(없는 항목은 지움, 내가 올렸거나 못 올린 것은 보호)와 "이미 반영한 변경 번호표"를 함께 담는다.
- 변경이 200건 쌓이면 중심 기기가 스냅샷(`pdv/lsnap-<번호>.bin`)을 만들고 그 앞 기록을 지운다. 새 기기·오래 꺼진 기기는 스냅샷으로 따라잡는다. 서버는 가장 높은 번호의 기록을 지우지 못하게 한다.
- 번호가 건너뛰어 있으면(서버가 기록을 숨겼을 가능성) 관리 창에 경고를 띄운다. 마지막 사용·로그인 시각은 기기마다 따로 둔다(복제하지 않음).
- 인증은 나비웹 화면이 `naviwebDesktop.setSession(토큰)` 으로 알려 준 로그인 토큰을 메모리에만 두고 쓴다(디스크 저장 없음). 로그인하지 않았으면 맞추지 않고 이 PC 에만 두며, 변경은 대기한다.
- 규약 전문(폰 앱 구현용): hondi 저장소 `docs/pdv-change-log-protocol.html`.
- 한계: 폰 앱이 같은 규약을 구현해야 폰↔PC 가 오간다. 폰에서 사이트에 직접 로그인하지는 못한다(대행 로그인은 PC 앱의 작업 창에서만). 되돌리기(history 복원) 화면은 아직 없다.
