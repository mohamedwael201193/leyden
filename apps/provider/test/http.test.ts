import { ProviderClient, QuoteSchema, StatusSchema } from "@leyden/pay";
import type { Payment } from "@leyden/pay";
import { Keypair } from "@stellar/stellar-sdk";
import type { FastifyInstance } from "fastify";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test } from "vitest";
import { readConfig } from "../src/config.ts";
import { HealthDesk } from "../src/health.ts";
import { buildHttp } from "../src/http.ts";
import type { NodeInfo } from "../src/node.ts";
import { PriceDesk } from "../src/price.ts";
import { Scanner } from "../src/scanner.ts";
import { Shop } from "../src/shop.ts";
import { Engine } from "../src/engine.ts";
import { makeWorld, sha } from "./fakes.ts";
import { makeReceiving } from "./receiving.ts";
import type { World } from "./fakes.ts";
import { shopNodeId, writeInvoice } from "./invoice.ts";

const JAR = "CAOQNMXES6T6AZJ7WZRT3IIPFR7QQDLBL2HRZVK22CKVE77NWKJRLN4E";
const PAYER = Keypair.random().publicKey();
let w: World;
let app: FastifyInstance;
let engine: Engine;
let xlm: number;
let canReceive: boolean;
let prices: [string, string];
let nodeInfo: Partial<NodeInfo>;
/** The demo customer of these tests: remembers what it was asked to pay. */
let asked: string[];

beforeEach(async () => {
  w = await makeWorld();
  [xlm, canReceive, prices, nodeInfo] = [100, true, ["48400.00", "48422.40"], {}];
  const config = readConfig({
    JAR_CONTRACT: JAR,
    PROVIDER_SECRET: Keypair.random().secret(),
    LN_TOKEN: "a-long-enough-test-token",
    ALLOWED_ORIGINS: "https://leyden.example",
  });
  const { clock, store, ledger, node } = w;
  const log = (): void => undefined;
  const get = (url: string | URL | Request): Promise<Response> =>
    Promise.resolve(
      Response.json(
        (url as string).includes("coinbase")
          ? { data: { amount: prices[0], currency: "USD" } }
          : { result: { XXBTZUSD: { c: [prices[1]] } } },
      ),
    );
  const priceDesk = new PriceDesk(clock, log, get);
  const info = node.info.bind(node);
  node.info = async () => ({ ...(await info()), ...nodeInfo });
  const purse = { xlm: () => Promise.resolve(xlm), canReceive: () => Promise.resolve(canReceive) };
  const health = new HealthDesk(node, purse, 5, clock, log);
  engine = new Engine({
    ...w.parts,
    config: { ...w.parts.config, provider: config.stellar.key.publicKey() },
  });
  const shop = new Shop(config, priceDesk, log);
  asked = [];
  const customer = {
    maxStroops: 20_000_000,
    sats: () => Promise.resolve(5000),
    pay: (invoice: string) => Promise.resolve(`https://mint.example/v1/melt/quote/bolt11/${asked.push(invoice)}`),
  };
  const { receiver } = makeReceiving(store, clock, { provider: config.stellar.key.publicKey(), token: config.stellar.token });
  app = await buildHttp({ config, store, ledger, node, engine, receiver, health, prices: priceDesk, shop, customer, house: null, tabs: null, richard: null, clock, log });
});
afterEach(() => app.close());

const post = async (url: string, payload: object): Promise<{ status: number; body: Record<string, unknown> }> => {
  const answer = await app.inject({ method: "POST", url, payload });
  return { status: answer.statusCode, body: answer.json() };
};
const invoice = (wish: object = {}): string => writeInvoice({ createdAt: w.clock.seconds(), ...wish });
const secret = "11".repeat(32);

async function quoteAndLock(url = "/api/quote"): Promise<{ id: string; hash: string }> {
  w.node.secrets.set(sha(secret), secret);
  const { status, body } = await post(url, { invoice: invoice({ hash: sha(secret) }) });
  expect(status).toBe(200);
  const quote = QuoteSchema.parse(body);
  w.ledger.lock(quote.hash, { payer: PAYER, payee: quote.provider, amount: BigInt(quote.stroops) });
  return quote;
}

test("a quote has every documented field and nothing else", async () => {
  const { status, body } = await post("/api/quote", { invoice: `lightning:${invoice().toUpperCase()}` });
  expect(status).toBe(200);
  expect(body).toMatchObject({
    sats: 8262, stroops: "40397308", feeStroops: "399974", usdPerBtc: "48411.20", acceptSeconds: 120, refundSeconds: 172_800,
    contract: JAR, memo: "Two flat whites", expiresAt: w.clock.seconds() + 60,
  });
  expect(Object.keys(body).sort()).toEqual([
    "acceptSeconds", "contract", "expiresAt", "feeStroops", "hash", "id", "memo", "provider", "refundSeconds", "sats", "stroops",
    "token", "usdPerBtc",
  ]);
});

test("invoices outside of the limits", async () => {
  const cases: [object, string][] = [
    [{ prefix: "lnbc" }, "wrong_network"],
    [{ msat: null }, "no_amount"],
    [{ msat: 200_000n }, "too_small"],
    [{ msat: 60_000_000n }, "too_large"],
    [{ expiry: 199 }, "expires_soon"],
    [{ blocks: 1008 }, "bad_invoice"],
  ];
  for (const [wish, code] of cases) {
    expect(await post("/api/quote", { invoice: invoice(wish) }), code).toMatchObject({ status: 400, body: { error: code } });
  }
  expect((await post("/api/quote", { invoice: `${invoice()}q` })).body.error).toBe("bad_invoice");
  expect((await post("/api/quote", {})).body.error).toBe("bad_request");
  expect((await post("/api/quote", { invoice: invoice({ expiry: 200 }) })).status).toBe(200);
});

test("the smallest and the largest payment are inside the limits", async () => {
  const at = async (msat: bigint): Promise<unknown> => (await post("/api/quote", { invoice: invoice({ msat }) })).body.error;
  // Fifty cents are 1022.6 sats with the fee inside, 25 dollars are 51129.6 sats.
  expect(await at(1_022_000n)).toBe("too_small");
  expect(await at(1_023_000n)).toBeUndefined();
  expect(await at(51_129_000n)).toBeUndefined();
  expect(await at(51_130_000n)).toBe("too_large");
});

test("a used invoice gets no second chance", async () => {
  // Dollars that somebody else has locked for a bill do not stop anybody from paying it.
  w.ledger.lock(sha(secret), { payer: `G${"X".repeat(55)}` });
  expect((await post("/api/quote", { invoice: invoice({ hash: sha(secret) }) })).status).toBe(200);
  const other = invoice({ hash: sha("22".repeat(32)) });
  w.node.finish(sha("22".repeat(32)), "failed");
  expect((await post("/api/quote", { invoice: other })).body.error).toBe("already_used");
  // A bill that is paid is not an error of the provider, and another provider would only pay it twice.
  w.node.finish(sha("44".repeat(32)), "succeeded");
  expect((await post("/api/quote", { invoice: invoice({ hash: sha("44".repeat(32)) }) })).body.error).toBe("already_paid");
  const third = invoice();
  expect((await post("/api/rehearsal", { invoice: third })).body.silent).toBe(true);
  expect((await post("/api/quote", { invoice: third })).status).toBe(200);
  expect((await post("/api/rehearsal", { invoice: third })).body.error).toBe("already_used");
});

test("no price while the bond is tied to other payments", async () => {
  w.ledger.bondRoom = 1000n;
  expect((await post("/api/quote", { invoice: invoice() })).body).toMatchObject({ error: "not_ready", message: expect.stringMatching(/bond/) as string });
});

test("the provider's own invoice is refused", async () => {
  nodeInfo = { node_id: shopNodeId() };
  expect((await post("/api/quote", { invoice: invoice() })).body.error).toBe("bad_invoice");
});

test("price sources that disagree stop the quotes", async () => {
  prices = ["48000", "49000"];
  expect(await post("/api/quote", { invoice: invoice() })).toMatchObject({ status: 503, body: { error: "price_disagrees" } });
  const status = StatusSchema.parse((await app.inject("/api/status")).json());
  expect(status).toMatchObject({ ready: false, price: null });
});

test("the status says in plain words what is missing", async () => {
  const status = async () => {
    w.clock.ms += 5000;
    return StatusSchema.parse((await app.inject("/api/status")).json());
  };
  expect(await status()).toMatchObject({
    network: "testnet", lightning: "mutinynet", ready: true, reason: null, canSendSats: 1_000_000, height: 100,
    totals: { paid: 0, returned: 0, stroops: "0", medianMs: null, received: 0, receivedStroops: "0" },
    demo: { sats: 5000, maxStroops: "20000000" },
  });
  nodeInfo = { synced_at: null };
  expect((await status()).reason).toMatch(/catching up/);
  nodeInfo = { channels: [{ usable: false }] };
  expect((await status()).reason).toMatch(/no open channel/);
  expect((await post("/api/quote", { invoice: invoice() })).body.error).toBe("not_ready");
  nodeInfo = {};
  xlm = 1;
  expect((await status()).reason).toMatch(/needs XLM/);
  [xlm, canReceive] = [100, false];
  expect((await status()).reason).toMatch(/cannot receive USDC/);
  w.node.down = true;
  expect(await status()).toMatchObject({ ready: false, reason: "The Lightning node is not running.", height: null });
});

test("a whole payment over HTTP, followed by the client", async () => {
  await app.listen({ host: "127.0.0.1", port: 0 });
  const client = new ProviderClient(`http://127.0.0.1:${(app.server.address() as AddressInfo).port}`);
  const quote = await quoteAndLock();
  expect((await client.payment(quote.hash)).state).toBe("quoted");
  const seen: Payment[] = [];
  const watching = (async () => {
    for await (const p of client.follow(quote.hash)) seen.push(p);
  })();
  expect((await client.pay(quote.id, PAYER)).payer).toBe(PAYER);
  await watching;
  expect(seen.at(-1)).toMatchObject({ state: "claimed", error: null });
  expect(seen.at(-1)?.steps.map((s) => s.name)).toEqual(["locked", "accepted", "shop_paid", "claimed"]);
  const [latest] = await client.latest();
  expect(latest?.hash).toBe(quote.hash);
  expect(latest && "payer" in latest).toBe(false);
  expect((await client.status()).totals.paid).toBe(1);
  await expect(client.payment("ab".repeat(32))).rejects.toMatchObject({ code: "not_found", status: 404 });
  await expect(client.pay(quote.id, Keypair.random().publicKey())).rejects.toMatchObject({ code: "wrong_payer" });
  await expect(client.pay("q_unknown", PAYER)).rejects.toMatchObject({ code: "unknown_quote" });
});

test("a second open payment is refused in words and sent back", async () => {
  w.node.result = "pending";
  const quote = await quoteAndLock();
  await post("/api/pay", { quote: quote.id, payer: PAYER });
  const next = QuoteSchema.parse((await post("/api/quote", { invoice: invoice() })).body);
  w.ledger.lock(next.hash, { payer: PAYER, payee: next.provider, amount: BigInt(next.stroops) });
  expect(await post("/api/pay", { quote: next.id, payer: PAYER })).toMatchObject({ status: 400, body: { error: "busy_payer" } });
  await engine.settled(next.hash);
  expect((await app.inject(`/api/payments/${next.hash}`)).json()).toMatchObject({ state: "returned" });
  w.node.finish(quote.hash, "succeeded");
  await engine.settled(quote.hash);
});

test("a pay call before the lock is visible is not an error", async () => {
  const { body } = await post("/api/quote", { invoice: invoice() });
  expect((await post("/api/pay", { quote: body.id, payer: PAYER })).body).toMatchObject({ state: "quoted", payer: null });
});

test("the scanner finds a lock that nobody told us about", async () => {
  const quote = await quoteAndLock();
  w.ledger.lock("ff".repeat(32));
  const { store, clock } = w;
  const feed = {
    newLocks: (cursor: string | null) => {
      const from = Number(cursor ?? 0);
      const locks = w.ledger.events.slice(from).filter((e) => e.event === "locked");
      return Promise.resolve({ locks, cursor: String(w.ledger.events.length), more: false });
    },
  };
  const scanner = new Scanner({ feed, store, engine, clock, log: () => undefined });
  await scanner.look();
  await engine.settled(quote.hash);
  expect(await store.payment(quote.hash)).toMatchObject({ state: "claimed", payer: PAYER });
  expect(await store.payment("ff".repeat(32))).toBeNull();
  await scanner.look();
  expect(w.node.sent.get(quote.hash)).toBe(1);
});

test("payments that another copy left behind are picked up", async () => {
  const quote = await quoteAndLock();
  const row = await w.store.quote(quote.id);
  if (!row) throw new Error("no quote");
  // The other copy saved the payment and stopped before its first step.
  const other = new Engine({ ...w.parts, config: { ...w.parts.config, provider: row.provider } });
  await other.stop(0);
  await other.begin(row, PAYER);
  expect(await w.store.unfinished()).toEqual([quote.hash]);
  const feed = { newLocks: () => Promise.resolve({ locks: [], cursor: "1", more: false }) };
  const scanner = new Scanner({ feed, store: w.store, engine, clock: w.clock, log: () => undefined });
  scanner.start();
  await expect.poll(async () => (await w.store.payment(quote.hash))?.state).toBe("claimed");
  await scanner.stop();
});

test("only known sites may call from a browser", async () => {
  const allowed = async (origin: string): Promise<unknown> =>
    (await app.inject({ url: "/healthz", headers: { origin } })).headers["access-control-allow-origin"];
  expect(await allowed("https://leyden.example")).toBe("https://leyden.example");
  expect(await allowed("http://localhost:5173")).toBe("http://localhost:5173");
  expect(await allowed("https://leyden.example.evil.com")).toBeUndefined();
  expect(await allowed("http://localhost.evil.com")).toBeUndefined();
});

test("quotes have a limit for each visitor", async () => {
  const codes: number[] = [];
  for (let i = 0; i < 21; i++) codes.push((await post("/api/quote", { invoice: "x" })).status);
  expect(codes.slice(0, 20).every((c) => c === 400)).toBe(true);
  expect(codes[20]).toBe(429);
  expect((await post("/api/quote", { invoice: "x" })).body.error).toBe("too_many_requests");
});

test("receiving: an offer for the receiver's hash, then its receipt", async () => {
  const hash = sha("22".repeat(32));
  const payee = Keypair.random().publicKey();
  const { status, body } = await post("/api/receive", { hash, stroops: "100000000", payee });
  expect(status).toBe(200);
  expect(body).toMatchObject({ hash, sats: 20_868, stroops: "100000000", payee, windowSeconds: 300 });
  const receipt = await app.inject({ method: "GET", url: `/api/receive/${hash}` });
  expect(receipt.json()).toMatchObject({ hash, state: "invoiced", payee, takeBy: null });
  expect((await post("/api/receive", { hash, stroops: "100000000", payee })).body).toMatchObject({ error: "already_used" });
  expect((await post("/api/receive", { hash: "zz", stroops: "1", payee })).status).toBe(400);
});

test("the demo customer pays a small open code of ours, and nothing else", async () => {
  const payee = Keypair.random().publicKey();
  const small = "ab".repeat(32);
  expect((await post("/api/demo/pay", { hash: small })).status).toBe(404);
  const { body } = await post("/api/receive", { hash: small, stroops: "10000000", payee });
  expect(await post("/api/demo/pay", { hash: small })).toEqual({ status: 200, body: { check: "https://mint.example/v1/melt/quote/bolt11/1" } });
  expect(asked).toEqual([body.invoice]);

  const large = "cd".repeat(32);
  await post("/api/receive", { hash: large, stroops: "50000000", payee: Keypair.random().publicKey() });
  expect((await post("/api/demo/pay", { hash: large })).body).toMatchObject({ error: "too_large" });
  expect(asked).toHaveLength(1);
});

test("a provider without tabs says so, and with them only the key of a tab may look at it", async () => {
  const tab = "ab".repeat(32);
  const look = { tab, at: w.clock.seconds(), signature: "00".repeat(64) };
  expect(await post("/api/tab/look", look)).toMatchObject({ status: 404, body: { message: "This provider keeps no tabs." } });
  expect(await post("/api/tab/price", { tab, invoice: invoice() })).toMatchObject({ status: 404 });
  expect(await post("/api/tab/buy", { tab, invoice: invoice() })).toMatchObject({ status: 400 });
  expect(await post("/api/tab/close", { tab: "short", voucher: {} })).toMatchObject({ status: 400 });
});
