import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { GatewayOperation } from "./gateway";

/** Whether the operation takes `dry_run`: the database then says what it would do. */
export function hasDryRun(op: Pick<GatewayOperation, "input">): boolean {
  const properties = op.input?.properties;
  return typeof properties === "object" && properties !== null && "dry_run" in properties;
}

/**
 * How an agent runs a write: the plan first, then the person's yes, then the write, and
 * the batch to undo it with. A write without `dry_run` is shown as its arguments.
 */
function writeSteps(op: Pick<GatewayOperation, "input">): string[] {
  const preview = hasDryRun(op)
    ? [
        "1. 먼저 dry_run: true로 불러 계획을 받으세요. 이때는 아무것도 저장되지 않습니다.",
        "2. 그 계획을 사용자에게 보여 주세요: 누구에게(members, count), 무엇을, 몇 행이 바뀌는지(rows_changed).",
        "3. 사용자가 동의한 뒤에만 dry_run 없이 다시 부르세요.",
      ]
    : [
        "1. 부르기 전에 보낼 인자를 사용자에게 보여 주세요: 누구에게, 무엇을.",
        "2. 사용자가 동의한 뒤에만 부르세요.",
      ];
  return [
    "데이터베이스를 바꾸는 도구입니다. 이 순서로 쓰세요:",
    ...preview,
    `${preview.length + 1}. 실행한 뒤에는 결과의 batch id를 알려 주세요. history_undo에 그 batch를 주면 통째로 되돌립니다.`,
  ];
}

/**
 * The tool's description: the operation's summary, how to run it when it writes, then
 * the requests it answers.
 */
export function toolDescription(
  op: Pick<GatewayOperation, "summary" | "risk" | "examples"> &
    Partial<Pick<GatewayOperation, "input">>,
): string {
  const lines = [op.summary];
  if (op.risk !== "read") {
    lines.push("", ...writeSteps({ input: op.input ?? {} }));
  }
  if (op.risk === "high") {
    lines.push("", "확정은 aiku.kr에서 임원이 직접 합니다. 이 도구는 제안만 만듭니다.");
  }
  if (op.examples?.length) {
    lines.push("", "이런 요청에 씁니다:", ...op.examples.map((example) => `- ${example}`));
  }
  return lines.join("\n");
}

/**
 * Whether the operation takes something away: a removal, an undo, or a high-risk
 * change. Clients may ask the person before such a tool runs.
 */
export function isDestructive(op: Pick<GatewayOperation, "name" | "risk">): boolean {
  return op.risk === "high" || op.name.endsWith(".remove") || op.name === "history.undo";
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
      destructiveHint: op.risk !== "read" && isDestructive(op),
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
