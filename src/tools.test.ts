import { describe, expect, it } from "vitest";
import { FAKE_OPERATIONS } from "./fake-gateway";
import {
  hasDryRun,
  isDestructive,
  toolDescription,
  toolFromOperation,
  toolsFromOperations,
} from "./tools";

const [find, adjust] = FAKE_OPERATIONS.map(({ levels: _levels, run: _run, ...op }) => ({
  ...op,
  allowed: true,
}));

describe("toolDescription", () => {
  it("gives the summary, then the requests it answers", () => {
    expect(toolDescription(find!)).toBe(
      ["이름으로 회원을 찾습니다.", "", "이런 요청에 씁니다:", "- 테스트 회원 찾아줘"].join("\n"),
    );
  });

  it("says that a high-risk operation is only a proposal", () => {
    expect(toolDescription(adjust!)).toContain("aiku.kr에서 임원이 직접");
    expect(toolDescription(find!)).not.toContain("aiku.kr에서 임원이 직접");
  });
});

describe("writes", () => {
  const write = (name: string, input: Record<string, unknown> = {}) => ({
    ...find!,
    name,
    toolName: name.replaceAll(".", "_"),
    risk: "low" as const,
    capability: "points:write",
    examples: [],
    input: { type: "object", properties: { dry_run: { type: "boolean" } }, ...input },
  });

  it("tells the agent to show the plan of a dry run and run only after a yes", () => {
    const description = toolDescription(write("points.add"));
    expect(description).toContain("dry_run: true");
    expect(description).toContain("rows_changed");
    expect(description).toContain("동의한 뒤에만");
    expect(description).toContain("batch");
    expect(description).toContain("history_undo");
    expect(description.indexOf("dry_run: true")).toBeLessThan(description.indexOf("동의한 뒤에만"));
    expect(toolDescription(find!)).not.toContain("dry_run");
  });

  it("asks for a yes on the arguments when a write has no dry run", () => {
    const description = toolDescription(write("points.adjust", { properties: {} }));
    expect(hasDryRun(write("points.adjust", { properties: {} }))).toBe(false);
    expect(description).not.toContain("dry_run");
    expect(description).toContain("동의한 뒤에만");
  });

  it("marks removals and undo as destructive, and no write as idempotent", () => {
    expect(toolFromOperation(write("points.add")).annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    for (const name of ["points.remove", "history.undo"]) {
      expect(isDestructive({ name, risk: "low" }), name).toBe(true);
      expect(toolFromOperation(write(name)).annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      });
    }
  });
});

describe("toolFromOperation", () => {
  it("keeps the operation's JSON Schema and turns its risk into hints", () => {
    const tool = toolFromOperation(find!);
    expect(tool).toMatchObject({
      name: "members_find",
      title: "members.find",
      inputSchema: { type: "object", required: ["query"] },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    });
    expect(toolFromOperation(adjust!).annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
  });

  it("offers only the operations the member may run", () => {
    const tools = toolsFromOperations([find!, { ...adjust!, allowed: false }]);
    expect(tools.map((tool) => tool.name)).toEqual(["members_find"]);
  });
});
