import { describe, expect, it } from "vitest";
import { FAKE_OPERATIONS } from "./fake-gateway";
import { GatewayError, type GatewayOperation } from "./gateway";
import type { OperationSource } from "./server";
import { connect } from "./test-client";

const operations: GatewayOperation[] = FAKE_OPERATIONS.map(({ levels, run: _run, ...op }) => ({
  ...op,
  allowed: levels.includes("general"),
}));

function source(call: OperationSource["call"]): OperationSource {
  return { operations: async () => operations, call };
}

function text(result: unknown): string {
  return (result as { content: Array<{ text: string }> }).content[0]!.text;
}

describe("createServer", () => {
  it("answers ping with its version", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "ping", arguments: {} });
    expect(text(result)).toMatch(/^pong \(aiku-mcp \d+\.\d+\.\d+\)$/);
  });

  it("offers only ping without a source", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["ping"]);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);
  });

  it("lists ping and the operations the member may run", async () => {
    const client = await connect({ source: source(async () => null) });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["ping", "members_find"]);
    expect(tools[1]?.description).toContain("테스트 회원 찾아줘");
  });

  it("runs a tool as its operation and returns the result as JSON", async () => {
    const calls: Array<[string, unknown]> = [];
    const client = await connect({
      source: source(async (name, args) => {
        calls.push([name, args]);
        return { found: 1 };
      }),
    });
    const result = await client.callTool({ name: "members_find", arguments: { query: "테스트" } });
    expect(calls).toEqual([["members.find", { query: "테스트" }]]);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(text(result))).toEqual({ found: 1 });
  });

  it("says of a call whether it keeps a change, and cuts a long answer", async () => {
    const calls: unknown[] = [];
    const write = { ...operations.find((op) => op.name === "talks.files_add")!, allowed: true };
    const client = await connect({
      source: {
        operations: async () => [operations[0]!, write],
        call: async (name, args, options) => {
          calls.push([name, args.dry_run, options?.writes]);
          return { rows: Array.from({ length: 5_000 }, () => "회원 이름") };
        },
      },
    });
    const ask = async (name: string, args: Record<string, unknown>) =>
      JSON.parse(text(await client.callTool({ name, arguments: args }))) as {
        truncated: { note: string };
      };
    expect((await ask("members_find", { query: "회원" })).truncated.note).toContain(": query.");
    await ask("talks_files_add", { dry_run: true });
    await ask("talks_files_add", { dry_run: false });
    expect(calls).toEqual([
      ["members.find", undefined, false],
      ["talks.files_add", true, false],
      ["talks.files_add", false, true],
    ]);
  });

  it("reports a refusal as a tool error that starts with its code", async () => {
    const client = await connect({
      source: source(async () => {
        throw new GatewayError("OPS_AMBIGUOUS", "여러 회원과 맞습니다.", 409);
      }),
    });
    const result = await client.callTool({ name: "members_find", arguments: { query: "동명" } });
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "OPS_AMBIGUOUS: 여러 회원과 맞습니다." }],
    });
  });

  it("sends an operation the member may not run, so the gateway says why", async () => {
    const client = await connect({
      source: source(async () => {
        throw new GatewayError("OPS_FORBIDDEN", "이 연산을 할 권한이 없습니다.", 403);
      }),
    });
    const result = await client.callTool({ name: "points_adjust", arguments: {} });
    expect(text(result)).toBe("OPS_FORBIDDEN: 이 연산을 할 권한이 없습니다.");
  });

  it("offers an upload tool with its steps and passes the dry run's paths back", async () => {
    const fake = FAKE_OPERATIONS.find((op) => op.name === "talks.files_add")!;
    const { levels: _levels, run, ...upload } = fake;
    const client = await connect({
      source: {
        operations: async () => [{ ...upload, allowed: true }],
        call: async (_name, args) => run!(args, { id: "a", name: "a", generation: "", level: "" }),
      },
    });
    const tool = (await client.listTools()).tools.find((one) => one.name === "talks_files_add")!;
    expect(tool.description).toContain("--data-binary @<파일>");
    expect(JSON.stringify(tool.inputSchema)).toContain('"path"');

    const files = [{ name: "slides.pdf", bytes: 1234 }];
    const plan = JSON.parse(
      text(
        await client.callTool({
          name: "talks_files_add",
          arguments: { talk: "t-1", files, dry_run: true },
        }),
      ),
    ) as { uploads: Array<{ path: string; url: string; content_type: string }> };
    expect(plan.uploads[0]).toMatchObject({
      content_type: "application/pdf",
      url: expect.any(String),
    });

    const done = await client.callTool({
      name: "talks_files_add",
      arguments: {
        talk: "t-1",
        files: [{ ...files[0], path: plan.uploads[0]!.path }],
        dry_run: false,
      },
    });
    expect(done.isError).toBeFalsy();
    expect(JSON.parse(text(done))).toMatchObject({ batch: "b-1" });
  });

  it("refuses a tool that is not in the catalog", async () => {
    const client = await connect({ source: source(async () => null) });
    await expect(client.callTool({ name: "nothing_here", arguments: {} })).rejects.toThrow(
      /존재하지 않는 도구입니다/,
    );
  });

  it("offers only ping when the sign-in has run out", async () => {
    const client = await connect({
      source: {
        operations: async () => {
          throw new GatewayError("UNAUTHENTICATED", "로그인이 필요합니다.", 401);
        },
        call: async () => null,
      },
    });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["ping"]);
  });

  it("fails the listing when the gateway cannot be reached", async () => {
    const client = await connect({
      source: {
        operations: async () => {
          throw new GatewayError("OPS_UNAVAILABLE", "aiku.kr에 연결하지 못했습니다.");
        },
        call: async () => null,
      },
    });
    await expect(client.listTools()).rejects.toThrow(/OPS_UNAVAILABLE/);
  });
});
