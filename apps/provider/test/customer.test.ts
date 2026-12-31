// The demo customer against a small mint that signs for real, so wrong coins would be noticed.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Customer } from "../src/customer.ts";
import { sqlite } from "../src/databases.ts";
import type { Database } from "../src/store.ts";
import { FakeClock } from "./fakes.ts";
import { Mint } from "./mint.ts";

let mint: Mint;
let db: Database;
let clock: FakeClock;
let customer: Customer;
beforeEach(async () => {
  mint = await Mint.start();
  db = sqlite(":memory:");
  clock = new FakeClock();
  customer = await Customer.open(db, { mintUrl: mint.url, maxStroops: 20_000_000, maxPerHour: 3 }, clock, () => undefined);
});
afterEach(async () => {
  mint.stop();
  await db.close();
});

const until = async (look: () => Promise<boolean> | boolean): Promise<void> => {
  for (let i = 0; i < 2000; i++) {
    if (await look()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error("it never happened");
};
async function earn(sats: number): Promise<void> {
  const quote = `bill-${randomBytes(4).toString("hex")}`;
  mint.bills.set(quote, "PAID");
  await customer.addBill(quote, sats);
}
const free = async (): Promise<number> => Number((await db.all("SELECT COALESCE(SUM(amount), 0) AS n FROM provider_coins WHERE sent_for IS NULL"))[0]?.n);
const marked = async (): Promise<number> => Number((await db.all("SELECT COUNT(*) AS n FROM provider_coins WHERE sent_for IS NOT NULL"))[0]?.n);

test("a paid coffee becomes coins, a code is paid with them, and the change comes back", async () => {
  await earn(8264);
  await customer.pay("lntbs1", "aa");
  await until(async () => (await marked()) === 0);
  const left = await free();
  // 2005 for the payment, and a few sats of the mint's own fee.
  expect(left).toBeLessThanOrEqual(8264 - 2005);
  expect(left).toBeGreaterThan(8264 - 2005 - 8);
  await customer.pay("lntbs1", "bb");
  await until(() => mint.melts.length === 2);
});

test("unpaid coffees earn nothing, and without coins it says so", async () => {
  mint.bills.set("open", "UNPAID");
  await customer.addBill("open", 9000);
  await expect(customer.pay("lntbs1", "aa")).rejects.toThrow(/no test coins left/);
  expect(mint.melts).toEqual([]);
});

test("coins of a payment that failed are used again, and no coin is lost", async () => {
  await earn(3000);
  mint.outcome = "UNPAID";
  await customer.pay("lntbs1", "aa");
  await until(() => mint.melts.length === 1);
  expect(await marked()).toBeGreaterThan(0);
  mint.outcome = "PAID";
  await until(async () => {
    await customer.pay("lntbs1", "bb").catch(() => undefined);
    return mint.melts.length === 2;
  });
  await until(async () => (await marked()) === 0);
  expect(await free()).toBeGreaterThan(3000 - 2005 - 12);
});

test("a coin that somebody already spent is thrown out instead of blocking everything", async () => {
  await earn(4096 + 2048);
  await customer.sats();
  await until(async () => (await free()) > 0);
  const [coin] = await db.all("SELECT secret FROM provider_coins WHERE amount = 2048");
  mint.spent.add(String(coin?.secret));
  await expect(customer.pay("lntbs1", "aa")).rejects.toThrow(/does not answer/);
  await customer.pay("lntbs1", "bb");
  await until(() => mint.melts.length === 1);
});

test("it pays a few codes an hour, not more", async () => {
  await earn(60_000);
  for (const hash of ["a", "b", "c"]) await customer.pay("lntbs1", hash);
  await expect(customer.pay("lntbs1", "d")).rejects.toThrow(/last hour/);
  clock.ms += 3_700_000;
  await customer.pay("lntbs1", "e");
  await until(() => mint.melts.length === 4);
});
