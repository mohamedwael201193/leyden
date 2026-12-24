// The demo customer against a small mint that signs for real, so wrong coins would be noticed.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Customer, hashToCurve, split } from "../src/customer.ts";
import { sqlite } from "../src/databases.ts";
import type { Database } from "../src/store.ts";
import { FakeClock } from "./fakes.ts";

const Point = secp256k1.Point;
const FEE_PPK = 100;
interface Input { amount: number; secret: string; C: string }
interface Output { amount: number; id: string; B_: string }

class Mint {
  readonly bills = new Map<string, string>();
  readonly spent = new Set<string>();
  readonly #keys = new Map(split(2 ** 21 - 1).map((a) => [a, BigInt(`0x${randomBytes(31).toString("hex")}`) + 1n]));
  /** What the Lightning side does with a payment. */
  outcome: "PAID" | "UNPAID" = "PAID";
  melts: string[] = [];
  #key(amount: number): bigint {
    const key = this.#keys.get(amount);
    if (key === undefined) throw new Error("no such key");
    return key;
  }
  #sign = (outs: Output[]): object[] =>
    outs.map((o) => ({ amount: o.amount, id: "set", C_: Point.fromHex(o.B_).multiply(this.#key(o.amount)).toHex(true) }));
  #take(inputs: Input[]): number {
    for (const p of inputs) {
      const good = hashToCurve(new TextEncoder().encode(p.secret)).multiply(this.#key(p.amount)).toHex(true) === p.C;
      if (!good || this.spent.has(p.secret)) throw new Error("bad or spent coin");
    }
    for (const p of inputs) this.spent.add(p.secret);
    return inputs.reduce((n, p) => n + p.amount, 0) - Math.ceil((inputs.length * FEE_PPK) / 1000);
  }
  answer(path: string, body: Record<string, never>): unknown {
    const { inputs, outputs, Ys, quote } = body as unknown as { inputs: Input[]; outputs: Output[]; Ys: string[]; quote: string };
    const total = (outs: Output[]): number => outs.reduce((n, o) => n + o.amount, 0);
    if (path === "/v1/keysets") return { keysets: [{ id: "set", unit: "sat", active: true, input_fee_ppk: FEE_PPK }] };
    if (path === "/v1/keys/set") {
      return { keysets: [{ id: "set", keys: Object.fromEntries([...this.#keys].map(([a, k]) => [a, Point.BASE.multiply(k).toHex(true)])) }] };
    }
    if (path.startsWith("/v1/mint/quote/bolt11/")) return { state: this.bills.get(path.slice(22)) };
    if (path === "/v1/mint/bolt11") {
      if (this.bills.get(quote) !== "PAID") throw new Error("not paid");
      this.bills.set(quote, "ISSUED");
      return { signatures: this.#sign(outputs) };
    }
    if (path === "/v1/melt/quote/bolt11") return { quote: "melt", amount: 2000, fee_reserve: 20 };
    if (path === "/v1/swap") {
      if (this.#take(inputs) !== total(outputs)) throw new Error("the sums differ");
      return { signatures: this.#sign(outputs) };
    }
    if (path === "/v1/checkstate") {
      const known = new Set([...this.spent].map((s) => hashToCurve(new TextEncoder().encode(s)).toHex(true)));
      return { states: Ys.map((Y) => ({ state: known.has(Y) ? "SPENT" : "UNSPENT" })) };
    }
    if (path === "/v1/melt/bolt11") {
      this.melts.push(quote);
      if (this.outcome === "UNPAID") return { state: "UNPAID", change: null };
      const paid = this.#take(inputs);
      if (paid < 2020) throw new Error("not enough for the payment");
      // The network cost 5 of the 20 reserved sats: 15 come back on the blank outputs.
      return { state: "PAID", change: this.#sign(split(paid - 2005).map((amount, i) => ({ ...(outputs[i] as Output), amount }))) };
    }
    throw new Error(`unknown path ${path}`);
  }
}

let mint: Mint;
let server: Server;
let db: Database;
let clock: FakeClock;
let customer: Customer;
beforeEach(async () => {
  mint = new Mint();
  server = createServer((req, res) => {
    let text = "";
    req.on("data", (c: Buffer) => (text += c.toString()));
    req.on("end", () => {
      try {
        res.end(JSON.stringify(mint.answer(req.url ?? "", JSON.parse(text || "{}") as Record<string, never>)));
      } catch (e) {
        res.statusCode = 400;
        res.end(String(e));
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  db = sqlite(":memory:");
  clock = new FakeClock();
  const mintUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  customer = await Customer.open(db, { mintUrl, maxStroops: 20_000_000, maxPerHour: 3 }, clock, () => undefined);
});
afterEach(async () => {
  server.close();
  await db.close();
});

const until = async (look: () => Promise<boolean> | boolean): Promise<void> => {
  for (let i = 0; i < 200; i++) {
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
