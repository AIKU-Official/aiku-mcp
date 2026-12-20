# aiku-mcp

AIKU 운영 연산을 MCP 도구로 내놓는 서버입니다. 도구는 [aiku-cli](https://github.com/AIKU-Official/aiku-cli)의
`@aiku/core` 카탈로그에서 만들어지므로, 터미널의 `aiku` 명령과 MCP 도구는 같은 연산을 같은 인자로 실행합니다.
연산은 모두 aiku-page 데이터베이스의 `ops` 스키마 함수를 거치고, 권한 확인과 기록은 데이터베이스가 합니다.

이 저장소는 [aiku-page](https://github.com/AIKU-Official/aiku-page)의 `tools/aiku-mcp`에 서브모듈로 들어가
하나의 pnpm 워크스페이스에서 함께 설치·검사됩니다. 개발은 aiku-page에서 하세요.

## 두 가지 실행 방식

| 방식            | 쓰는 곳                               | 도구                                                   |
| --------------- | ------------------------------------- | ------------------------------------------------------ |
| Streamable HTTP | https://mcp.aiku.kr/mcp (Vercel)      | 지금은 `ping`만. 로그인(OAuth)이 붙으면 카탈로그 전체  |
| stdio           | 이 컴퓨터의 MCP 클라이언트(Claude 등) | `ping`, 그리고 연결 정보가 있으면 카탈로그의 읽기 연산 |

HTTP 쪽은 상태를 두지 않습니다(stateless). 요청마다 서버를 새로 만들고 JSON으로 답하므로 서버리스 함수에서 돌아갑니다.
GET 요청에는 405로 답합니다.

## 로컬에서

aiku-page 루트에서:

```sh
pnpm install
pnpm --filter @aiku/mcp test        # 테스트
pnpm --filter @aiku/mcp build       # dist/stdio.mjs 와 .vercel/output
pnpm --filter @aiku/mcp dev:http    # http://localhost:3333/mcp
```

stdio 서버는 두 값이 있으면 카탈로그의 연산을 로컬 Supabase 스택에서 실행합니다. 둘 다 환경변수로 주거나,
aiku-page 루트의 `.env.agent.local`(`pnpm db:agent:local`이 만듦)에 적어 두면 찾아 읽습니다.

- `AIKU_AGENT_DB_URL`: `aiku_agent` 역할로 붙는 로컬 DB 주소. 로컬(127.0.0.1) 주소만 받습니다.
- `AIKU_ACTOR`: 누구의 권한으로 실행할지, 회원 id. 지금은 현재 기수 임원만 허락됩니다.

둘 중 하나라도 없으면 `ping`만 내놓고, 이유를 stderr에 적습니다. 거절은 도구 오류로 돌아오며 `OPS_FORBIDDEN:`,
`OPS_AMBIGUOUS:`처럼 코드로 시작합니다.

MCP 클라이언트에 등록하는 예(Claude Code의 `.mcp.json`, aiku-page 루트에서):

```json
{
  "mcpServers": {
    "aiku": {
      "command": "node",
      "args": ["tools/aiku-mcp/dist/stdio.mjs"],
      "env": { "AIKU_ACTOR": "<내 회원 id>" }
    }
  }
}
```

## mcp.aiku.kr 배포

aiku-mcp는 aiku-page와 별개의 Vercel 프로젝트로 배포합니다. 워크스페이스와 lockfile이 aiku-page에 있으므로
Vercel 프로젝트는 **aiku-page 저장소**에 연결하고 루트만 `tools/aiku-mcp`로 둡니다.

1. Vercel에서 **Add New → Project**, Git 저장소로 `AIKU-Official/aiku-page`를 고릅니다.
2. **Root Directory**를 `tools/aiku-mcp`로 정하고, "Include files outside the root directory in the Build Step"을
   켜 둡니다(기본값). 서브모듈은 공개 저장소를 HTTPS로 가리키므로 Vercel이 함께 받아 옵니다.
3. **Framework Preset**은 Other. 설치와 빌드 명령은 [vercel.json](vercel.json)에 있습니다.
   `pnpm build`가 Build Output API 형식(`.vercel/output`)으로 `/mcp` 함수와 `/` 안내 페이지를 만듭니다.
4. **Environment Variables**: 지금은 없습니다. 로그인과 데이터베이스 연결을 붙일 때 추가합니다.
5. 배포가 끝나면 **Settings → Domains**에 `mcp.aiku.kr`을 추가하고, Cloudflare DNS에 Vercel이 알려 주는
   CNAME 레코드(`mcp` → `cname.vercel-dns.com` 형태)를 **DNS only**(회색 구름)로 넣습니다.

배포 확인:

```sh
curl -s -X POST https://mcp.aiku.kr/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ping","arguments":{}}}'
```

`pong (aiku-mcp …)`이 담긴 답이 오면 됩니다.
