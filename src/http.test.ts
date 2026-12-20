import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleMcpRequest } from "./http";

let server: Server;
let url: URL;

beforeAll(async () => {
  server = createServer((req, res) => void handleMcpRequest(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe("handleMcpRequest", () => {
  it("serves a stateless Streamable HTTP client that offers only ping", async () => {
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(new StreamableHTTPClientTransport(url));
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["ping"]);
    const result = await client.callTool({ name: "ping", arguments: {} });
    expect((result.content as Array<{ text: string }>)[0]?.text).toMatch(/^pong/);
    await client.close();
  });

  it("answers GET with 405, since there is no server-sent stream", async () => {
    const response = await fetch(url);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});
