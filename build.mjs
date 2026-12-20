// Builds two things:
// - dist/stdio.mjs, the local server an MCP client starts (`node dist/stdio.mjs`);
// - .vercel/output, a Vercel Build Output API tree: the function at /mcp, the protected
//   resource metadata at /.well-known/oauth-protected-resource (and its /mcp suffixed form),
//   and a short page at /.
import { mkdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

// Some bundled dependencies still call require(); give the ESM bundle a real one.
const banner = {
  js: "import { createRequire as __aikuCreateRequire } from 'node:module'; const require = __aikuCreateRequire(import.meta.url);",
};
const common = { bundle: true, platform: "node", target: "node24", format: "esm", banner };

await rm("dist", { recursive: true, force: true });
await build({ ...common, entryPoints: ["src/stdio.ts"], outfile: "dist/stdio.mjs" });

const output = ".vercel/output";
await rm(output, { recursive: true, force: true });

async function vercelFunction(name, entry) {
  const fn = `${output}/functions/${name}.func`;
  await build({ ...common, entryPoints: [entry], outfile: `${fn}/index.mjs` });
  await writeFile(
    `${fn}/.vc-config.json`,
    JSON.stringify(
      {
        runtime: "nodejs24.x",
        handler: "index.mjs",
        launcherType: "Nodejs",
        shouldAddHelpers: false,
        maxDuration: 30,
      },
      null,
      2,
    ),
  );
}

await vercelFunction("mcp", "src/vercel.ts");
await vercelFunction("oauth-protected-resource", "src/vercel-metadata.ts");

await mkdir(`${output}/static`, { recursive: true });
await writeFile(
  `${output}/static/index.html`,
  `<!doctype html><html lang="ko"><meta charset="utf-8"><title>AIKU MCP</title>
<p>AIKU MCP 서버입니다. MCP 클라이언트에서 <code>https://mcp.aiku.kr/mcp</code>로 연결하고, aiku.kr에서 로그인하세요.</p></html>\n`,
);
await writeFile(
  `${output}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [
        // RFC 9728: the metadata at the root well-known path and at the one suffixed with /mcp.
        {
          src: "^/\\.well-known/oauth-protected-resource(?:/mcp)?/?$",
          dest: "/oauth-protected-resource",
        },
      ],
    },
    null,
    2,
  ),
);
