// Local mode: an MCP client starts this process and talks to it over stdin and stdout.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server";

const server = createServer();
await server.connect(new StdioServerTransport());
