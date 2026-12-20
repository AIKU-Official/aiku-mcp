// Local mode: an MCP client starts this process and talks to it over stdin and stdout.
// With AIKU_AGENT_DB_URL and AIKU_ACTOR (from the environment or aiku-page's
// .env.agent.local) it offers the catalog's operations on the local stack, acting as
// that member; without them, only ping.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { catalog, toOpError } from "@aiku/core";
import { createPostgresRunner, readAgentEnv, type Runner } from "@aiku/core/postgres";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server";

const env = readAgentEnv(process.cwd(), dirname(fileURLToPath(import.meta.url)));
let run: Runner | undefined;
if (env.url && env.actor) {
  try {
    run = createPostgresRunner({ url: env.url, actor: env.actor });
  } catch (error) {
    console.error(`aiku-mcp: ${toOpError(error).message} ping만 제공합니다.`);
  }
} else {
  console.error("aiku-mcp: AIKU_AGENT_DB_URL과 AIKU_ACTOR가 없어 ping만 제공합니다.");
}

const server = createServer({ ops: catalog, run });
server.server.onclose = () => void run?.close();
await server.connect(new StdioServerTransport());
