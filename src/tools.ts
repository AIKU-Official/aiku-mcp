import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import type { GatewayOperation, UploadArg } from "./gateway";

/** Whether the operation takes `dry_run`: the database then says what it would do. */
export function hasDryRun(op: Pick<GatewayOperation, "input">): boolean {
  const properties = op.input?.properties;
  return typeof properties === "object" && properties !== null && "dry_run" in properties;
}

/** The files an upload argument takes, in words. */
const UPLOAD_KINDS: Record<UploadArg["kind"], string> = {
  pdf: "PDF",
  image: "이미지(gif, jpeg, jpg, png, webp)",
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
        "1. 호출하기 전에 대상과 변경 내용을 포함한 인자를 사용자에게 제시합니다.",
        "2. 사용자가 동의한 뒤에만 호출합니다.",
      ]
    : uploads.length === 0
      ? [
          "1. dry_run: true로 호출하여 변경 계획을 조회합니다. 이 단계에서는 저장되지 않습니다.",
          "2. 변경 계획을 사용자에게 제시합니다: 대상(members, count), 변경 내용, 변경 행 수(rows_changed).",
          "3. 사용자가 동의한 뒤에만 dry_run 없이 다시 호출합니다.",
        ]
      : [
          `1. dry_run: true로 호출하여 변경 계획을 조회합니다. 파일 인자 ${uploadArgs(uploads)}에는 파일별 {name, bytes}를 지정합니다. name은 확장자를 포함한 파일 이름, bytes는 정확한 파일 크기(바이트)입니다. 이 단계에서는 저장되지 않으며, uploads에 파일별 url, content_type, path를 반환합니다.`,
          "2. 변경 계획을 사용자에게 제시합니다: 변경 내용, 파일, 변경 행 수(rows_changed).",
          '3. 사용자가 동의한 뒤에만, 10분 안에 각 파일을 해당 url로 PUT합니다. 헤더 content-type은 content_type, content-length는 bytes입니다. 예: curl -X PUT -H "content-type: <content_type>" --data-binary @<파일> "<url>"',
          "4. 동일한 인자에 dry_run이 반환한 파일별 path를 추가하고 dry_run: false로 다시 호출합니다.",
        ];
  const steps = [
    "데이터베이스를 변경하는 도구입니다. 다음 순서로 사용합니다:",
    ...preview,
    op.risk === "high"
      ? `${preview.length + 1}. 실행하면 되돌릴 수 없습니다. 결과에 batch가 없으며 history_undo로 되돌릴 수 없습니다.`
      : `${preview.length + 1}. 실행 후 결과에 batch가 있으면 해당 batch id를 사용자에게 전달합니다. history_undo에 해당 batch를 지정하면 변경 전체를 되돌립니다.`,
  ];
  if (uploads.length) {
    steps.push(
      "이 MCP 서버는 로컬 파일에 접근할 수 없습니다. 파일 크기 확인과 업로드는 셸 등 다른 도구로 수행합니다.",
    );
  }
  return steps;
}

/**
 * The tool's description: the operation's summary, how to run it when it writes, then
 * the requests it answers.
 */
export function toolDescription(
  op: Pick<GatewayOperation, "summary" | "risk" | "requests"> &
    Partial<Pick<GatewayOperation, "input" | "uploads">>,
): string {
  const lines = [op.summary];
  if (op.risk !== "read") {
    lines.push("", ...writeSteps({ input: op.input ?? {}, uploads: op.uploads, risk: op.risk }));
  }
  if (op.risk === "high") {
    lines.push(
      "",
      "되돌릴 수 없는 도구입니다. 이 사실을 사용자에게 알리고, 사용자가 명시적으로 동의했을 때만 실행합니다. 자체 판단으로 실행해서는 안 됩니다.",
    );
  }
  if (op.requests?.length) {
    lines.push("", "요청 예시:", ...op.requests.map((request) => `- ${request}`));
  }
  return lines.join("\n");
}

/**
 * Whether the operation takes stored things away or replaces a whole list, as the catalog
 * says (`destructive`), so that a client may ask the person before such a tool runs. A
 * gateway older than the field is read by risk and name.
 */
export function isDestructive(
  op: Pick<GatewayOperation, "name" | "risk" | "destructive">,
): boolean {
  return (
    op.destructive ??
    (op.risk === "high" || /[._](remove|clear|reset|renew|reject|merge|undo)$/.test(op.name))
  );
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
