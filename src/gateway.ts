// The client for AIKU's HTTP gateway on aiku.kr. The MCP server never reaches the database:
// it lists operations with `GET /api/ops` and runs one with `POST /api/ops/{name}`, sending the
// signed-in member's bearer token. The gateway and the database decide what that member may do.
import { createHash } from "node:crypto";
import { z } from "zod";

export type Risk = "read" | "low" | "high";

/**
 * An argument that holds files to upload: one `{ name, bytes, path? }` item, or a list of them
 * when `many`. `kind` says which files it takes.
 */
export type UploadArg = { arg: string; many: boolean; kind: "pdf" | "image" };

/** One operation as `GET /api/ops` describes it. */
export type GatewayOperation = {
  name: string;
  toolName: string;
  command: string[];
  summary: string;
  capability: string;
  risk: Risk;
  /** It takes stored things away or replaces a whole list; absent from a gateway older than the field. */
  destructive?: boolean;
  allowed: boolean;
  /** Requests in plain Korean it answers. */
  requests: string[];
  /** JSON Schema of the arguments object. */
  input: Record<string, unknown>;
  /** The arguments that upload files, when it has any. */
  uploads?: UploadArg[];
};

export type Actor = { id: string; name: string; generation: string; level: string };

export type Catalog = { actor: Actor; operations: GatewayOperation[] };

/** The error codes the gateway answers with, plus what this client says when it cannot reach it. */
export type GatewayErrorCode =
  | "OPS_FORBIDDEN"
  | "OPS_NOT_FOUND"
  | "OPS_AMBIGUOUS"
  | "OPS_INVALID_ARGS"
  | "OPS_UNAVAILABLE"
  | "UNAUTHENTICATED"
  | (string & {});

export class GatewayError extends Error {
  constructor(
    readonly code: GatewayErrorCode,
    readonly detail: string,
    readonly status?: number,
  ) {
    super(`${code}: ${detail}`);
    this.name = "GatewayError";
  }
}

/**
 * Hands out the bearer token for the next request. Called again with the token the gateway
 * just refused (`stale`), it may return a fresh one, and the request is tried once more.
 */
export type TokenSource = (stale?: string) => Promise<string>;

export type GatewayOptions = {
  baseUrl: string;
  token: TokenSource;
  fetch?: typeof fetch;
  /** Keeps each token's last catalog with its ETag, so a repeat listing costs a 304. */
  cache?: CatalogCache;
  timeoutMs?: number;
};

export type CallOptions = {
  /** The call keeps a change: without an answer, whether it was kept is not known. */
  writes?: boolean;
};

export type Gateway = {
  catalog(): Promise<Catalog>;
  operations(): Promise<GatewayOperation[]>;
  call(name: string, args: Record<string, unknown>, options?: CallOptions): Promise<unknown>;
};

const OperationSchema = z.object({
  name: z.string().min(1),
  toolName: z.string().min(1),
  command: z.array(z.string()).default([]),
  summary: z.string(),
  capability: z.string().default(""),
  risk: z.enum(["read", "low", "high"]),
  destructive: z.boolean().optional(),
  allowed: z.boolean(),
  requests: z.array(z.string()).default([]),
  input: z.record(z.string(), z.unknown()),
  uploads: z
    .array(
      z.object({
        arg: z.string().min(1),
        many: z.boolean(),
        kind: z.enum(["pdf", "image"]),
      }),
    )
    .optional(),
});

const CatalogSchema = z.object({
  actor: z.object({
    id: z.string(),
    name: z.string(),
    generation: z.string().default(""),
    level: z.string(),
  }),
  operations: z.array(z.unknown()),
});

const ErrorBodySchema = z.object({
  error: z.object({ code: z.string().min(1), detail: z.string().default("") }),
});

/** The code a bare HTTP status stands for, when the body does not say. */
function codeForStatus(status: number): GatewayErrorCode {
  switch (status) {
    case 400:
      return "OPS_INVALID_ARGS";
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "OPS_FORBIDDEN";
    case 404:
      return "OPS_NOT_FOUND";
    case 409:
      return "OPS_AMBIGUOUS";
    default:
      return "OPS_UNAVAILABLE";
  }
}

/** Why a request that never reached aiku.kr failed; any other failure may have come after it did. */
const NEVER_SENT = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/** `fetch` says only "fetch failed"; the reason is the code of its cause. */
const neverSent = (error: unknown) =>
  NEVER_SENT.has((error as { cause?: { code?: string } } | null)?.cause?.code ?? "");

/** The request was sent and no answer of the gateway's own came back. */
function unanswered(problem: string, writes: boolean, status?: number): GatewayError {
  const next = writes
    ? "변경이 이미 저장되었을 수 있습니다. 다시 실행하기 전에 조회 도구 또는 history_list로 저장 여부를 확인하세요."
    : "잠시 후 다시 시도하세요.";
  return new GatewayError("OPS_UNAVAILABLE", `${problem} ${next}`, status);
}

async function errorFrom(response: Response, writes = false): Promise<GatewayError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const parsed = ErrorBodySchema.safeParse(body);
  // Not the gateway's words but those of what stands before it, which gave up waiting (504).
  if (!parsed.success && response.status >= 500 && writes) {
    return unanswered(
      `aiku.kr이 오류를 반환했습니다 (HTTP ${response.status}).`,
      writes,
      response.status,
    );
  }
  // A 401 is about the token whatever the body says.
  const code =
    response.status === 401
      ? "UNAUTHENTICATED"
      : parsed.success
        ? parsed.data.error.code
        : codeForStatus(response.status);
  const detail = parsed.success
    ? parsed.data.error.detail
    : response.status === 401
      ? "aiku.kr 로그인이 필요합니다."
      : `aiku.kr이 오류를 반환했습니다 (HTTP ${response.status}).`;
  return new GatewayError(code, detail, response.status);
}

/** A catalog keyed by a hash of the token it was fetched with; the least recently used goes first. */
export class CatalogCache {
  private readonly entries = new Map<string, { etag: string; catalog: Catalog }>();

  constructor(private readonly max = 100) {}

  static key(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  get(token: string): { etag: string; catalog: Catalog } | undefined {
    const key = CatalogCache.key(token);
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
    }
    return entry;
  }

  set(token: string, etag: string, catalog: Catalog): void {
    const key = CatalogCache.key(token);
    this.entries.delete(key);
    this.entries.set(key, { etag, catalog });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

function parseCatalog(body: unknown): Catalog {
  const parsed = CatalogSchema.safeParse(body);
  if (!parsed.success) {
    throw new GatewayError(
      "OPS_UNAVAILABLE",
      "aiku.kr이 유효하지 않은 형식의 연산 목록을 반환했습니다.",
    );
  }
  // An operation this server cannot read is left out rather than failing the whole list.
  const operations = parsed.data.operations.flatMap((op) => {
    const one = OperationSchema.safeParse(op);
    return one.success ? [one.data] : [];
  });
  return { actor: parsed.data.actor, operations };
}

export function createGateway({
  baseUrl,
  token,
  fetch: fetchImpl = fetch,
  cache,
  timeoutMs = 20_000,
}: GatewayOptions): Gateway {
  const base = baseUrl.replace(/\/+$/, "");

  /** One request with the current token, and once more with a fresh one if it was refused. */
  async function send(
    path: string,
    init: (bearer: string) => RequestInit,
    writes = false,
  ): Promise<{ response: Response; bearer: string }> {
    let bearer = await token();
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetchImpl(`${base}${path}`, {
          ...init(bearer),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (!neverSent(error)) throw unanswered("aiku.kr의 응답을 받지 못했습니다.", writes);
        throw new GatewayError(
          "OPS_UNAVAILABLE",
          "aiku.kr에 연결할 수 없습니다. 잠시 후 다시 시도하세요.",
        );
      }
      if (response.status === 401 && attempt === 0) {
        const fresh = await token(bearer);
        if (fresh !== bearer) {
          bearer = fresh;
          continue;
        }
      }
      return { response, bearer };
    }
  }

  async function catalog(): Promise<Catalog> {
    let cached: { etag: string; catalog: Catalog } | undefined;
    const { response, bearer } = await send("/api/ops", (bearer) => {
      cached = cache?.get(bearer);
      return {
        headers: {
          authorization: `Bearer ${bearer}`,
          accept: "application/json",
          ...(cached ? { "if-none-match": cached.etag } : {}),
        },
      };
    });
    if (response.status === 304 && cached) return cached.catalog;
    if (!response.ok) throw await errorFrom(response);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new GatewayError("OPS_UNAVAILABLE", "aiku.kr의 연산 목록을 해석할 수 없습니다.");
    }
    const result = parseCatalog(body);
    const etag = response.headers.get("etag");
    if (cache && etag) cache.set(bearer, etag, result);
    return result;
  }

  return {
    catalog,
    async operations() {
      return (await catalog()).operations;
    },
    async call(name, args, { writes = false } = {}) {
      const { response } = await send(
        `/api/ops/${encodeURIComponent(name)}`,
        (bearer) => ({
          method: "POST",
          headers: {
            authorization: `Bearer ${bearer}`,
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify(args),
        }),
        writes,
      );
      if (!response.ok) throw await errorFrom(response, writes);
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw unanswered("aiku.kr의 응답을 해석할 수 없습니다.", writes);
      }
      return (body as { result?: unknown } | null)?.result ?? null;
    },
  };
}

/** Any failure as a gateway error: unexpected ones count as the gateway being unavailable. */
export function toGatewayError(error: unknown): GatewayError {
  if (error instanceof GatewayError) return error;
  return new GatewayError("OPS_UNAVAILABLE", "aiku.kr과의 통신 중 오류가 발생했습니다.");
}
