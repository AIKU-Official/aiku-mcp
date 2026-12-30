import { describe, expect, it } from "vitest";
import { FAKE_OPERATIONS } from "./fake-gateway";
import {
  hasDryRun,
  isDestructive,
  toolDescription,
  toolFromOperation,
  toolsFromOperations,
} from "./tools";

const [find, adjust, upload] = FAKE_OPERATIONS.map(({ levels: _levels, run: _run, ...op }) => ({
  ...op,
  allowed: true,
}));

describe("toolDescription", () => {
  it("gives the summary, then the requests it answers", () => {
    expect(toolDescription(find!)).toBe(
      ["이름으로 회원을 찾습니다.", "", "요청 예시:", "- 테스트 회원 찾아줘"].join("\n"),
    );
  });

  it("says that a high-risk operation cannot be undone and needs a clear yes", () => {
    const description = toolDescription(adjust!);
    expect(description).toContain("되돌릴 수 없습니다");
    expect(description).toContain("명시적으로 동의했을 때만");
    expect(description).not.toContain("batch id");
    expect(toolDescription(find!)).not.toContain("명시적으로 동의했을 때만");
  });
});

describe("writes", () => {
  const write = (name: string, input: Record<string, unknown> = {}) => ({
    ...find!,
    name,
    toolName: name.replaceAll(".", "_"),
    risk: "low" as const,
    capability: "points:write",
    requests: [],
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

  it("marks removals, resets and undo as destructive, and no write as idempotent", () => {
    expect(toolFromOperation(write("points.add")).annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    });
    for (const name of [
      "points.remove",
      "points.reset",
      "history.undo",
      "calendar.renew",
      "attendance.clear",
      "talks.files_remove",
      "tags.merge",
    ]) {
      expect(isDestructive({ name, risk: "low" }), name).toBe(true);
      expect(toolFromOperation(write(name)).annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      });
    }
    // The catalog's own word goes before the name.
    expect(isDestructive({ name: "projects.files_set", risk: "low", destructive: true })).toBe(
      true,
    );
    expect(isDestructive({ name: "points.remove", risk: "low", destructive: false })).toBe(false);
    const clear = { ...write("history.clear"), risk: "high" as const };
    expect(toolFromOperation(clear).annotations).toMatchObject({ destructiveHint: true });
    expect(toolDescription(clear)).toContain("dry_run: true");
  });
});

describe("uploads", () => {
  it("tells the agent to dry-run with {name, bytes}, PUT each file, then send the paths", () => {
    const description = toolDescription(upload!);
    for (const part of [
      "dry_run: true",
      "files(목록, PDF)",
      "{name, bytes}",
      "url, content_type, path",
      "10분 안에",
      'curl -X PUT -H "content-type: <content_type>" --data-binary @<파일> "<url>"',
      "content-length는 bytes",
      "path를 추가하고 dry_run: false",
      "history_undo",
      "로컬 파일에 접근할 수 없습니다",
    ]) {
      expect(description, part).toContain(part);
    }
    const order = ["dry_run: true", "동의한 뒤에만", "PUT", "dry_run: false", "batch id"];
    const at = order.map((part) => description.indexOf(part));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(toolDescription(find!)).not.toContain("PUT");
    expect(toolDescription(adjust!)).not.toContain("PUT");
  });

  it("names images by their extensions and a single file as one", () => {
    const description = toolDescription({
      ...upload!,
      uploads: [
        { arg: "presentation", many: false, kind: "pdf" },
        { arg: "images_add", many: true, kind: "image" },
      ],
    });
    expect(description).toContain("presentation(하나, PDF)");
    expect(description).toContain("images_add(목록, 이미지(gif, jpeg, jpg, png, webp))");
  });

  it("lets the upload items carry the path the dry run gave", () => {
    const schema = toolFromOperation(upload!).inputSchema as unknown as {
      properties: { files: { items: { properties: Record<string, unknown>; required: string[] } } };
    };
    expect(Object.keys(schema.properties.files.items.properties)).toEqual([
      "name",
      "bytes",
      "path",
    ]);
    expect(schema.properties.files.items.required).toEqual(["name", "bytes"]);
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
