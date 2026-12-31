// A provider without a Lightning node, against a mint that signs for real and loses answers at the worst moments.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, test } from "vitest";
import { sqlite } from "../src/databases.ts";
import { Engine } from "../src/engine.ts";
import { LightNode } from "../src/light.ts";
import type { Outcome } from "../src/node.ts";
import type { Database } from "../src/store.ts";
import { FakeClock, makeWorld, PAYER, sha } from "./fakes.ts";
import { MINT_KEY, Mint } from "./mint.ts";
import { writeInvoice } from "./invoice.ts";

let mint: Mint;
let db: Database;
let clock: FakeClock;
let node: LightNode;
const quiet = (): void => undefined;
beforeEach(async () => {
  mint = await Mint.start();
  db = sqlite(":memory:");
  clock = new FakeClock();
  node = await LightNode.open(db, mint.url, clock, quiet);
});
afterEach(async () => {
  mint.stop();
  await db.close();
});

/** Fills the purse as its owner would: with an invoice that some other wallet pays. */
async function fill(sats: number): Promise<void> {
  await node.bill(sats);
  const quote = [...mint.bills.entries()].filter(([, state]) => state === "UNPAID").at(-1)?.[0] ?? "";
  mint.bills.set(quote, "PAID");
  clock.ms += 61_000;
  await until(async () => (await node.info()).can_send_msat > 0);
}
async function until(look: () => Promise<boolean> | boolean): Promise<void> {
  for (let i = 0; i < 2000; i++) {
    if (await look()) return;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw new Error("it never happened");
}
const count = async (where: string): Promise<number> => Number((await db.all(`SELECT COALESCE(SUM(amount), 0) AS n FROM light_coins WHERE ${where}`))[0]?.n);
const free = (): Promise<number> => count("sent_for IS NULL");

/** Nothing is set aside any more, and no change is waited for. Another copy may clear the spent coins a moment before the change is written down. */
const settled = (): Promise<void> => until(async () => (await count("sent_for IS NOT NULL")) === 0 && (await db.all("SELECT 1 FROM light_blanks WHERE job LIKE 'melt %' LIMIT 1")).length === 0);

/** An invoice over 2,000 sats, whose secret the shop gives out for the money. */
function bill(): { hash: string; order: { invoice: string; max_fee_msat: number; max_blocks: number } } {
  const secret = randomBytes(32).toString("hex");
  mint.secret = secret;
  const invoice = writeInvoice({ msat: 2_000_000n, createdAt: clock.seconds(), hash: sha(secret) });
  return { hash: sha(secret), order: { invoice, max_fee_msat: 20_000, max_blocks: 100 } };
}
async function end(hash: string, of = node): Promise<Outcome> {
  let last: Outcome = { status: "pending" };
  await until(async () => {
    last = await of.payment(hash).catch((): Outcome => ({ status: "pending" }));
    return last.status !== "pending";
  });
  return last;
}

test("it pays a shop, shows the shop's secret and gets the change back", async () => {
  await fill(5000);
  const before = await free();
  const { hash, order } = bill();
  expect((await node.pay(order)) as Outcome).toMatchObject({ status: expect.stringMatching(/pending|succeeded/) as string });
  expect(await end(hash)).toMatchObject({ status: "succeeded", secret: mint.secret });
  // The secret comes first and the change right after it.
  await settled();
  // 2,000 for the shop, 5 for the way, and a few for the mint's own fees.
  const cost = before - (await free());
  expect(cost).toBeGreaterThanOrEqual(2005);
  expect(cost).toBeLessThan(2012);
  expect((await node.payment(hash)).fee_msat).toBeLessThanOrEqual(7000);
});

test("asking again and again pays once", async () => {
  await fill(9000);
  const { hash, order } = bill();
  await Promise.all([1, 2, 3, 4, 5].map(() => node.pay(order)));
  await end(hash);
  await node.pay(order);
  expect(mint.melts).toHaveLength(1);
});

test("a payment that failed gives every coin back, and the old coins are worth nothing any more", async () => {
  await fill(5000);
  const before = await free();
  mint.outcome = "UNPAID";
  const { hash, order } = bill();
  await node.pay(order);
  expect(await end(hash)).toEqual({ status: "failed" });
  expect(before - (await free())).toBeLessThan(6);
  // Even if the mint got to the old request now, its coins are spent.
  mint.outcome = "PAID";
  const [quote] = mint.melts;
  expect(mint.orders.get(quote ?? "")?.state).toBe("UNPAID");
  expect((await node.pay(order)) as Outcome).toEqual({ status: "failed" });
  expect(mint.melts).toHaveLength(1);
});

test.each(["PAID", "UNPAID"] as const)("the program stops while a payment is on its way, and it ends as %s", async (outcome) => {
  await fill(5000);
  mint.outcome = "PENDING";
  const { hash, order } = bill();
  await node.pay(order);
  await until(() => mint.melts.length === 1);
  // A new copy on the same database knows nothing but what was written down.
  const next = await LightNode.open(db, mint.url, clock, quiet);
  expect(await next.payment(hash)).toEqual({ status: "pending" });
  const coins = await count("sent_for IS NOT NULL");
  expect(coins).toBeGreaterThan(2000);
  mint.finish(mint.melts[0] ?? "", outcome);
  const last = await end(hash, next);
  expect(last).toMatchObject(outcome === "PAID" ? { status: "succeeded", secret: mint.secret } : { status: "failed" });
  // The change of a paid one and the coins of a failed one are both free again.
  expect(await free()).toBeGreaterThan(outcome === "PAID" ? 2980 : 4990);
  expect(await count("sent_for IS NOT NULL")).toBe(0);
});

test("an answer that gets lost costs nothing", async () => {
  await fill(9000);
  // The mint pays the shop, and we never hear of it.
  mint.loses = "/v1/melt/bolt11";
  const first = bill();
  await node.pay(first.order);
  expect(await end(first.hash)).toMatchObject({ status: "succeeded", secret: mint.secret });
  // The mint gives new coins for old ones, and we never hear of it.
  const before = await free();
  mint.loses = "/v1/swap";
  const second = bill();
  await expect(node.pay(second.order)).rejects.toThrow();
  expect(await node.payment(second.hash)).toEqual({ status: "none" });
  const next = await LightNode.open(db, mint.url, clock, quiet);
  expect(before - (await free())).toBeLessThan(6);
  await next.pay(second.order);
  expect(await end(second.hash, next)).toMatchObject({ status: "succeeded" });
});

test("it refuses what it cannot prove or cannot pay", async () => {
  await fill(1500);
  const { hash, order } = bill();
  expect(await node.pay(order)).toBe("refused");
  expect(await node.payment(hash)).toEqual({ status: "none" });
  await fill(5000);
  // The mint settles its own invoices in its books and shows no secret.
  const inside = writeInvoice({ msat: 2_000_000n, createdAt: clock.seconds(), key: MINT_KEY });
  expect(await node.pay({ ...order, invoice: inside })).toBe("refused");
  // A mint that wants far more than the network costs.
  mint.price.reserve = 200;
  expect(await node.pay(order)).toBe("refused");
  expect(mint.melts).toEqual([]);
  expect((await node.info()).can_send_msat).toBeLessThan(6_500_000);
});

test("the engine runs with it as with a real node", async () => {
  const w = await makeWorld();
  await fill(20_000);
  mint.price = { sats: 8262, reserve: 83, cost: 9 };
  const engine = new Engine({ ...w.parts, node, config: { ...w.parts.config, wayBps: 100 } });
  for (const outcome of ["PAID", "UNPAID"] as const) {
    mint.outcome = outcome;
    const secret = randomBytes(32).toString("hex");
    mint.secret = secret;
    const invoice = writeInvoice({ msat: 8_262_000n, createdAt: w.clock.seconds(), hash: sha(secret) });
    const quote = await w.quote({ hash: sha(secret), invoice, id: `q_${outcome}` });
    w.ledger.lock(quote.hash);
    await engine.begin(quote, PAYER);
    await engine.settled(quote.hash);
    expect((await w.store.payment(quote.hash))?.state).toBe(outcome === "PAID" ? "claimed" : "returned");
  }
  expect(mint.melts).toHaveLength(2);
});

/** Everything that the purse has, free or not. */
const all = (): Promise<number> => count("1 = 1");

test("a mint that is slow and trades the coins only after we gave up costs nothing", async () => {
  await fill(9000);
  const before = await all();
  mint.slow = { path: "/v1/swap", answers: false };
  const { hash, order } = bill();
  await expect(node.pay(order)).rejects.toThrow();
  // The mint knows nothing of the new coins yet, and we have asked. Now it does the trade: the old ones are spent.
  mint.catchUp();
  clock.ms += 61_000;
  await node.info();
  await until(async () => (await count("sent_for IS NOT NULL")) === 0 && (await all()) < before);
  expect(before - (await free())).toBeLessThan(6);
  await node.pay(order);
  expect(await end(hash)).toMatchObject({ status: "succeeded" });
});

test("a new copy that starts in the middle of a trade leaves the coins of the old one alone", async () => {
  await fill(9000);
  const before = await all();
  mint.slow = { path: "/v1/swap", answers: true };
  const { hash, order } = bill();
  const paying = node.pay(order);
  await until(() => mint.behind === 1);
  const next = await LightNode.open(db, mint.url, clock, quiet);
  mint.catchUp();
  await paying;
  expect(await end(hash)).toMatchObject({ status: "succeeded" });
  await settled();
  expect(before - (await free())).toBeLessThan(2015);
  expect(await next.payment(hash)).toMatchObject({ status: "succeeded" });
});

test("the coins of a failed payment come back although the mint's answer got lost", async () => {
  await fill(5000);
  const before = await all();
  mint.outcome = "UNPAID";
  const { hash, order } = bill();
  await node.pay(order);
  await until(() => mint.melts.length === 1);
  mint.loses = "/v1/swap";
  expect(await end(hash)).toEqual({ status: "failed" });
  expect(before - (await free())).toBeLessThan(6);
  expect(await all()).toBe(await free());
});

test("two copies at the same invoice at the same moment pay it once and lose no coins", async () => {
  await fill(20_000);
  const before = await all();
  const other = await LightNode.open(db, mint.url, clock, quiet);
  const { hash, order } = bill();
  await Promise.allSettled([node.pay(order), other.pay(order)]);
  const last = await Promise.all([end(hash), end(hash, other)]);
  expect(last.map((o) => o.status)).toEqual(["succeeded", "succeeded"]);
  await settled();
  expect(mint.melts).toHaveLength(1);
  expect(before - (await free())).toBeLessThan(2015);
});

test("a payment that nobody finished beginning is given up, and then it can never be sent", async () => {
  await fill(9000);
  mint.slow = { path: "/v1/swap", answers: true };
  const { hash, order } = bill();
  const paying = node.pay(order);
  await until(() => mint.behind === 1);
  const other = await LightNode.open(db, mint.url, clock, quiet);
  expect(await other.payment(hash)).toEqual({ status: "pending" });
  clock.ms += 100_000;
  expect(await other.payment(hash)).toEqual({ status: "failed" });
  mint.catchUp();
  expect(await paying).toEqual({ status: "failed" });
  expect(mint.melts).toEqual([]);
  expect(await all()).toBe(await free());
});
