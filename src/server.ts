import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import packageJson from "../package.json" with { type: "json" };
import { answerText } from "./answer";
import { toGatewayError, type CallOptions, type GatewayOperation } from "./gateway";
import { textResult, toolsFromOperations } from "./tools";

export const SERVER_VERSION: string = packageJson.version;

/** Where the operations come from: the gateway, for the signed-in member. */
export type OperationSource = {
  operations(): Promise<readonly GatewayOperation[]>;
  call(name: string, args: Record<string, unknown>, options?: CallOptions): Promise<unknown>;
};

export type ServerOptions = {
  /** Without a source the server offers only `ping`. */
  source?: OperationSource;
};

const INSTRUCTIONS = [
  "AIKU(고려대학교 딥러닝 학회)의 운영 데이터를 조회하고 변경하는 도구입니다.",
  "모든 도구는 aiku.kr에 로그인한 회원의 권한으로 실행되며, 권한은 데이터베이스에서 검증합니다.",
  "시즌, 일정 종류, 출결, 등급, 직책, 권한, 트랙의 값은 소문자 영어 코드로 지정합니다. 예: 26-summer, seminar, excused_absent, vice_president, nlp.",
  "쓰기 도구의 결과에 warnings가 포함되면 학회의 규칙에 맞지 않는 변경입니다. 저장하기 전에 사용자에게 제시하고 동의를 받습니다.",
  "결과에 truncated가 포함되면 목록의 일부만 반환한 것입니다. note의 안내에 따라 범위를 좁혀 다시 조회합니다.",
  "회원 또는 세션이 복수의 대상과 일치하면 도구가 요청을 거부합니다. 이 경우 사용자에게 대상을 확인합니다.",
].join("\n");

const PING: Tool = {
  name: "ping",
  title: "ping",
  description: "AIKU MCP 서버가 응답하는지 확인합니다.",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
};

/** One MCP server: the `ping` tool, plus the operations the source lets this member run. */
export function createServer({ source }: ServerOptions = {}): Server {
  const server = new Server(
    { name: "aiku", title: "AIKU", version: SERVER_VERSION },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    if (!source) return { tools: [PING] };
    let ops: readonly GatewayOperation[];
    try {
      ops = await source.operations();
    } catch (error) {
      const refusal = toGatewayError(error);
      // Signed out: only ping. (Over HTTP the answer becomes a 401 that sends the client to sign in.)
      if (refusal.code === "UNAUTHENTICATED") return { tools: [PING] };
      throw new McpError(ErrorCode.InternalError, `${refusal.code}: ${refusal.detail}`);
    }
    return { tools: [PING, ...toolsFromOperations(ops)] };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    if (name === PING.name) return textResult(`pong (aiku-mcp ${SERVER_VERSION})`);
    if (!source) throw new McpError(ErrorCode.InvalidParams, `존재하지 않는 도구입니다: ${name}`);
    try {
      // An operation the member may not run is still sent, so the gateway says why not.
      const op = (await source.operations()).find((one) => one.toolName === name);
      if (!op) throw new McpError(ErrorCode.InvalidParams, `존재하지 않는 도구입니다: ${name}`);
      const dryRun = args.dry_run === true;
      const writes = op.risk !== "read";
      const result = await source.call(op.name, args, { writes: writes && !dryRun });
      const takes = Object.keys(op.input.properties ?? {}).filter((arg) => arg !== "dry_run");
      return textResult(answerText(result, { writes, dryRun, takes }));
    } catch (error) {
      if (error instanceof McpError) throw error;
      // "OPS_AMBIGUOUS: …" tells the agent whether to ask the person, fix the arguments or stop.
      const refusal = toGatewayError(error);
      return textResult(`${refusal.code}: ${refusal.detail}`, true);
    }
  });

  return server;
}
