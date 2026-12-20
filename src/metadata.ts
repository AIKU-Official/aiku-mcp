// The protected resource metadata (RFC 9728) that tells an MCP client where to sign in.
// Kept apart from the MCP server so its Vercel function stays small.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { OAuthProtectedResourceMetadata } from "@modelcontextprotocol/sdk/shared/auth.js";
import { aikuUrl, mcpUrl } from "./config";
import type { CatalogCache } from "./gateway";

export type HttpOptions = {
  /** The gateway's base URL. Default: `AIKU_URL`, or https://aiku.kr. */
  aikuUrl?: string;
  /** This server's public `/mcp` URL. Default: `AIKU_MCP_URL`, or https://mcp.aiku.kr/mcp. */
  mcpUrl?: string;
  fetch?: typeof fetch;
  cache?: CatalogCache;
};

export const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "www-authenticate, mcp-session-id, mcp-protocol-version",
};

export const PREFLIGHT_HEADERS = {
  ...CORS_HEADERS,
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers":
    "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
  "access-control-max-age": "86400",
};

/** The protected resource metadata (RFC 9728) for this server. */
export function protectedResourceMetadata(
  options: HttpOptions = {},
): OAuthProtectedResourceMetadata {
  return {
    resource: options.mcpUrl ?? mcpUrl(),
    authorization_servers: [options.aikuUrl ?? aikuUrl()],
    scopes_supported: ["ops"],
    bearer_methods_supported: ["header"],
    resource_name: "AIKU",
  };
}

/** Where a client finds the metadata: the root well-known path on this server's origin. */
export function resourceMetadataUrl(options: HttpOptions = {}): string {
  return new URL("/.well-known/oauth-protected-resource", options.mcpUrl ?? mcpUrl()).href;
}

export function wwwAuthenticate(options: HttpOptions = {}): string {
  return `Bearer realm="aiku", resource_metadata="${resourceMetadataUrl(options)}"`;
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { ...CORS_HEADERS, "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

/** `/.well-known/oauth-protected-resource` and its `/mcp` suffixed form. */
export function handleProtectedResourceMetadata(
  req: IncomingMessage,
  res: ServerResponse,
  options: HttpOptions = {},
): void {
  if (req.method === "OPTIONS") {
    res.writeHead(204, PREFLIGHT_HEADERS).end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { ...CORS_HEADERS, allow: "GET" }).end();
    return;
  }
  sendJson(res, 200, protectedResourceMetadata(options), {
    "cache-control": "public, max-age=3600",
  });
}
