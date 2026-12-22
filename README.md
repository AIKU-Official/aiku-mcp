<div align="center">

<img src="docs/banner.svg" alt="aiku-mcp" width="100%" />

# aiku-mcp

고려대학교 딥러닝 학회 **AIKU**의 운영을 Claude 같은 AI 에이전트와 대화로 하는 MCP 서버입니다.<br />
"세미나 3회 출석 정리해줘"라고 말하면, 에이전트가 AIKU의 연산을 도구로 불러 처리합니다.

**[aiku.kr](https://aiku.kr)** · [aiku-page](https://github.com/AIKU-Official/aiku-page) · [aiku-cli](https://github.com/AIKU-Official/aiku-cli)

[![CI](https://img.shields.io/github/actions/workflow/status/AIKU-Official/aiku-mcp/ci.yml?branch=main&label=CI)](https://github.com/AIKU-Official/aiku-mcp/actions/workflows/ci.yml)
![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP_·_stdio-21d081)
![OAuth](https://img.shields.io/badge/OAuth-aiku.kr-40dac5)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-deployed-000000?logo=vercel&logoColor=white)

</div>

```sh
claude mcp add --transport http aiku https://mcp.aiku.kr/mcp   # Claude Code에 연결
```

## › 이렇게 씁니다

<img src="docs/conversation.svg" alt="활동 점수 감점을 부탁하면 에이전트가 계획을 먼저 보여 주고, 동의하면 저장하는 대화 예시" width="100%" />

<sub>대화를 옮겨 그린 예시입니다. 이름은 실제 회원이 아닙니다.</sub>

|                    |                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------ |
| **말로 하는 운영** | 명단, 일정, 출석, 활동 점수, 발표, 프로젝트, 소식, 모집을 찾고 고칩니다.                   |
| **계획 먼저**      | 바꾸는 도구는 `dry_run`으로 무엇이 바뀌는지 보여 주고, 동의를 받은 뒤 저장합니다.          |
| **되돌리기**       | 저장한 것은 한 묶음이라 `history_undo`로 통째로 되돌립니다. 변경 기록 비우기만 예외입니다. |
| **내 권한만큼**    | 로그인한 회원이 할 수 있는 도구만 보입니다. 권한 확인과 기록은 데이터베이스가 합니다.      |

## › Claude에 연결하기

### 원격 서버 (권장)

로그인은 aiku.kr에서 합니다. 사이트 계정이 회원 명단에 연결되어 있어야 하고, 동의 화면에서 **허용**을 누르면
됩니다.

- **Claude (웹·데스크톱)**: 설정 → 커넥터 → 사용자 지정 커넥터 추가 → URL에 `https://mcp.aiku.kr/mcp`. 연결을
  누르면 aiku.kr 로그인 창이 열립니다.
- **Claude Code**:

  ```sh
  claude mcp add --transport http aiku https://mcp.aiku.kr/mcp
  ```

  그다음 Claude Code에서 `/mcp`로 aiku를 골라 로그인합니다.

토큰이 만료되거나 취소되면 서버가 401로 답하고, 클라이언트가 다시 로그인을 엽니다.

### 이 컴퓨터에서 (stdio)

먼저 터미널에서 `aiku login`으로 로그인합니다. 로그인 정보는 OS 설정 폴더의 `aiku/credentials.json`
(권한 0600)에 저장되고, CLI와 이 서버가 함께 씁니다.

- macOS: `~/Library/Application Support/aiku/credentials.json`
- Linux: `$XDG_CONFIG_HOME/aiku/credentials.json` (없으면 `~/.config/aiku/credentials.json`)
- Windows: `%APPDATA%\aiku\credentials.json`

aiku-page 루트에서 빌드한 뒤 등록합니다.

```sh
pnpm --filter @aiku/mcp build
claude mcp add aiku -- node "$PWD/tools/aiku-mcp/dist/stdio.mjs"
```

`.mcp.json`으로 등록하는 예(aiku-page 루트에서):

```json
{
  "mcpServers": {
    "aiku": { "command": "node", "args": ["tools/aiku-mcp/dist/stdio.mjs"] }
  }
}
```

서버는 요청마다 로그인 파일을 읽고, 액세스 토큰이 1분 안에 만료되면 리프레시 토큰으로 새로 받아 파일을 통째로
바꿔 씁니다(임시 파일에 쓰고 이름 바꾸기). CLI가 같은 순간에 먼저 갱신했으면 그 토큰을 씁니다. 로그인 정보가
없거나 갱신이 거절되면 `ping`만 내놓고, stderr에 `aiku login`을 실행하라고 적습니다. 로그인한 뒤에는 MCP
클라이언트를 다시 시작하세요.

## › 어떻게 돌아가나요

```mermaid
flowchart LR
  agent["Claude, Codex"] -->|MCP| server["aiku-mcp<br/>mcp.aiku.kr"]
  cli["aiku 명령"] --> gateway
  server -->|회원의 토큰| gateway["aiku.kr<br/>/api/ops"]
  gateway --> db[("Supabase<br/>ops 함수")]
```

이 서버는 데이터베이스에 붙지 않습니다. aiku.kr의 게이트웨이(`GET /api/ops`, `POST /api/ops/{이름}`)에 로그인한 회원의 토큰을 실어 보내고, 게이트웨이가 각 연산을 데이터베이스의 `ops` 함수로 실행합니다. 그래서 터미널의 [`aiku` 명령](https://github.com/AIKU-Official/aiku-cli)과 MCP 도구는 같은 연산을 같은 권한으로 실행합니다.

| 방식            | 쓰는 곳                               | 로그인                                    |
| --------------- | ------------------------------------- | ----------------------------------------- |
| Streamable HTTP | https://mcp.aiku.kr/mcp (Vercel)      | MCP 클라이언트가 aiku.kr에서 OAuth 로그인 |
| stdio           | 이 컴퓨터의 MCP 클라이언트(Claude 등) | 터미널에서 `aiku login`                   |

어느 쪽이든 도구 목록은 게이트웨이가 알려 주는 연산 가운데 **지금 이 회원이 할 수 있는 것**(`allowed`)과
`ping`입니다. 거절은 도구 오류로 돌아오며 `OPS_FORBIDDEN:`, `OPS_AMBIGUOUS:`, `OPS_INVALID_ARGS:`처럼 코드로
시작하고, 뒤에 게이트웨이가 한국어로 이유를 적습니다. 위험도가 `high`인 연산(`history.clear`)은
실행하면 되돌릴 수 없으며, 도구 설명이 사용자의 분명한 동의를 먼저 받으라고 알립니다.

### 파일 올리기

발표 PDF(`talks.files_add`)나 프로젝트 발표 자료·사진(`projects.files_set`)처럼 파일을 붙이는 연산은 연산 목록에
`uploads`(파일을 받는 인자, 목록인지, PDF인지 이미지인지)가 적혀 있고, 그 도구의 설명에 아래 순서가 붙습니다. 이
서버는 사용자 컴퓨터의 파일을 읽지 못하므로, 파일 크기를 재고 올리는 일은 에이전트가 셸 같은 다른 도구로 합니다.

1. `dry_run: true`로 부르면서 파일마다 `{name, bytes}`(확장자까지 쓴 이름, 정확한 크기)를 넣습니다. 답의
   `uploads`에 파일마다 서명된 `url`, `content_type`, `path`가 옵니다.
2. 사용자가 계획에 동의하면 10분 안에 각 파일을 그 `url`로 올립니다:
   `curl -X PUT -H "content-type: <content_type>" --data-binary @<파일> "<url>"`. 파일은 aiku.kr을 거치지 않고
   저장소로 바로 갑니다.
3. 같은 인자에 파일마다 `path`를 채워 `dry_run: false`로 다시 부릅니다. 게이트웨이가 파일이 다 올라왔는지
   확인한 뒤 저장합니다.

PDF 인자는 PDF만, 이미지 인자는 gif, jpeg, jpg, png, webp만 받습니다.

### HTTP 쪽이 하는 일

- `/.well-known/oauth-protected-resource`와 `/.well-known/oauth-protected-resource/mcp`에서 보호 리소스
  메타데이터(RFC 9728)를 줍니다: `resource: "https://mcp.aiku.kr/mcp"`, `authorization_servers: ["https://aiku.kr"]`.
- `/mcp`에 토큰 없이, 또는 게이트웨이가 거절하는 토큰으로 오면 401과
  `WWW-Authenticate: Bearer realm="aiku", resource_metadata="https://mcp.aiku.kr/.well-known/oauth-protected-resource"`로
  답합니다.
- 상태를 두지 않습니다(stateless). 요청마다 서버를 새로 만들고 JSON으로 답하므로 서버리스 함수에서 돌아갑니다.
  GET에는 405로 답합니다.
- 연산 목록은 토큰별로 ETag와 함께 잠시 기억하지만, 쓸 때마다 게이트웨이에 `If-None-Match`로 다시 묻습니다.
  게이트웨이가 토큰을 먼저 확인하므로 취소된 토큰은 기억된 목록도 받지 못합니다.

## › 환경변수

| 이름           | 쓰는 곳    | 기본값                    | 뜻                                                                      |
| -------------- | ---------- | ------------------------- | ----------------------------------------------------------------------- |
| `AIKU_URL`     | HTTP·stdio | `https://aiku.kr`         | 게이트웨이와 로그인 서버 주소. 예: 로컬 사이트 `http://localhost:3000`  |
| `AIKU_MCP_URL` | HTTP       | `https://mcp.aiku.kr/mcp` | 이 서버의 공개 주소. 보호 리소스 메타데이터와 `WWW-Authenticate`에 쓰임 |
| `PORT`         | dev:http   | `3333`                    | 로컬 HTTP 서버 포트                                                     |

stdio에서 `AIKU_URL`이 로그인할 때의 주소(`credentials.json`의 `base_url`)와 다르면, 토큰을 다른 서버로 보내지
않도록 `ping`만 내놓습니다. 그 주소로 `AIKU_URL=… aiku login`을 다시 하세요. 이 서버에는 비밀값이 없습니다.

## › 개발

이 저장소는 [aiku-page](https://github.com/AIKU-Official/aiku-page)의 `tools/aiku-mcp`에 서브모듈로 들어가 하나의 pnpm 워크스페이스에서 함께 설치·검사됩니다. 개발은 aiku-page에서 하세요. 아래 명령도 aiku-page 루트에서 실행합니다.

```sh
pnpm install
pnpm --filter @aiku/mcp test        # 테스트 (가짜 게이트웨이를 띄워 확인)
pnpm --filter @aiku/mcp build       # dist/stdio.mjs 와 .vercel/output
AIKU_URL=http://localhost:3000 pnpm --filter @aiku/mcp dev:http   # http://localhost:3333/mcp
```

`dev:http`는 `AIKU_MCP_URL`을 `http://localhost:<PORT>/mcp`로 잡습니다.

`docs/`의 그림은 aiku-cli의 `cargo run --example screens`로 만듭니다.

## › mcp.aiku.kr 배포

aiku-mcp는 aiku-page와 별개의 Vercel 프로젝트로 배포합니다. 워크스페이스와 lockfile이 aiku-page에 있으므로
Vercel 프로젝트는 **aiku-page 저장소**에 연결하고 루트만 `tools/aiku-mcp`로 둡니다.

1. Vercel에서 **Add New → Project**, Git 저장소로 `AIKU-Official/aiku-page`를 고릅니다.
2. **Root Directory**를 `tools/aiku-mcp`로 정하고, "Include files outside the root directory in the Build Step"을
   켜 둡니다(기본값). 서브모듈은 공개 저장소를 HTTPS로 가리키므로 Vercel이 함께 받아 옵니다.
3. **Framework Preset**은 Other. 설치와 빌드 명령은 [vercel.json](vercel.json)에 있습니다.
   `pnpm build`가 Build Output API 형식(`.vercel/output`)으로 `/mcp` 함수, 메타데이터 함수(두 well-known 경로를
   `config.json`의 routes로 연결), `/` 안내 페이지를 만듭니다.
4. **Environment Variables**: 운영에서는 필요 없습니다. 미리보기 배포를 다른 사이트에 붙일 때만 `AIKU_URL`과
   `AIKU_MCP_URL`을 정합니다.
5. 도메인은 **Settings → Domains**의 `mcp.aiku.kr`. Cloudflare DNS에는 Vercel이 알려 주는 CNAME 레코드
   (`mcp` → `cname.vercel-dns.com` 형태)를 **DNS only**(회색 구름)로 둡니다.

배포 확인:

```sh
curl -s https://mcp.aiku.kr/.well-known/oauth-protected-resource
curl -si -X POST https://mcp.aiku.kr/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | grep -i '^www-authenticate'
```

메타데이터가 오고, 두 번째 요청이 401과 `WWW-Authenticate`를 받으면 됩니다. 로그인한 뒤의 동작은 Claude에서
`ping`과 도구 목록으로 확인합니다.
