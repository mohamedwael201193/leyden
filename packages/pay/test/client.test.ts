import { createServer } from "node:http";
import type { RequestListener, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { ProviderClient } from "../src/index.ts";
import type { Payment } from "../src/index.ts";

let server: Server | undefined;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

async function serve(handler: RequestListener): Promise<ProviderClient> {
  const s = createServer(handler);
  server = s;
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  return new ProviderClient(`http://127.0.0.1:${(s.address() as AddressInfo).port}/`);
}

const payment = (state: Payment["state"]): Payment => ({
  hash: "ab".repeat(32),
  state,
  sats: 1,
  stroops: "1000000",
  payer: null,
  memo: "naïve café",
  createdAt: 1,
  updatedAt: 2,
  steps: [],
  error: null,
});

test("follow survives a cut line, skips repeats and ends by itself", async () => {
  let visits = 0;
  const client = await serve((_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const say = (p: Payment): boolean => res.write(`data: ${JSON.stringify(p)}\n\n`);
    if (visits++ === 0) {
      say(payment("locked"));
      res.write(": still here\n\n");
      res.write("data: {\"half", () => { res.destroy(); });
    } else {
      say(payment("locked"));
      say(payment("claimed"));
    }
  });
  const seen: string[] = [];
  for await (const p of client.follow("ab".repeat(32))) seen.push(p.state);
  expect(seen).toEqual(["locked", "claimed"]);
  expect(visits).toBe(2);
});

test("errors carry the provider's code", async () => {
  const client = await serve((_, res) => {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "too_small", message: "Too small." }));
  });
  await expect(client.quote("lntbs1")).rejects.toMatchObject({ code: "too_small", status: 400 });
});

test("an answer of the wrong shape is refused", async () => {
  const client = await serve((_, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  await expect(client.status()).rejects.toMatchObject({ code: "bad_answer" });
});
