import { describe, expect, it } from "vitest";
import { connect } from "./test-client";

describe("createServer", () => {
  it("answers ping with its versions", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "ping", arguments: {} });
    expect(result.content).toEqual([
      { type: "text", text: expect.stringMatching(/^pong \(aiku-mcp \d+\.\d+\.\d+, core /) },
    ]);
  });

  it("offers only ping without a runner, even when given operations", async () => {
    const client = await connect({ ops: [] });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["ping"]);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(true);
  });
});
