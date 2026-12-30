import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FAKE_ACTORS, startFakeGateway, type FakeGateway } from "./fake-gateway";
import { CatalogCache, createGateway, GatewayError } from "./gateway";

let fake: FakeGateway;

beforeAll(async () => {
  fake = await startFakeGateway();
});

afterAll(() => fake.close());

async function refusal(promise: Promise<unknown>): Promise<GatewayError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GatewayError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("createGateway", () => {
  it("lists the catalog with the member's token", async () => {
    const { access_token } = fake.issue(FAKE_ACTORS.member);
    const gateway = createGateway({ baseUrl: fake.url, token: async () => access_token });
    const catalog = await gateway.catalog();
    expect(catalog.actor.level).toBe("general");
    expect(catalog.operations.map((op) => [op.toolName, op.allowed])).toEqual([
      ["members_find", true],
      ["points_adjust", false],
      ["talks_files_add", false],
    ]);
    expect(catalog.operations[0]!.uploads).toBeUndefined();
    expect(catalog.operations[2]!.uploads).toEqual([{ arg: "files", many: true, kind: "pdf" }]);
    expect(fake.requests.at(-1)).toMatchObject({
      method: "GET",
      path: "/api/ops",
      authorization: `Bearer ${access_token}`,
    });
  });

  it("asks again with If-None-Match and reuses the cached catalog on 304", async () => {
    const { access_token } = fake.issue(FAKE_ACTORS.member);
    const cache = new CatalogCache();
    const gateway = createGateway({ baseUrl: fake.url, token: async () => access_token, cache });
    const first = await gateway.catalog();
    const second = await gateway.catalog();
    expect(second).toEqual(first);
    expect(fake.requests.at(-1)?.ifNoneMatch).toMatch(/^"/);
  });

  it("does not serve a cached catalog once the token is refused", async () => {
    const { access_token } = fake.issue(FAKE_ACTORS.member);
    const cache = new CatalogCache();
    const gateway = createGateway({ baseUrl: fake.url, token: async () => access_token, cache });
    await gateway.catalog();
    fake.revoke(access_token);
    expect((await refusal(gateway.catalog())).code).toBe("UNAUTHENTICATED");
  });

  it("runs an operation and returns its result", async () => {
    const { access_token } = fake.issue(FAKE_ACTORS.member);
    const gateway = createGateway({ baseUrl: fake.url, token: async () => access_token });
    expect(await gateway.call("members.find", { query: "테스트" })).toEqual({
      members: [{ id: "m-1", name: "테스트 회원", generation: "1기" }],
    });
  });

  it("turns the gateway's errors into codes with their Korean detail", async () => {
    const { access_token } = fake.issue(FAKE_ACTORS.member);
    const gateway = createGateway({ baseUrl: fake.url, token: async () => access_token });
    const forbidden = await refusal(gateway.call("points.adjust", { member: "x", points: 1 }));
    expect([forbidden.code, forbidden.status, forbidden.detail]).toEqual([
      "OPS_FORBIDDEN",
      403,
      "이 연산을 할 권한이 없습니다.",
    ]);
    expect((await refusal(gateway.call("members.find", { query: "동명" }))).code).toBe(
      "OPS_AMBIGUOUS",
    );
    expect((await refusal(gateway.call("members.find", {}))).code).toBe("OPS_INVALID_ARGS");
    expect((await refusal(gateway.call("nothing.here", {}))).code).toBe("OPS_NOT_FOUND");
  });

  it("says the gateway is unavailable when it cannot be reached", async () => {
    const gateway = createGateway({ baseUrl: "http://127.0.0.1:9", token: async () => "x" });
    expect((await refusal(gateway.operations())).code).toBe("OPS_UNAVAILABLE");
  });

  it("says a write may have been kept when its answer did not come", async () => {
    const answers: Array<[string, () => Promise<Response>]> = [
      ["no answer in time", async () => Promise.reject(new DOMException("", "TimeoutError"))],
      ["a dropped connection", async () => Promise.reject(new TypeError("fetch failed"))],
      ["a page of the proxy's", async () => new Response("<html>", { status: 504 })],
      ["an answer cut short", async () => new Response('{"result":')],
    ];
    for (const [name, answer] of answers) {
      const gateway = createGateway({
        baseUrl: "https://aiku.test",
        token: async () => "x",
        fetch: answer as typeof fetch,
      });
      const write = await refusal(gateway.call("points.adjust", {}, { writes: true }));
      expect(write.code, name).toBe("OPS_UNAVAILABLE");
      expect(write.detail, name).toContain("이미 저장되었을 수 있습니다");
      const read = await refusal(gateway.call("members.find", {}));
      expect(read.code, name).toBe("OPS_UNAVAILABLE");
      expect(read.detail, name).not.toContain("저장");
    }
  });

  it("knows a write that never left from one without an answer, and keeps a refusal's words", async () => {
    // A gateway that has just gone, so nothing listens on its port.
    const gone = await startFakeGateway();
    await gone.close();
    const offline = createGateway({ baseUrl: gone.url, token: async () => "x" });
    const refused = createGateway({
      baseUrl: "https://aiku.test",
      token: async () => "x",
      fetch: async () =>
        Response.json({ error: { code: "OPS_UNAVAILABLE", detail: "거부" } }, { status: 503 }),
    });
    for (const [gateway, words] of [
      [offline, "연결할 수 없습니다"],
      [refused, "거부"],
    ] as const) {
      const error = await refusal(gateway.call("points.adjust", {}, { writes: true }));
      expect(error.detail).toContain(words);
      expect(error.detail).not.toContain("저장되었을");
    }
  });

  it("tries once more with a fresh token when the first is refused", async () => {
    const stale = fake.issue(FAKE_ACTORS.member).access_token;
    const fresh = fake.issue(FAKE_ACTORS.member).access_token;
    fake.revoke(stale);
    const asked: Array<string | undefined> = [];
    const gateway = createGateway({
      baseUrl: fake.url,
      token: async (refused) => {
        asked.push(refused);
        return refused ? fresh : stale;
      },
    });
    expect((await gateway.catalog()).actor.name).toBe("테스트 회원");
    expect(asked).toEqual([undefined, stale]);
  });
});
