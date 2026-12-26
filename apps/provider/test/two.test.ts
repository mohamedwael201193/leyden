import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { door, settingsOf } from "../src/two.ts";

const open: Server[] = [];
afterEach(() => {
  for (const s of open.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
});
async function listen(server: Server): Promise<string> {
  open.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return String((server.address() as AddressInfo).port);
}

test("the second provider has its own account and nothing of the first one's node", () => {
  const env = {
    PORT: "10000", TRUST_PROXY: "1", PUBLIC_URL: "https://p.example/", PROVIDER_SECRET: "S1", LN_SEED: "seed", LN_BIN: "node", LN_TOKEN: "t",
    JAR_CONTRACT: "C1", DATABASE_URL: "a", SECOND_PATH: "/light/", SECOND_PROVIDER_SECRET: "S2", SECOND_LIGHTNING_WALLET: "ecash", SECOND_DATABASE_URL: "b",
  };
  const { path, first, second } = settingsOf(env);
  expect(path).toBe("/light");
  expect(first).toMatchObject({ PROVIDER_SECRET: "S1", LN_SEED: "seed", PORT: "8791", HOST: "127.0.0.1", TRUST_PROXY: "2", PUBLIC_URL: "https://p.example/" });
  expect(Object.keys(first).some((k) => k.startsWith("SECOND_"))).toBe(false);
  expect(second).toEqual({
    PORT: "8792", HOST: "127.0.0.1", TRUST_PROXY: "2", PUBLIC_URL: "https://p.example/light", PROVIDER_SECRET: "S2",
    JAR_CONTRACT: "C1", DATABASE_URL: "b", LIGHTNING_WALLET: "ecash",
  });
  expect(() => settingsOf({ ...env, SECOND_PROVIDER_SECRET: "S1" })).toThrow(/account of its own/);
  expect(() => settingsOf({ PROVIDER_SECRET: "S1" })).toThrow(/account of its own/);
});

test("the door sends each request to the right program, streams included, and says who asked", async () => {
  const seen: string[] = [];
  const program = (name: string): Server =>
    createServer((req, res) => {
      seen.push(`${name} ${req.method ?? ""} ${req.url ?? ""} ${String(req.headers["x-forwarded-for"])}`);
      if (req.url === "/stream") {
        res.write("data: one\n\n");
        return;
      }
      let body = "";
      req.on("data", (c: Buffer) => (body += c.toString()));
      req.on("end", () => res.end(`${name}:${body}`));
    });
  const ports: [string, string] = [await listen(program("first")), await listen(program("second"))];
  const base = `http://127.0.0.1:${await listen(createServer(door("/light", ports)))}`;
  expect(await (await fetch(`${base}/api/status`, { headers: { "x-forwarded-for": "9.9.9.9" } })).text()).toBe("first:");
  expect(await (await fetch(`${base}/light/api/quote`, { method: "POST", body: "bill" })).text()).toBe("second:bill");
  expect(await (await fetch(`${base}/light`)).text()).toBe("second:");
  expect(await (await fetch(`${base}/lightning`)).text()).toBe("first:");
  expect(seen.map((s) => s.replace("::ffff:", ""))).toEqual([
    "first GET /api/status 9.9.9.9, 127.0.0.1", "second POST /api/quote 127.0.0.1", "second GET / 127.0.0.1", "first GET /lightning 127.0.0.1",
  ]);
  // A stream arrives while it is still open.
  const stream = await fetch(`${base}/light/stream`);
  const first = (await stream.body?.getReader().read()) as { value?: Uint8Array } | undefined;
  expect(Buffer.from(first?.value ?? []).toString()).toBe("data: one\n\n");
});

test("a program that is not there yet is a clear answer and no crash", async () => {
  const base = `http://127.0.0.1:${await listen(createServer(door("/light", ["1", "1"])))}`;
  const answer = await fetch(`${base}/api/status`);
  expect(answer.status).toBe(502);
  expect(await answer.json()).toMatchObject({ error: "not_ready" });
});
