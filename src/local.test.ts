import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { credentialsPath, readCredentials, writeCredentials } from "./credentials";
import { FAKE_ACTORS, startFakeGateway, type FakeGateway } from "./fake-gateway";
import { localSource } from "./local";
import { connect } from "./test-client";

let fake: FakeGateway;
let dir: string;
let path: string;
let logs: string[];
const log = (message: string) => void logs.push(message);

beforeAll(async () => {
  fake = await startFakeGateway();
});
afterAll(() => fake.close());

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "aiku-mcp-"));
  path = credentialsPath(dir);
  logs = [];
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function signIn(expiresInSeconds: number) {
  const pair = fake.issue(FAKE_ACTORS.member);
  await writeCredentials(path, {
    base_url: fake.url,
    ...pair,
    expires_at: new Date(Date.now() + expiresInSeconds * 1000).toISOString(),
    member: { id: "a-2", name: "테스트 회원", level: "general" },
  });
  return pair;
}

describe("localSource", () => {
  it("offers only ping without a sign-in and says to run aiku login", async () => {
    const source = await localSource({ path, env: {}, log });
    expect(source).toBeUndefined();
    expect(logs.join("\n")).toMatch(/`aiku login`을 실행하세요/);
    const client = await connect({ source });
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["ping"]);
  });

  it("sends the token only to the server that issued it", async () => {
    await signIn(600);
    const source = await localSource({ path, env: { AIKU_URL: "http://localhost:3000" }, log });
    expect(source).toBeUndefined();
    expect(logs.join("\n")).toContain("AIKU_URL");
  });

  it("lists and runs the member's operations through the gateway", async () => {
    const { access_token } = await signIn(600);
    const client = await connect({
      source: await localSource({ path, env: { AIKU_URL: `${fake.url}/` }, log }),
    });
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual([
      "ping",
      "members_find",
    ]);
    const result = await client.callTool({ name: "members_find", arguments: { query: "테스트" } });
    expect(result.isError).toBeFalsy();
    const forbidden = await client.callTool({
      name: "points_adjust",
      arguments: { member: "테스트", points: 1 },
    });
    expect(forbidden).toMatchObject({ isError: true });
    expect(fake.requests.at(-1)?.authorization).toBe(`Bearer ${access_token}`);
  });

  it("refreshes a token about to expire before listing", async () => {
    const { access_token } = await signIn(20);
    const client = await connect({ source: await localSource({ path, env: {}, log }) });
    expect((await client.listTools()).tools).toHaveLength(2);
    const after = await readCredentials(path);
    expect(after?.access_token).not.toBe(access_token);
    expect(fake.requests.at(-1)?.authorization).toBe(`Bearer ${after?.access_token}`);
  });

  it("offers only ping and says to sign in again once the sign-in has run out", async () => {
    const pair = await signIn(-60);
    await writeCredentials(path, {
      ...(await readCredentials(path))!,
      refresh_token: `${pair.refresh_token}-spent`,
    });
    const client = await connect({ source: await localSource({ path, env: {}, log }) });
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(["ping"]);
    expect(logs.at(-1)).toContain("aiku login");
    const result = await client.callTool({ name: "members_find", arguments: { query: "테스트" } });
    expect(result).toMatchObject({ isError: true });
    expect((result.content as Array<{ text: string }>)[0]?.text).toMatch(
      /^UNAUTHENTICATED: .*aiku login/,
    );
  });
});
