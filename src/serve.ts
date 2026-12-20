// Runs the HTTP endpoint on this machine: `pnpm dev:http`, then connect to http://localhost:3333/mcp.
// AIKU_URL points it at a gateway (e.g. http://localhost:3000); AIKU_MCP_URL defaults to this address.
import { createServer } from "node:http";
import { handleHttpRequest } from "./http";

const port = Number(process.env.PORT ?? 3333);
process.env.AIKU_MCP_URL ??= `http://localhost:${port}/mcp`;
createServer((req, res) => void handleHttpRequest(req, res)).listen(port, () => {
  console.error(`aiku-mcp: http://localhost:${port}/mcp`);
});
