import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { GatewayOperation, UploadArg } from "./gateway";

/** Whether the operation takes `dry_run`: the database then says what it would do. */
export function hasDryRun(op: Pick<GatewayOperation, "input">): boolean {
  const properties = op.input?.properties;
  return typeof properties === "object" && properties !== null && "dry_run" in properties;
}

/** The files an upload argument takes, in words. */
const UPLOAD_KINDS: Record<UploadArg["kind"], string> = {
  pdf: "PDF만",
  image: "이미지만(gif, jpeg, jpg, png, webp)",
};

function uploadArgs(uploads: readonly UploadArg[]): string {
  return uploads
    .map(({ arg, many, kind }) => `${arg}(${many ? "목록" : "하나"}, ${UPLOAD_KINDS[kind]})`)
    .join(", ");
}

/**
 * How an agent runs a write: the plan first, then the person's yes, then the write, and
 * the batch to undo it with. A write without `dry_run` is shown as its arguments. A write that
 * uploads files puts the upload between the yes and the write: the dry run hands out a signed
 * URL per file, the agent PUTs the bytes there itself (this server never reads local files),
 * and the write names each file by the `path` the dry run gave. A high-risk write answers no
 * batch: the last step says that nothing takes it back.
 */
function writeSteps(op: Pick<GatewayOperation, "input" | "uploads" | "risk">): string[] {
  const dryRun = hasDryRun(op);
  const uploads = dryRun ? (op.uploads ?? []) : [];
  const preview = !dryRun
    ? [
        "1. 부르기 전에 보낼 인자를 사용자에게 보여 주세요: 누구에게, 무엇을.",
        "2. 사용자가 동의한 뒤에만 부르세요.",
      ]
    : uploads.length === 0
      ? [
          "1. 먼저 dry_run: true로 불러 계획을 받으세요. 이때는 아무것도 저장되지 않습니다.",
          "2. 그 계획을 사용자에게 보여 주세요: 누구에게(members, count), 무엇을, 몇 행이 바뀌는지(rows_changed).",
          "3. 사용자가 동의한 뒤에만 dry_run 없이 다시 부르세요.",
        ]
      : [
          `1. 먼저 dry_run: true로 불러 계획을 받으세요. 파일 인자 ${uploadArgs(uploads)}에는 파일마다 {name, bytes}를 넣습니다. name은 확장자까지 쓴 파일 이름, bytes는 파일의 정확한 크기(바이트)입니다. 이때는 아무것도 저장되지 않고, 답의 uploads에 파일마다 url, content_type, path가 옵니다.`,
          "2. 그 계획을 사용자에게 보여 주세요: 무엇을, 어떤 파일을, 몇 행이 바뀌는지(rows_changed).",
          '3. 사용자가 동의한 뒤에만, 10분 안에 각 파일을 그 url로 PUT하세요. 헤더 content-type은 content_type, content-length는 bytes입니다. 예: curl -X PUT -H "content-type: <content_type>" --data-binary @<파일> "<url>"',
          "4. 같은 인자에 파일마다 dry_run 답의 path를 채우고 dry_run: false로 다시 부르세요.",
        ];
  const steps = [
    "데이터베이스를 바꾸는 도구입니다. 이 순서로 쓰세요:",
    ...preview,
    op.risk === "high"
      ? `${preview.length + 1}. 실행하면 되돌릴 수 없습니다. 결과에 batch가 없고, history_undo로도 되돌리지 못합니다.`
      : `${preview.length + 1}. 실행한 뒤에는 결과의 batch id를 알려 주세요. history_undo에 그 batch를 주면 통째로 되돌립니다.`,
  ];
  if (uploads.length) {
    steps.push(
      "이 MCP 서버는 사용자 컴퓨터의 파일을 읽지 못합니다. 파일 크기를 재고 올리는 일은 셸 같은 다른 도구로 하세요.",
    );
  }
  return steps;
}

/**
 * The tool's description: the operation's summary, how to run it when it writes, then
 * the requests it answers.
 */
export function toolDescription(
  op: Pick<GatewayOperation, "summary" | "risk" | "examples"> &
    Partial<Pick<GatewayOperation, "input" | "uploads">>,
): string {
  const lines = [op.summary];
  if (op.risk !== "read") {
    lines.push("", ...writeSteps({ input: op.input ?? {}, uploads: op.uploads, risk: op.risk }));
  }
  if (op.risk === "high") {
    lines.push(
      "",
      "되돌릴 수 없는 도구입니다. 그 사실을 사용자에게 알리고, 사용자가 이 일을 하라고 분명히 동의했을 때만 실행하세요. 스스로 판단해서 실행하지 마세요.",
    );
  }
  if (op.examples?.length) {
    lines.push("", "이런 요청에 씁니다:", ...op.examples.map((example) => `- ${example}`));
  }
  return lines.join("\n");
}

/**
 * Whether the operation takes something away: a removal, a reset, an undo, or a high-risk
 * change. Clients may ask the person before such a tool runs.
 */
export function isDestructive(op: Pick<GatewayOperation, "name" | "risk">): boolean {
  return op.risk === "high" || /\.(remove|reset)$/.test(op.name) || op.name === "history.undo";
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
