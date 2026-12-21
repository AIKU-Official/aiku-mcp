import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FAKE_ACTORS, startFakeGateway, type FakeGateway } from "./fake-gateway";
import { handleHttpRequest } from "./http";
import { protectedResourceMetadata } from "./metadata";

let fake: FakeGateway;
let server: Server;
let base: string;

const MCP_URL = "https://mcp.aiku.kr/mcp";
const WWW_AUTHENTICATE =
  'Bearer realm="aiku", resource_metadata="https://mcp.aiku.kr/.well-known/oauth-protected-resource"';

beforeAll(async () => {
  fake = await startFakeGateway();
  server = createServer(
    (req, res) => void handleHttpRequest(req, res, { aikuUrl: fake.url, mcpUrl: MCP_URL }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fake.close();
});

const listTools = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

function post(body: unknown, token?: string): Promise<Response> {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function signedInClient(token: string): Promise<Client> {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

describe("the protected resource metadata", () => {
  it.each(["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"])(
    "is served at %s",
    async (path) => {
      const response = await fetch(`${base}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/application\/json/);
      expect(await response.json()).toMatchObject({
        resource: MCP_URL,
        authorization_servers: [fake.url],
      });
    },
  );

  it("names aiku.kr by default", async () => {
    expect(protectedResourceMetadata({ mcpUrl: MCP_URL, aikuUrl: "https://aiku.kr" })).toEqual(
      expect.objectContaining({
        resource: "https://mcp.aiku.kr/mcp",
        authorization_servers: ["https://aiku.kr"],
      }),
    );
  });
});

describe("/mcp", () => {
  it("answers a request without a token with 401 and where to sign in", async () => {
    const response = await post(listTools);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(WWW_AUTHENTICATE);
    expect(fake.requests.some((r) => r.authorization === undefined && r.path === "/api/ops")).toBe(
      false,
    );
  });

  it("answers 401 when the gateway refuses the token", async () => {
    const response = await post(listTools, "not-a-token");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(WWW_AUTHENTICATE);
  });

  it("answers 401 when the token stops working before a call", async () => {
    const { access_token } = fake.issue(FAKE_ACTORS.member);
    const client = await signedInClient(access_token);
    fake.revoke(access_token);
    const response = await post(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "members_find", arguments: { query: "테스트" } },
      },
      access_token,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(WWW_AUTHENTICATE);
    await client.close();
  });

  it("lists the operations the member may run, with the token sent on", async () => {
    const { access_token } = fake.issue(FAKE_ACTORS.member);
    const client = await signedInClient(access_token);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["ping", "members_find"]);
    expect(fake.requests.at(-1)).toMatchObject({
      path: "/api/ops",
      authorization: `Bearer ${access_token}`,
    });

    const president = await signedInClient(fake.issue(FAKE_ACTORS.president).access_token);
    expect((await president.listTools()).tools.map((tool) => tool.name)).toEqual([
      "ping",
      "members_find",
      "points_adjust",
      "talks_files_add",
    ]);
    await client.close();
    await president.close();
  });

  it("runs a call through the gateway", async () => {
    const client = await signedInClient(fake.issue(FAKE_ACTORS.member).access_token);
    const result = await client.callTool({ name: "members_find", arguments: { query: "테스트" } });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse((result.content as Array<{ text: string }>)[0]!.text)).toEqual({
      members: [{ id: "m-1", name: "테스트 회원", generation: "1기" }],
    });
    expect(fake.requests.at(-1)).toMatchObject({ method: "POST", path: "/api/ops/members.find" });
    await client.close();
  });

  it("returns the gateway's refusal as a tool error", async () => {
    const client = await signedInClient(fake.issue(FAKE_ACTORS.member).access_token);
    const result = await client.callTool({
      name: "points_adjust",
      arguments: { member: "테스트", points: 1 },
    });
    expect(result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "OPS_FORBIDDEN: 이 연산을 할 권한이 없습니다." }],
    });
    await client.close();
  });

  it("answers ping for a signed-in client", async () => {
    const client = await signedInClient(fake.issue(FAKE_ACTORS.member).access_token);
    const result = await client.callTool({ name: "ping", arguments: {} });
    expect((result.content as Array<{ text: string }>)[0]?.text).toMatch(/^pong/);
    await client.close();
  });

  it("answers GET with 405, since there is no server-sent stream", async () => {
    const response = await fetch(`${base}/mcp`);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});
