<div align="center">

<img src="docs/banner.svg" alt="aiku-mcp" width="100%" />

# aiku-mcp

고려대학교 딥러닝 학회 **AIKU**의 운영 연산을 제공하는 Model Context Protocol(MCP) 서버입니다.<br />
Claude, Codex 등 MCP 클라이언트에서 명단, 일정, 출석, 활동 점수, 발표, 프로젝트를 관리합니다.

**[aiku.kr](https://aiku.kr)** · [aiku-page](https://github.com/AIKU-Official/aiku-page) · [aiku-cli](https://github.com/AIKU-Official/aiku-cli)

[![CI](https://img.shields.io/github/actions/workflow/status/AIKU-Official/aiku-mcp/ci.yml?branch=main&label=CI)](https://github.com/AIKU-Official/aiku-mcp/actions/workflows/ci.yml)
![MCP](https://img.shields.io/badge/MCP-Streamable_HTTP_·_stdio-21d081)
![OAuth](https://img.shields.io/badge/OAuth-aiku.kr-40dac5)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-deployed-000000?logo=vercel&logoColor=white)

</div>

```sh
claude mcp add --transport http aiku https://mcp.aiku.kr/mcp
```

## › 주요 기능

| 기능                   | 설명                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **운영 연산**          | [aiku-cli](https://github.com/AIKU-Official/aiku-cli)와 동일한 연산 카탈로그를 MCP 도구로 제공합니다.                                                                  |
| **사전 검증(dry run)** | 쓰기 도구는 `dry_run`으로 변경 내용을 먼저 반환하며, 사용자 동의 후 실행하도록 도구 설명에 명시합니다.                                                                 |
| **배치 단위 롤백**     | 각 쓰기는 하나의 배치로 기록되며 `history_undo`로 롤백합니다. `history_clear`, `calendar_renew`, `signups_reject`, `roots_transfer`는 예외로 롤백을 지원하지 않습니다. |
| **권한 기반 노출**     | 인증된 회원의 권한으로 실행할 수 있는 도구만 노출합니다. 외부 권한의 회원은 연결할 수 없습니다. 권한 검증과 기록은 데이터베이스에서 수행합니다.                        |

<img src="docs/conversation.svg" alt="활동 점수 감점 요청에 대해 사전 검증, 사용자 동의, 저장 순으로 처리하는 예시" width="100%" />

<sub>도구 호출 흐름을 나타낸 예시이며, 이름은 예시 데이터입니다.</sub>

## › 연결

### 원격 서버 (권장)

aiku.kr의 OAuth 인증을 사용합니다. 사이트 계정이 회원 명단에 연결되어 있어야 하며, 동의 화면에서 **허용**을 선택하면 연결이 완료됩니다.

| 클라이언트                | 설정                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| **Claude (웹, 데스크톱)** | 설정 → 커넥터 → 사용자 지정 커넥터 추가에서 URL에 `https://mcp.aiku.kr/mcp`를 입력합니다.         |
| **Claude Code**           | `claude mcp add --transport http aiku https://mcp.aiku.kr/mcp`를 실행한 후 `/mcp`에서 인증합니다. |

토큰이 만료되거나 폐기되면 서버는 401을 반환하며, 클라이언트가 재인증을 시작합니다.

### 로컬 서버 (stdio)

`aiku login`으로 생성한 자격 증명을 사용합니다. aiku-page 루트에서 빌드한 후 등록합니다.

```sh
aiku login
pnpm --filter @aiku/mcp build
claude mcp add aiku -- node "$PWD/tools/aiku-mcp/dist/stdio.mjs"
```

`.mcp.json`으로 등록하는 경우의 설정은 다음과 같습니다.

```json
{
  "mcpServers": {
    "aiku": { "command": "node", "args": ["tools/aiku-mcp/dist/stdio.mjs"] }
  }
}
```

자격 증명은 다음 경로에 `0600` 권한으로 저장되며 CLI와 공유됩니다.

| 플랫폼  | 경로                                                                                   |
| ------- | -------------------------------------------------------------------------------------- |
| macOS   | `~/Library/Application Support/aiku/credentials.json`                                  |
| Linux   | `$XDG_CONFIG_HOME/aiku/credentials.json` (미설정 시 `~/.config/aiku/credentials.json`) |
| Windows | `%APPDATA%\aiku\credentials.json`                                                      |

- 자격 증명은 요청마다 읽으며, 액세스 토큰의 잔여 유효 시간이 1분 미만이면 갱신합니다. 파일은 임시 파일 작성 후 이름을 변경하는 방식으로 원자적으로 교체합니다. CLI가 먼저 갱신한 경우에는 해당 토큰을 사용합니다.
- 자격 증명이 없거나 갱신이 거부되면 `ping` 도구만 노출하고 stderr에 `aiku login` 안내를 출력합니다. 인증 후에는 MCP 클라이언트를 재시작해야 합니다.

## › 아키텍처

```mermaid
flowchart TB
  agent["MCP 클라이언트"] --> server["aiku-mcp<br/>mcp.aiku.kr"]
  cli["aiku CLI"] --> gateway["aiku.kr<br/>/api/ops"]
  server --> gateway
  gateway --> db[("Supabase<br/>ops 함수")]
```

이 서버는 데이터베이스에 직접 연결하지 않습니다. 인증된 회원의 토큰으로 aiku.kr 게이트웨이(`GET /api/ops`, `POST /api/ops/{이름}`)를 호출하고, 게이트웨이가 데이터베이스의 `ops` 함수를 실행합니다. 따라서 CLI와 MCP 도구는 동일한 연산을 동일한 권한으로 수행합니다.

| 전송 방식       | 대상                               | 인증                   |
| --------------- | ---------------------------------- | ---------------------- |
| Streamable HTTP | `https://mcp.aiku.kr/mcp` (Vercel) | aiku.kr OAuth          |
| stdio           | 로컬 MCP 클라이언트                | `aiku login` 자격 증명 |

### 도구

- 도구 목록은 게이트웨이가 반환하는 연산 중 해당 회원에게 허용된 연산(`allowed`)과 `ping`으로 구성됩니다.
- 오류는 도구 오류로 반환되며 `OPS_FORBIDDEN:`, `OPS_AMBIGUOUS:`, `OPS_INVALID_ARGS:` 등의 코드와 한국어 설명을 포함합니다.
- 쓰기 연산의 응답을 받지 못한 경우(시간 초과, 연결 끊김, 502·504)에는 변경이 이미 저장되었을 수 있음을 알립니다. 재실행하기 전에 저장 여부를 확인해야 합니다.
- 결과는 JSON 한 줄로 반환합니다. 40,000자(`dry_run`은 12,000자)를 초과하면 각 목록을 앞부분만 남기고, `truncated`에 목록별 항목 수(`shown`, `total`)와 범위를 좁히는 방법을 포함합니다. `warnings`, `uploads`, `tables`와 문자열은 줄이지 않습니다.
- 위험도가 `high`인 연산(`history.clear`, `calendar.renew`, `signups.reject`, `roots.transfer`)은 롤백할 수 없으며, 도구 설명에 사용자의 명시적 동의가 필요함을 표시합니다.

### 파일 업로드

`talks.files_add`, `projects.files_set` 등 파일을 받는 연산은 카탈로그에 `uploads`를 선언합니다. 서버는 로컬 파일에 접근할 수 없으므로 파일 크기 확인과 전송은 에이전트가 셸 등의 도구로 수행합니다.

1. `dry_run: true`와 함께 파일별 `{name, bytes}`를 전달합니다. 응답의 `uploads`에 파일별 서명된 `url`, `content_type`, `path`가 포함됩니다.
2. 사용자 동의 후 10분 이내에 각 파일을 해당 `url`로 전송합니다. 파일은 aiku.kr을 경유하지 않고 저장소에 직접 업로드됩니다.

   ```sh
   curl -X PUT -H "content-type: <content_type>" --data-binary @<파일> "<url>"
   ```

3. 동일한 인자에 파일별 `path`를 추가하여 `dry_run: false`로 재호출합니다. 게이트웨이가 업로드 완료를 확인한 후 저장합니다.

발표자료는 PDF, 이미지는 GIF, JPEG, PNG, WebP를 지원합니다.

### HTTP 엔드포인트

- **메타데이터:** `/.well-known/oauth-protected-resource`와 `/.well-known/oauth-protected-resource/mcp`에서 보호 리소스 메타데이터(RFC 9728)를 제공합니다. `resource`는 `https://mcp.aiku.kr/mcp`, `authorization_servers`는 `["https://aiku.kr"]`입니다.
- **인증 실패:** 토큰이 없거나 유효하지 않은 요청에는 401과 `WWW-Authenticate: Bearer realm="aiku", resource_metadata="https://mcp.aiku.kr/.well-known/oauth-protected-resource"`를 반환합니다.
- **무상태(stateless):** 요청마다 서버 인스턴스를 생성하고 JSON으로 응답합니다. GET 요청에는 405를 반환합니다.
- **캐시:** 연산 목록은 토큰별로 ETag와 함께 캐시하며, 사용할 때마다 `If-None-Match`로 재검증합니다. 게이트웨이가 토큰을 먼저 검증하므로 폐기된 토큰으로는 캐시된 목록에 접근할 수 없습니다.

## › 환경 변수

| 이름              | 적용 대상   | 기본값                    | 설명                                                                        |
| ----------------- | ----------- | ------------------------- | --------------------------------------------------------------------------- |
| `AIKU_URL`        | HTTP, stdio | `https://aiku.kr`         | 게이트웨이 및 인증 서버 주소                                                |
| `AIKU_MCP_URL`    | HTTP        | `https://mcp.aiku.kr/mcp` | 서버의 공개 주소. 보호 리소스 메타데이터와 `WWW-Authenticate`에 사용합니다. |
| `AIKU_CONFIG_DIR` | stdio       | 위의 플랫폼별 경로        | `credentials.json`이 있는 디렉터리. CLI와 같은 값을 지정합니다.             |
| `PORT`            | `dev:http`  | `3333`                    | 로컬 HTTP 서버 포트                                                         |

stdio 모드에서 `AIKU_URL`이 자격 증명의 `base_url`과 일치하지 않으면, 토큰이 다른 서버로 전송되지 않도록 `ping`만 노출합니다. 이 경우 해당 주소로 `AIKU_URL=… aiku login`을 다시 실행합니다. 이 서버는 별도의 비밀 값을 사용하지 않습니다.

## › 개발

이 저장소는 [aiku-page](https://github.com/AIKU-Official/aiku-page)의 submodule(`tools/aiku-mcp`)이며 단일 pnpm 워크스페이스에서 관리합니다. 다음 명령은 aiku-page 루트에서 실행합니다.

```sh
pnpm install
pnpm --filter @aiku/mcp test        # 테스트 (모의 게이트웨이 사용)
pnpm --filter @aiku/mcp build       # dist/stdio.mjs, .vercel/output 생성
AIKU_URL=http://localhost:3000 pnpm --filter @aiku/mcp dev:http   # http://localhost:3333/mcp
```

`dev:http`는 `AIKU_MCP_URL`을 `http://localhost:<PORT>/mcp`로 설정합니다. `docs/`의 이미지는 aiku-cli의 `cargo run --example screens`로 생성합니다.

## › 배포

aiku-page와 별도의 Vercel 프로젝트로 배포합니다. 워크스페이스와 lockfile이 aiku-page에 있으므로 Vercel 프로젝트는 **aiku-page 저장소**에 연결합니다.

1. **프로젝트 생성:** Vercel의 **Add New → Project**에서 `AIKU-Official/aiku-page`를 선택합니다.
2. **Root Directory:** `tools/aiku-mcp`로 지정하고 "Include files outside the root directory in the Build Step"을 활성화 상태(기본값)로 유지합니다. submodule은 HTTPS 주소의 공개 저장소이므로 Vercel이 함께 가져옵니다.
3. **Framework Preset:** Other를 선택합니다. 설치 및 빌드 명령은 [vercel.json](vercel.json)에 정의되어 있으며, 빌드는 Build Output API 형식(`.vercel/output`)으로 `/mcp` 함수, 메타데이터 함수, `/` 안내 페이지를 생성합니다.
4. **Environment Variables:** 운영 환경에서는 필요하지 않습니다. 미리보기 배포를 다른 사이트에 연결하는 경우에만 `AIKU_URL`과 `AIKU_MCP_URL`을 설정합니다.
5. **도메인:** **Settings → Domains**에 `mcp.aiku.kr`을 등록하고, Cloudflare DNS에 Vercel이 안내하는 CNAME 레코드를 **DNS only**로 추가합니다.

배포 검증:

```sh
curl -s https://mcp.aiku.kr/.well-known/oauth-protected-resource
curl -si -X POST https://mcp.aiku.kr/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | grep -i '^www-authenticate'
```

첫 번째 요청은 메타데이터를, 두 번째 요청은 401과 `WWW-Authenticate` 헤더를 반환해야 합니다. 인증 이후의 동작은 MCP 클라이언트에서 `ping`과 도구 목록으로 확인합니다.
