// The sign-in that `aiku login` keeps on this computer, shared by the CLI and the stdio server:
// `credentials.json` in its config directory, mode 0600. The access token is refreshed with the
// refresh grant when under a minute remains, and the file is rewritten atomically.
import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { GatewayError, type TokenSource } from "./gateway";

export type Credentials = {
  base_url: string;
  access_token: string;
  refresh_token: string;
  /** RFC 3339. */
  expires_at: string;
  member?: { id: string; name: string; level: string };
  [key: string]: unknown;
};

/** The client id `aiku login` signs in with; its tokens are refreshed under the same id. */
export const CLI_CLIENT_ID = "aiku-cli";

/** Refresh when fewer than this many milliseconds remain. */
export const REFRESH_MARGIN_MS = 60_000;

export const LOGIN_HINT = "터미널에서 `aiku login`을 실행하세요.";

/**
 * Where the CLI keeps its files: `aiku` in the OS config directory (Application Support on
 * macOS, XDG on Linux, %APPDATA% on Windows), or the whole path AIKU_CONFIG_DIR gives.
 */
export function configDir({
  platform = process.platform,
  env = process.env,
  home = homedir(),
}: {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  home?: string;
} = {}): string {
  if (env.AIKU_CONFIG_DIR) return env.AIKU_CONFIG_DIR;
  if (platform === "darwin") return join(home, "Library", "Application Support", "aiku");
  if (platform === "win32") return join(env.APPDATA || join(home, "AppData", "Roaming"), "aiku");
  return join(env.XDG_CONFIG_HOME || join(home, ".config"), "aiku");
}

export function credentialsPath(dir: string = configDir()): string {
  return join(dir, "credentials.json");
}

function isCredentials(value: unknown): value is Credentials {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.base_url === "string" &&
    typeof v.access_token === "string" &&
    typeof v.refresh_token === "string" &&
    typeof v.expires_at === "string"
  );
}

/** The saved sign-in, or null when there is none. A file that cannot be read counts as none. */
export async function readCredentials(path: string): Promise<Credentials | null> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return null;
  }
  try {
    const value: unknown = JSON.parse(text);
    return isCredentials(value) ? value : null;
  } catch {
    return null;
  }
}

/** Writes the file whole or not at all: a temporary file beside it, then a rename. */
export async function writeCredentials(path: string, credentials: Credentials): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
    await chmod(temp, 0o600);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

function expiresInMs(credentials: Credentials, now: number): number {
  const at = Date.parse(credentials.expires_at);
  return Number.isNaN(at) ? -Infinity : at - now;
}

/**
 * How long one refresh may take. It is tried twice, and both must fit in the 30 seconds in
 * which aiku.kr still takes a refresh token it has already exchanged.
 */
const TOKEN_TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = 500;

/** Whether the server could not decide. Only its refusal (400 or 401) ends the sign-in. */
const isTemporary = (status: number) => status >= 402;

export type CredentialTokensOptions = {
  path: string;
  fetch?: typeof fetch;
  now?: () => number;
  clientId?: string;
};

/**
 * Hands out the saved access token, refreshing it first when it is about to expire or the
 * gateway has just refused it. The file is read every time, so a new `aiku login` takes effect
 * without restarting the MCP client.
 */
export function credentialTokens({
  path,
  fetch: fetchImpl = fetch,
  now = Date.now,
  clientId = CLI_CLIENT_ID,
}: CredentialTokensOptions): TokenSource {
  let refreshing: Promise<string> | undefined;

  const requestTokens = (credentials: Credentials) =>
    fetchImpl(`${credentials.base_url.replace(/\/+$/, "")}/api/oauth/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: credentials.refresh_token,
        client_id: clientId,
      }),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });

  async function refresh(credentials: Credentials): Promise<string> {
    let response: Response;
    try {
      const first = await requestTokens(credentials).catch(() => null);
      if (first && !isTemporary(first.status)) {
        response = first;
      } else {
        await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
        response = await requestTokens(credentials);
      }
    } catch {
      // Offline: the old token may still have a few seconds; let the gateway judge it.
      if (expiresInMs(credentials, now()) > 0) return credentials.access_token;
      throw new GatewayError(
        "OPS_UNAVAILABLE",
        "aiku.kr에 연결할 수 없어 토큰을 갱신하지 못했습니다.",
      );
    }
    if (!response.ok) {
      // Refresh tokens rotate: if the CLI refreshed at the same moment, its new token is in the file.
      const latest = await readCredentials(path);
      if (
        latest &&
        latest.refresh_token !== credentials.refresh_token &&
        expiresInMs(latest, now()) > REFRESH_MARGIN_MS
      ) {
        return latest.access_token;
      }
      const temporary = isTemporary(response.status);
      if (temporary && expiresInMs(credentials, now()) > 0) return credentials.access_token;
      throw new GatewayError(
        temporary ? "OPS_UNAVAILABLE" : "UNAUTHENTICATED",
        temporary
          ? "aiku.kr에서 토큰을 갱신하지 못했습니다. 잠시 후 다시 시도하세요."
          : `로그인이 만료되었습니다. ${LOGIN_HINT}`,
        response.status,
      );
    }
    const body = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    } | null;
    if (typeof body?.access_token !== "string") {
      throw new GatewayError(
        "OPS_UNAVAILABLE",
        "aiku.kr이 유효하지 않은 인증 응답을 반환했습니다.",
      );
    }
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 3600;
    const next: Credentials = {
      ...credentials,
      access_token: body.access_token,
      refresh_token:
        typeof body.refresh_token === "string" ? body.refresh_token : credentials.refresh_token,
      expires_at: new Date(now() + expiresIn * 1000).toISOString(),
    };
    await writeCredentials(path, next);
    return next.access_token;
  }

  return async (stale) => {
    const credentials = await readCredentials(path);
    if (!credentials) {
      throw new GatewayError("UNAUTHENTICATED", `자격 증명이 없습니다. ${LOGIN_HINT}`);
    }
    const fresh = expiresInMs(credentials, now()) >= REFRESH_MARGIN_MS;
    // Someone else (the CLI, or another call) already replaced the refused token.
    if (stale !== undefined && stale !== credentials.access_token && fresh) {
      return credentials.access_token;
    }
    if (fresh && stale === undefined) return credentials.access_token;
    refreshing ??= refresh(credentials).finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  };
}
