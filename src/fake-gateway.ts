// A stand-in for the gateway on aiku.kr, for tests and local trials: `GET /api/ops` (with an
// ETag), `POST /api/ops/{name}` and the refresh grant of `POST /api/oauth/token`. The data is
// made up.
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Actor, GatewayOperation } from "./gateway";

export type FakeOperation = Omit<GatewayOperation, "allowed"> & {
  /** The levels that may run it. */
  levels: string[];
  run?: (args: Record<string, unknown>, actor: Actor) => unknown;
};

export const FAKE_OPERATIONS: FakeOperation[] = [
  {
    name: "members.find",
    toolName: "members_find",
    command: ["members", "find"],
    summary: "이름으로 회원을 찾습니다.",
    capability: "members:read",
    risk: "read",
    requests: ["테스트 회원 찾아줘"],
    input: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: { query: { type: "string", minLength: 1 } },
      required: ["query"],
      additionalProperties: false,
    },
    levels: ["root", "presidency", "tech", "recruiting", "general"],
    run: (args) => {
      if (typeof args.query !== "string" || !args.query) {
        throw new FakeRefusal(400, "OPS_INVALID_ARGS", "query를 적어 주세요.");
      }
      if (args.query === "동명") {
        throw new FakeRefusal(409, "OPS_AMBIGUOUS", "여러 회원과 맞습니다: 동명 (1기), 동명 (2기)");
      }
      return { members: [{ id: "m-1", name: `${args.query} 회원`, generation: "1기" }] };
    },
  },
  {
    name: "points.adjust",
    toolName: "points_adjust",
    command: ["points", "adjust"],
    summary: "활동 점수를 조정합니다.",
    capability: "points:write",
    risk: "high",
    requests: [],
    input: {
      type: "object",
      properties: { member: { type: "string" }, points: { type: "integer" } },
      required: ["member", "points"],
    },
    levels: ["root", "presidency"],
    run: () => ({ proposal: "p-1" }),
  },
  {
    name: "talks.files_add",
    toolName: "talks_files_add",
    command: ["talks", "files-add"],
    summary: "발표에 PDF를 붙입니다.",
    capability: "sessions:write",
    risk: "low",
    requests: [],
    input: {
      type: "object",
      properties: {
        talk: { type: "string", format: "uuid" },
        files: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1 },
              bytes: { type: "integer", minimum: 1 },
              path: { type: "string", minLength: 1 },
            },
            required: ["name", "bytes"],
            additionalProperties: false,
          },
        },
        dry_run: { type: "boolean" },
      },
      required: ["talk", "files"],
      additionalProperties: false,
    },
    uploads: [{ arg: "files", many: true, kind: "pdf" }],
    levels: ["root", "presidency"],
    run: (args) => {
      const files = (args.files ?? []) as Array<{ name: string; bytes: number; path?: string }>;
      if (args.dry_run) {
        return {
          dry_run: true,
          uploads: files.map((file, index) => {
            const path = `talks/${String(args.talk)}/1797000000000-0123456789abcdef-${file.name}`;
            return {
              arg: "files",
              index,
              ...file,
              path,
              content_type: "application/pdf",
              url: `https://uploads.example/${path}?signed`,
              expires_in: 600,
            };
          }),
        };
      }
      if (files.some((file) => !file.path)) {
        throw new FakeRefusal(400, "OPS_INVALID_ARGS", "파일의 path가 없습니다.");
      }
      return { batch: "b-1", tables: ["session_talk_files"] };
    },
  },
];

export class FakeRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: string,
  ) {
    super(detail);
  }
}

export const FAKE_ACTORS = {
  president: { id: "a-1", name: "테스트 회장", generation: "9기", level: "presidency" },
  member: { id: "a-2", name: "테스트 회원", generation: "9기", level: "general" },
} satisfies Record<string, Actor>;

export type FakeGateway = {
  url: string;
  /** Every request it got, for checks. */
  requests: Array<{ method: string; path: string; authorization?: string; ifNoneMatch?: string }>;
  /** Issues a token pair for this actor. */
  issue(actor: Actor): { access_token: string; refresh_token: string };
  /** Makes an access token stop working, as when it expires on the server. */
  revoke(accessToken: string): void;
  close(): Promise<void>;
};

function send(res: ServerResponse, status: number, body?: unknown, headers = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

async function readText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function startFakeGateway(
  operations: FakeOperation[] = FAKE_OPERATIONS,
): Promise<FakeGateway> {
  const access = new Map<string, Actor>();
  const refresh = new Map<string, Actor>();
  const requests: FakeGateway["requests"] = [];

  function issue(actor: Actor) {
    const pair = {
      access_token: `at-${randomBytes(8).toString("hex")}`,
      refresh_token: `rt-${randomBytes(8).toString("hex")}`,
    };
    access.set(pair.access_token, actor);
    refresh.set(pair.refresh_token, actor);
    return pair;
  }

  const unauthenticated = (res: ServerResponse) =>
    send(
      res,
      401,
      { error: { code: "UNAUTHENTICATED", detail: "로그인이 필요합니다." } },
      { "www-authenticate": 'Bearer realm="aiku"' },
    );

  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    requests.push({
      method: req.method ?? "",
      path,
      authorization: req.headers.authorization,
      ifNoneMatch: req.headers["if-none-match"] as string | undefined,
    });

    if (req.method === "POST" && path === "/api/oauth/token") {
      const form = new URLSearchParams(await readText(req));
      const actor = refresh.get(form.get("refresh_token") ?? "");
      if (form.get("grant_type") !== "refresh_token" || !actor) {
        send(res, 400, { error: "invalid_grant" });
        return;
      }
      refresh.delete(form.get("refresh_token") ?? "");
      send(res, 200, { ...issue(actor), token_type: "Bearer", expires_in: 3600, scope: "ops" });
      return;
    }

    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1];
    const actor = token ? access.get(token) : undefined;

    if (req.method === "GET" && path === "/api/ops") {
      if (!actor) return unauthenticated(res);
      const body = {
        actor,
        operations: operations.map(({ levels, run: _run, ...op }) => ({
          ...op,
          allowed: levels.includes(actor.level),
        })),
      };
      const text = JSON.stringify(body);
      const etag = `"${createHash("sha256").update(text).digest("hex").slice(0, 16)}"`;
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, { etag }).end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json", etag }).end(text);
      return;
    }

    const match = /^\/api\/ops\/([^/]+)$/.exec(path);
    if (req.method === "POST" && match) {
      if (!actor) return unauthenticated(res);
      const op = operations.find((one) => one.name === decodeURIComponent(match[1]!));
      if (!op) {
        send(res, 404, { error: { code: "OPS_NOT_FOUND", detail: "없는 연산입니다." } });
        return;
      }
      if (!op.levels.includes(actor.level)) {
        send(res, 403, {
          error: { code: "OPS_FORBIDDEN", detail: "이 연산을 할 권한이 없습니다." },
        });
        return;
      }
      try {
        const args = JSON.parse((await readText(req)) || "{}") as Record<string, unknown>;
        send(res, 200, { result: op.run ? op.run(args, actor) : null });
      } catch (error) {
        if (error instanceof FakeRefusal) {
          send(res, error.status, { error: { code: error.code, detail: error.detail } });
        } else {
          send(res, 503, { error: { code: "OPS_UNAVAILABLE", detail: "잠시 쓸 수 없습니다." } });
        }
      }
      return;
    }

    send(res, 404, { error: { code: "OPS_NOT_FOUND", detail: "없는 주소입니다." } });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    issue,
    revoke: (token) => void access.delete(token),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
