import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  configDir,
  credentialsPath,
  credentialTokens,
  readCredentials,
  writeCredentials,
  type Credentials,
} from "./credentials";
import { FAKE_ACTORS, startFakeGateway, type FakeGateway } from "./fake-gateway";
import { GatewayError } from "./gateway";

let fake: FakeGateway;
let dir: string;
let path: string;
const NOW = Date.parse("2026-12-21T12:00:00Z");

beforeAll(async () => {
  fake = await startFakeGateway();
});
afterAll(() => fake.close());

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "aiku-mcp-"));
  path = credentialsPath(join(dir, "aiku"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

function saved(expiresInSeconds: number): Credentials {
  return {
    base_url: fake.url,
    ...fake.issue(FAKE_ACTORS.member),
    expires_at: new Date(NOW + expiresInSeconds * 1000).toISOString(),
    member: { id: "a-2", name: "테스트 회원", level: "general" },
  };
}

describe("configDir", () => {
  it("is aiku in the OS config directory", () => {
    expect(configDir({ platform: "darwin", env: {}, home: "/h" })).toBe(
      "/h/Library/Application Support/aiku",
    );
    expect(configDir({ platform: "linux", env: {}, home: "/h" })).toBe("/h/.config/aiku");
    expect(configDir({ platform: "linux", env: { XDG_CONFIG_HOME: "/x" }, home: "/h" })).toBe(
      "/x/aiku",
    );
    expect(configDir({ platform: "win32", env: { APPDATA: "/A" }, home: "/h" })).toBe("/A/aiku");
    expect(credentialsPath("/c/aiku")).toBe("/c/aiku/credentials.json");
  });

  it("is what AIKU_CONFIG_DIR says, as for the CLI", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) {
      const env = { AIKU_CONFIG_DIR: "/kept", XDG_CONFIG_HOME: "/x" };
      expect(configDir({ platform, env, home: "/h" })).toBe("/kept");
    }
    expect(configDir({ platform: "linux", env: { AIKU_CONFIG_DIR: "" }, home: "/h" })).toBe(
      "/h/.config/aiku",
    );
  });
});

describe("readCredentials and writeCredentials", () => {
  it("reads nothing when there is no file or it is broken", async () => {
    expect(await readCredentials(path)).toBeNull();
    await writeCredentials(path, saved(600));
    await writeFile(path, "{not json");
    expect(await readCredentials(path)).toBeNull();
  });

  it("writes the file with mode 0600 and leaves no temporary file", async () => {
    const credentials = saved(600);
    await writeCredentials(path, credentials);
    expect(await readCredentials(path)).toEqual(credentials);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(join(dir, "aiku"))).toEqual(["credentials.json"]);
  });
});

describe("credentialTokens", () => {
  it("hands out the saved token while more than a minute remains", async () => {
    const credentials = saved(120);
    await writeCredentials(path, credentials);
    const token = credentialTokens({ path, now: () => NOW });
    expect(await token()).toBe(credentials.access_token);
    expect(fake.requests.some((r) => r.path === "/api/oauth/token")).toBe(false);
  });

  it("refreshes when under a minute remains and saves the new pair", async () => {
    const credentials = saved(30);
    await writeCredentials(path, credentials);
    const token = credentialTokens({ path, now: () => NOW });
    const fresh = await token();
    expect(fresh).not.toBe(credentials.access_token);

    const after = await readCredentials(path);
    expect(after).toMatchObject({
      base_url: fake.url,
      access_token: fresh,
      expires_at: new Date(NOW + 3600 * 1000).toISOString(),
      member: credentials.member,
    });
    expect(after?.refresh_token).not.toBe(credentials.refresh_token);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    // The new token works on the gateway.
    const response = await fetch(`${fake.url}/api/ops`, {
      headers: { authorization: `Bearer ${fresh}` },
    });
    expect(response.status).toBe(200);
  });

  it("refreshes a token the gateway has refused", async () => {
    const credentials = saved(3000);
    await writeCredentials(path, credentials);
    const token = credentialTokens({ path, now: () => NOW });
    const fresh = await token(credentials.access_token);
    expect(fresh).not.toBe(credentials.access_token);
  });

  it("says to run aiku login when the refresh is refused", async () => {
    await writeCredentials(path, { ...saved(-10), refresh_token: "rt-unknown" });
    const token = credentialTokens({ path, now: () => NOW });
    const error = await token().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GatewayError);
    expect(error).toMatchObject({ code: "UNAUTHENTICATED" });
    expect((error as GatewayError).detail).toContain("aiku login");
  });

  it("tries once more when aiku.kr could not answer", async () => {
    const credentials = saved(-10);
    await writeCredentials(path, credentials);
    let requests = 0;
    const token = credentialTokens({
      path,
      now: () => NOW,
      fetch: async (input, init) =>
        ++requests === 1
          ? Response.json({ error: "server_error" }, { status: 500 })
          : fetch(input, init),
    });
    expect(await token()).not.toBe(credentials.access_token);
    expect(requests).toBe(2);
  });

  it.each([500, 429])("keeps the sign-in when aiku.kr answers %i twice", async (status) => {
    const credentials = saved(-10);
    await writeCredentials(path, credentials);
    let requests = 0;
    const token = credentialTokens({
      path,
      now: () => NOW,
      fetch: async () => {
        requests += 1;
        return Response.json({ error: "server_error" }, { status });
      },
    });
    const error = await token().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "OPS_UNAVAILABLE" });
    expect((error as GatewayError).detail).not.toContain("aiku login");
    expect(requests).toBe(2);
    expect(await readCredentials(path)).toEqual(credentials);
  });

  it("says to run aiku login when there is no sign-in", async () => {
    const token = credentialTokens({ path, now: () => NOW });
    await expect(token()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("takes the CLI's new token when both refreshed at once", async () => {
    const credentials = saved(10);
    await writeCredentials(path, credentials);
    let cliToken = "";
    const token = credentialTokens({
      path,
      now: () => NOW,
      // Just before this server's refresh arrives, the CLI spends the same refresh token and
      // saves its new pair, so this server's refresh is refused.
      fetch: async (input, init) => {
        const cli = (await fetch(input, {
          method: "POST",
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: credentials.refresh_token,
            client_id: "aiku-cli",
          }),
        }).then((r) => r.json())) as { access_token: string; refresh_token: string };
        cliToken = cli.access_token;
        await writeCredentials(path, {
          ...credentials,
          ...cli,
          expires_at: new Date(NOW + 3600_000).toISOString(),
        });
        return fetch(input, init);
      },
    });
    expect(await token()).toBe(cliToken);
    expect(JSON.parse(await readFile(path, "utf8")).access_token).toBe(cliToken);
  });
});
