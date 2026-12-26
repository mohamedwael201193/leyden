// Opens every page of the finished build like a visitor, before it goes live. A page can work in development and still
// stop in the finished files, for example when two of them wait for each other.
//   node scripts/open-build.mjs                       the build in dist
//   node scripts/open-build.mjs https://example.com   a site that is live
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

let base = process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url));
let server;
if (!base.startsWith("http")) {
  // A folder with a finished build: hand its files out as the real host does.
  const { createServer } = await import("node:http");
  const { existsSync, readFileSync, statSync } = await import("node:fs");
  const { extname, join } = await import("node:path");
  const root = base;
  const kinds = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".wasm": "application/wasm" };
  server = createServer((q, r) => {
    const f = join(root, decodeURIComponent(new URL(q.url, "http://x").pathname));
    const file = existsSync(f) && statSync(f).isFile() ? f : join(root, "index.html");
    r.writeHead(200, { "content-type": kinds[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
}
const b = await chromium.launch();
let bad = 0;
await Promise.all(["/", "/app", "/app/receive", "/app/shop", "/app/payments", "/app/provider", "/app/proof", "/app/allowance", "/app/spend"].map(async (path) => {
  const p = await b.newPage();
  const seen = [];
  p.on("pageerror", (e) => seen.push(e.message));
  await p.goto(base + path);
  await p.waitForTimeout(3500);
  const text = await p.locator("body").innerText();
  if (seen.length || /Unexpected Application Error/.test(text) || text.length < 60) { bad++; console.log("BROKEN", path, seen[0] ?? text.slice(0, 120)); }
}));
await b.close();
server?.close();
console.log(bad ? `${bad} pages are broken` : "every page opens");
process.exit(bad ? 1 : 0);
