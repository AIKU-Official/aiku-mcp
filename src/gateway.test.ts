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
