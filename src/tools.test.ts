import { catalog, defineCatalog, defineOp, OpError, type Op } from "@aiku/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { connect } from "./test-client";
import { toolDescription } from "./tools";

const ops = defineCatalog([
  defineOp({
    name: "members.find",
    summary: "이름으로 회원을 찾습니다.",
    capability: "members:read",
    risk: "read",
    input: z.object({ query: z.string().min(1) }),
    rpc: "members_find",
    examples: ["김에이 찾아줘"],
  }),
  defineOp({
    name: "points.adjust",
    summary: "상벌점을 조정합니다.",
    capability: "points:write",
    risk: "high",
    input: z.object({ member: z.string(), points: z.number().int() }),
    rpc: "points_adjust",
  }),
]);

describe("registerCatalog", () => {
  it("turns every operation into a tool with its schema and risk hints", async () => {
    const client = await connect({ ops, run: async () => null });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["ping", "members_find", "points_adjust"]);

    const find = tools.find((tool) => tool.name === "members_find");
    expect(find?.title).toBe("members.find");
    expect(find?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(find?.inputSchema).toMatchObject({
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    });
    expect(find?.description).toContain("김에이 찾아줘");

    const adjust = tools.find((tool) => tool.name === "points_adjust");
    expect(adjust?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it("passes checked arguments to the runner and returns its answer as JSON", async () => {
    const calls: Array<[Op, unknown]> = [];
    const client = await connect({
      ops,
      run: async (op, args) => {
        calls.push([op, args]);
        return { found: 1 };
      },
    });
    const result = await client.callTool({ name: "members_find", arguments: { query: "김" } });
    expect(calls).toEqual([[ops[0], { query: "김" }]]);
    expect(result.isError).toBeFalsy();
    expect(JSON.parse((result.content as Array<{ text: string }>)[0]!.text)).toEqual({ found: 1 });
  });

  it("refuses arguments that do not fit the schema before running anything", async () => {
    let ran = false;
    const client = await connect({
      ops,
      run: async () => {
        ran = true;
      },
    });
    const result = await client.callTool({ name: "members_find", arguments: { query: "" } });
    expect(result.isError).toBe(true);
    expect(ran).toBe(false);
  });

  it("reports the runner's refusal as a tool error", async () => {
    const client = await connect({
      ops,
      run: async () => {
        throw new OpError("OPS_FORBIDDEN", "권한이 없습니다.");
      },
    });
    const result = await client.callTool({ name: "members_find", arguments: { query: "김" } });
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "OPS_FORBIDDEN: 권한이 없습니다." }],
    });
  });
});

describe("toolDescription", () => {
  it("says that a high-risk operation is only a proposal", () => {
    expect(toolDescription(ops[1])).toContain("aiku.kr에서 임원이 직접");
    expect(toolDescription(ops[0])).not.toContain("aiku.kr에서 임원이 직접");
  });
});

describe("the AIKU catalog", () => {
  it("becomes one tool per operation next to ping", async () => {
    const client = await connect({ ops: catalog, run: async () => null });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      ["ping", ...catalog.map((op) => op.toolName)].sort(),
    );
    expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
  });
});
