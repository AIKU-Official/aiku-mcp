// Local mode: an MCP client starts this process and talks to it over stdin and stdout.
// With the sign-in that `aiku login` saved, it offers that member's operations through the
// gateway on aiku.kr; without one, only ping.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { credentialsPath } from "./credentials";
import { localSource } from "./local";
import { createServer } from "./server";

const source = await localSource({ path: credentialsPath() });
await createServer({ source }).connect(new StdioServerTransport());
