import { toOpError, type Op } from "@aiku/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/** Runs one catalog operation for the signed-in actor and returns what the database answered. */
export type RunOp = (op: Op, args: Record<string, unknown>) => Promise<unknown>;

/** The tool's description: the operation's summary, then the requests it answers. */
export function toolDescription(op: Op): string {
  const lines = [op.summary];
  if (op.risk === "high") {
    lines.push("", "확정은 aiku.kr에서 임원이 직접 합니다. 이 도구는 제안만 만듭니다.");
  }
  if (op.examples?.length) {
    lines.push("", "이런 요청에 씁니다:", ...op.examples.map((example) => `- ${example}`));
  }
  return lines.join("\n");
}

function textResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

/**
 * Registers every catalog operation as one MCP tool. The tool takes the operation's own
 * arguments schema, so the client sees the same fields the CLI and the database check.
 */
export function registerCatalog(server: McpServer, ops: readonly Op[], run: RunOp): void {
  for (const op of ops) {
    server.registerTool(
      op.toolName,
      {
        title: op.name,
        description: toolDescription(op),
        inputSchema: op.input,
        annotations: {
          readOnlyHint: op.risk === "read",
          destructiveHint: op.risk === "high",
          idempotentHint: op.risk === "read",
          openWorldHint: false,
        },
      },
      async (args) => {
        try {
          const result = await run(op, args as Record<string, unknown>);
          return textResult(JSON.stringify(result, null, 2));
        } catch (error) {
          // "OPS_AMBIGUOUS: …" tells the agent whether to ask the person, fix the
          // arguments or stop.
          const refusal = toOpError(error);
          return textResult(`${refusal.code}: ${refusal.message}`, true);
        }
      },
    );
  }
}
