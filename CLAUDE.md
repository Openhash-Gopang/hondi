# hondi 저장소 작업 안내

## 운영 서버의 Claude API 키

운영 워커 `hondi-proxy`에는 `ANTHROPIC_API_KEY`가 **등록되어 있다**(주피터 확인, 2026-11-29).
작업 보고에 "키가 등록돼 있는지 확인하지 못했다"고 적지 않는다.

확인이 필요할 때(키 교체 뒤, 또는 Claude 호출 실패를 조사할 때):

1. 명령: `npx wrangler secret list --name hondi-proxy`
   - Cloudflare에 로그인한 환경(`npx wrangler login` 또는 `CLOUDFLARE_API_TOKEN`)에서 실행한다.
   - 시크릿의 이름만 보여 주고 값은 보여 주지 않는다. 목록에 `ANTHROPIC_API_KEY`가 있으면 등록된 것이다.
2. 화면: Cloudflare 대시보드 → Workers & Pages → `hondi-proxy` → Settings → Variables and Secrets

주의:

- 이 키는 Cloudflare에 직접 설정한다. `.github/workflows/deploy-worker.yml`의 `secrets:` 목록이나 `wrangler.toml`에 없다는 것은 미등록이라는 뜻이 아니다.
- 코드를 읽는 것만으로는 등록 여부를 알 수 없고, Cloudflare 로그인 수단이 없는 작업 환경에서는 위 명령을 실행할 수 없다. 그때는 위 등록 사실을 따른다.
- 등록 확인은 키가 유효하다는 확인(한도, 만료, 호출 성공)까지는 아니다. 호출 실패 기록이 있으면 그 사실은 그대로 보고한다.
- 키 값은 저장소, 로그, 대화에 적지 않는다.
