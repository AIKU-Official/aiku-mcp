// The Streamable HTTP endpoint (https://mcp.aiku.kr/mcp), an OAuth 2.1 protected resource.
//
// aiku.kr is the authorization server: an MCP client that gets a 401 here reads the protected
// resource metadata, signs the member in on aiku.kr, and comes back with a bearer token. This
// server keeps no state and holds no secrets: it passes the token to the gateway on aiku.kr,
// which checks it on every request, and the database decides what the member may do.
import type { IncomingMessage, ServerResponse } from "node:http";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { aikuUrl } from "./config";
import { CatalogCache, createGateway, GatewayError, type GatewayOperation } from "./gateway";
import {
  CORS_HEADERS,
  handleProtectedResourceMetadata,
  PREFLIGHT_HEADERS,
  sendJson,
  wwwAuthenticate,
  type HttpOptions,
} from "./metadata";
import { createServer, type OperationSource } from "./server";

export type { HttpOptions } from "./metadata";
export { protectedResourceMetadata, wwwAuthenticate } from "./metadata";

const MAX_BODY_BYTES = 1024 * 1024;

// Catalogs stay in a warm function's memory only with their ETag: every use still asks the
// gateway (If-None-Match), which checks the token first, so a revoked token gets nothing.
const sharedCache = new CatalogCache();

function jsonRpcError(
  res: ServerResponse,
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
): void {
  sendJson(res, status, { jsonrpc: "2.0", error: { code, message }, id: null }, headers);
}

function unauthorized(res: ServerResponse, options: HttpOptions): void {
  jsonRpcError(res, 401, -32001, "aiku.kr 로그인이 필요합니다.", {
    "www-authenticate": wwwAuthenticate(options),
  });
}

function bearerToken(req: IncomingMessage): string | undefined {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? "");
  return match?.[1];
}

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function webHeaders(req: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  return headers;
}

/**
 * `/mcp`. Stateless: every POST gets a fresh server and transport, so it runs on serverless
 * functions without sessions. A request without a token, or with one the gateway refuses,
 * gets a 401 that points the client to the sign-in.
 */
export async function handleMcpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: HttpOptions = {},
): Promise<void> {
  if (req.method === "OPTIONS") {
    res.writeHead(204, PREFLIGHT_HEADERS).end();
    return;
  }
  if (req.method !== "POST") {
    jsonRpcError(res, 405, -32000, "Method not allowed.", { allow: "POST" });
    return;
  }
  const token = bearerToken(req);
  if (!token) {
    unauthorized(res, options);
    return;
  }
  const raw = await readBody(req);
  if (raw === undefined) {
    jsonRpcError(res, 413, -32600, "요청이 너무 큽니다.");
    return;
  }
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(raw);
  } catch {
    jsonRpcError(res, 400, -32700, "Parse error.");
    return;
  }

  // Set when the gateway refuses the token, so the client is sent to sign in again.
  let refused = false;
  const watch = (error: unknown): never => {
    if (error instanceof GatewayError && error.code === "UNAUTHENTICATED") refused = true;
    throw error;
  };
  const gateway = createGateway({
    baseUrl: options.aikuUrl ?? aikuUrl(),
    token: async () => token,
    fetch: options.fetch,
    cache: options.cache ?? sharedCache,
  });
  let operations: Promise<GatewayOperation[]> | undefined;
  const source: OperationSource = {
    operations: () => (operations ??= gateway.operations()).catch(watch),
    call: (name, args, options) => gateway.call(name, args, options).catch(watch),
  };

  const server = createServer({ source });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const url = new URL(req.url ?? "/mcp", `http://${req.headers.host ?? "localhost"}`);
    const response = await transport.handleRequest(
      new Request(url, { method: "POST", headers: webHeaders(req) }),
      { parsedBody },
    );
    if (refused) {
      unauthorized(res, options);
      return;
    }
    const headers: Record<string, string> = { ...CORS_HEADERS };
    response.headers.forEach((value, name) => {
      headers[name] = value;
    });
    res.writeHead(response.status, headers);
    res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
  } catch {
    if (!res.headersSent) jsonRpcError(res, 500, -32603, "Internal server error.");
    else res.end();
  } finally {
    void transport.close();
    void server.close();
  }
}

/** Routes this server's paths; used when it runs as one Node process (`pnpm dev:http`, tests). */
export async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  options: HttpOptions = {},
): Promise<void> {
  const path = new URL(req.url ?? "/", "http://localhost").pathname.replace(/\/+$/, "");
  if (path === "/mcp") return handleMcpRequest(req, res, options);
  if (
    path === "/.well-known/oauth-protected-resource" ||
    path === "/.well-known/oauth-protected-resource/mcp"
  ) {
    return handleProtectedResourceMetadata(req, res, options);
  }
  res.writeHead(404).end();
}
