import { CORE_VERSION, type Op } from "@aiku/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import packageJson from "../package.json" with { type: "json" };
import { registerCatalog, type RunOp } from "./tools";

export const SERVER_VERSION: string = packageJson.version;

export type ServerOptions = {
  /** The catalog operations to offer. Offered only when `run` is given too. */
  ops?: readonly Op[];
  /** How an operation reaches the database, for one actor. */
  run?: RunOp;
};

const INSTRUCTIONS = [
  "AIKU(고려대학교 인공지능 학회)의 운영 데이터를 다루는 도구입니다.",
  "모든 도구는 연결한 임원의 권한으로 실행되고, 데이터베이스가 권한을 다시 확인합니다.",
  "회원이나 세션을 가리키는 말이 여러 대상과 맞으면 도구가 거절하니, 사용자에게 다시 물어보세요.",
].join("\n");

/** One MCP server: the `ping` tool, plus the catalog when a runner is given. */
export function createServer({ ops = [], run }: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: "aiku", title: "AIKU", version: SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "ping",
    {
      title: "ping",
      description: "AIKU MCP 서버가 응답하는지 확인합니다.",
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async () => ({
      content: [{ type: "text", text: `pong (aiku-mcp ${SERVER_VERSION}, core ${CORE_VERSION})` }],
    }),
  );

  if (run) registerCatalog(server, ops, run);
  return server;
}
