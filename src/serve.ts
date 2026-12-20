// Runs the HTTP endpoint on this machine: `pnpm dev:http`, then connect to http://localhost:3333/mcp.
import { createServer } from "node:http";
import { handleMcpRequest } from "./http";

const port = Number(process.env.PORT ?? 3333);
createServer((req, res) => {
  if (new URL(req.url ?? "/", "http://localhost").pathname !== "/mcp") {
    res.writeHead(404).end();
    return;
  }
  void handleMcpRequest(req, res);
}).listen(port, () => {
  console.error(`aiku-mcp: http://localhost:${port}/mcp`);
});
