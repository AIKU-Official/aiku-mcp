import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import packageJson from "../package.json" with { type: "json" };
import { toGatewayError, type GatewayOperation } from "./gateway";
import { textResult, toolsFromOperations } from "./tools";

export const SERVER_VERSION: string = packageJson.version;

/** Where the operations come from: the gateway, for the signed-in member. */
export type OperationSource = {
  operations(): Promise<readonly GatewayOperation[]>;
  call(name: string, args: Record<string, unknown>): Promise<unknown>;
};

export type ServerOptions = {
  /** Without a source the server offers only `ping`. */
  source?: OperationSource;
};

const INSTRUCTIONS = [
  "AIKU(고려대학교 인공지능 학회)의 운영 데이터를 다루는 도구입니다.",
  "모든 도구는 aiku.kr에 로그인한 회원의 권한으로 실행되고, 데이터베이스가 권한을 다시 확인합니다.",
  "회원이나 세션을 가리키는 말이 여러 대상과 맞으면 도구가 거절하니, 사용자에게 다시 물어보세요.",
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
    if (!source) throw new McpError(ErrorCode.InvalidParams, `없는 도구입니다: ${name}`);
    try {
      // An operation the member may not run is still sent, so the gateway says why not.
      const op = (await source.operations()).find((one) => one.toolName === name);
      if (!op) throw new McpError(ErrorCode.InvalidParams, `없는 도구입니다: ${name}`);
      const result = await source.call(op.name, args);
      return textResult(JSON.stringify(result, null, 2));
    } catch (error) {
      if (error instanceof McpError) throw error;
      // "OPS_AMBIGUOUS: …" tells the agent whether to ask the person, fix the arguments or stop.
      const refusal = toGatewayError(error);
      return textResult(`${refusal.code}: ${refusal.detail}`, true);
    }
  });

  return server;
}
