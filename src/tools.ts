import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { GatewayOperation } from "./gateway";

/** The tool's description: the operation's summary, then the requests it answers. */
export function toolDescription(
  op: Pick<GatewayOperation, "summary" | "risk" | "examples">,
): string {
  const lines = [op.summary];
  if (op.risk === "high") {
    lines.push("", "확정은 aiku.kr에서 임원이 직접 합니다. 이 도구는 제안만 만듭니다.");
  }
  if (op.examples?.length) {
    lines.push("", "이런 요청에 씁니다:", ...op.examples.map((example) => `- ${example}`));
  }
  return lines.join("\n");
}

/**
 * One gateway operation as an MCP tool. The tool takes the operation's own JSON Schema, so the
 * client sees the same fields the CLI and the database check.
 */
export function toolFromOperation(op: GatewayOperation): Tool {
  return {
    name: op.toolName,
    title: op.name,
    description: toolDescription(op),
    inputSchema: { ...op.input, type: "object" } as Tool["inputSchema"],
    annotations: {
      readOnlyHint: op.risk === "read",
      destructiveHint: op.risk === "high",
      idempotentHint: op.risk === "read",
      openWorldHint: false,
    },
  };
}

/** The tools for the operations this member may run now. */
export function toolsFromOperations(ops: readonly GatewayOperation[]): Tool[] {
  return ops.filter((op) => op.allowed).map(toolFromOperation);
}

export function textResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}
