import { describe, expect, it } from "vitest";
import { FAKE_OPERATIONS } from "./fake-gateway";
import { toolDescription, toolFromOperation, toolsFromOperations } from "./tools";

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
