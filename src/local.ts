// What the stdio server offers on this computer: the gateway's operations for the member who
// ran `aiku login`, or only `ping` (with the reason on stderr) when nobody has.
import { sameBaseUrl } from "./config";
import { credentialTokens, LOGIN_HINT, readCredentials } from "./credentials";
import { CatalogCache, createGateway, GatewayError } from "./gateway";
import type { OperationSource } from "./server";

/** The gateway's reason for a refused sign-in, ending with how to sign in again. */
function withLoginHint(detail: string): string {
  return detail.includes("aiku login") ? detail : `${detail} ${LOGIN_HINT}`.trim();
}

export type LocalSourceOptions = {
  /** The credentials file (`credentialsPath()`). */
  path: string;
  env?: Record<string, string | undefined>;
  fetch?: typeof fetch;
  now?: () => number;
  /** Where messages for the person go: stderr, since stdout carries the protocol. */
  log?: (message: string) => void;
};

/** The source for the signed-in member, or undefined (only `ping`) when there is no sign-in. */
export async function localSource({
  path,
  env = process.env,
  fetch: fetchImpl = fetch,
  now,
  log = (message) => console.error(message),
}: LocalSourceOptions): Promise<OperationSource | undefined> {
  const credentials = await readCredentials(path);
  if (!credentials) {
    log(
      `aiku-mcp: 자격 증명이 없어 ping만 제공합니다. ${LOGIN_HINT} 인증 후 MCP 클라이언트를 재시작해야 합니다.`,
    );
    return undefined;
  }
  // A token goes only to the server that issued it.
  const wanted = env.AIKU_URL?.trim();
  if (wanted && !sameBaseUrl(wanted, credentials.base_url)) {
    log(
      `aiku-mcp: AIKU_URL(${wanted})이 자격 증명의 주소(${credentials.base_url})와 일치하지 않아 ping만 제공합니다. ` +
        `같은 AIKU_URL로 \`aiku login\`을 다시 실행하세요.`,
    );
    return undefined;
  }

  const gateway = createGateway({
    baseUrl: credentials.base_url,
    token: credentialTokens({ path, fetch: fetchImpl, now }),
    fetch: fetchImpl,
    cache: new CatalogCache(4),
  });
  const who = credentials.member?.name ? `${credentials.member.name} 계정으로 ` : "";
  log(`aiku-mcp: ${who}${credentials.base_url}에 연결합니다.`);

  // A refused sign-in is said on stderr too, since the client may show only ping for it.
  const explain = (error: unknown): never => {
    if (error instanceof GatewayError && error.code === "UNAUTHENTICATED") {
      const detail = withLoginHint(error.detail);
      log(`aiku-mcp: ${detail}`);
      throw new GatewayError(error.code, detail, error.status);
    }
    throw error;
  };
  return {
    operations: () => gateway.operations().catch(explain),
    call: (name, args, options) => gateway.call(name, args, options).catch(explain),
  };
}
