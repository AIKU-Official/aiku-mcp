// Where the gateway and this server live. Both are read from the environment at run time.

/** AIKU's site, which runs the gateway (`/api/ops`) and the sign-in (`/api/oauth`). */
export const DEFAULT_AIKU_URL = "https://aiku.kr";

/** This server's own public address: the OAuth protected resource that clients sign in for. */
export const DEFAULT_MCP_URL = "https://mcp.aiku.kr/mcp";

type Env = Record<string, string | undefined>;

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** The gateway's base URL: `AIKU_URL`, or https://aiku.kr. */
export function aikuUrl(env: Env = process.env): string {
  return trimSlash(env.AIKU_URL?.trim() || DEFAULT_AIKU_URL);
}

/** This server's public `/mcp` URL: `AIKU_MCP_URL`, or https://mcp.aiku.kr/mcp. */
export function mcpUrl(env: Env = process.env): string {
  return trimSlash(env.AIKU_MCP_URL?.trim() || DEFAULT_MCP_URL);
}

/** Two base URLs name the same server when they differ only by a trailing slash. */
export function sameBaseUrl(a: string, b: string): boolean {
  return trimSlash(a) === trimSlash(b);
}
