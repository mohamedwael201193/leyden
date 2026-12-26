// Payments on the house: what they may cost, and that nothing is lost on the way.
import { LedgerError } from "@leyden/pay";
import type { Lock } from "@leyden/pay";
import { Keypair } from "@stellar/stellar-sdk";
import { beforeEach, expect, test } from "vitest";
import { sqlite } from "../src/databases.ts";
import { House } from "../src/house.ts";
import type { HouseParts } from "../src/house.ts";
import type { PaymentRow, QuoteRow } from "../src/store.ts";
import { FakeClock, sha } from "./fakes.ts";
import { writeInvoice } from "./invoice.ts";

const key = Keypair.random();
let clock: FakeClock;
/** The state of each lock, and when it was made. */
let locks: Map<string, Lock["state"]>;
let made: Map<string, number>;
let sent: string[];
let running: number;
let most: number;
let broken: boolean;
/** The network does the work and does not say so. And its servers do not answer questions either. */
let silent: boolean;
let hidden: boolean;
let house: House;
let n = 0;

/** Every new invoice of a visitor, by its text. */
const known = new Map<string, string>();
const visitor = (sats = 100): { text: string; hash: string } => {
  const hash = sha((++n).toString(16).padStart(64, "0"));
  const text = writeInvoice({ createdAt: clock.seconds(), hash, msat: BigInt(sats) * 1000n });
  known.set(text, hash);
  return { hash, text };
};

beforeEach(async () => {
  clock = new FakeClock();
  locks = new Map();
  made = new Map();
  [sent, running, most, broken, silent, hidden] = [[], 0, 0, false, false, false];
  const signed = (what: string, hash: string) => ({ transaction: { sign: () => undefined, toXdr: () => `${what} ${hash}` }, xdr: "" });
  const send = async (xdr: string): Promise<string> => {
    most = Math.max(most, ++running);
    await clock.sleep(5);
    running--;
    if (broken) throw new Error("the network is away");
    const [what = "", hash = ""] = xdr.split(" ");
    locks.set(hash, what === "lock" ? "waiting" : "returned");
    if (what === "lock") made.set(hash, clock.seconds());
    sent.push(xdr);
    if (silent) throw new LedgerError("unknown", "The network did not answer.");
    return "ab".repeat(32);
  };
  const jar = {
    buildLock: (_payer: string, quote: { hash: string }) => Promise.resolve({ ...signed("lock", quote.hash), acceptBy: 0, refundAt: 0, fair: true }),
    sendLock: send,
    refund: (hash: string) => Promise.resolve(signed("refund", hash)),
    sendRefund: send,
    readLock: (hash: string) => {
      if (hidden) return Promise.reject(new Error("the servers are away"));
      const at = made.get(hash) ?? 0;
      return Promise.resolve(locks.has(hash) ? ({ state: locks.get(hash), acceptBy: at + 120, refundAt: at + 172_800 } as Lock) : null);
    },
  };
  const quotes = new Map<string, QuoteRow>();
  house = await House.open({
    config: { key, maxSats: 100, perDay: 3, acceptSeconds: 120 },
    db: sqlite(":memory:"),
    store: { quote: (id) => Promise.resolve(quotes.get(id) ?? null) },
    engine: { begin: (quote, payer) => Promise.resolve(locks.has(quote.hash) ? ({ hash: quote.hash, payer } as PaymentRow) : null) },
    jar: jar as unknown as HouseParts["jar"],
    quote: (text) => {
      const hash = known.get(text) ?? "";
      quotes.set(hash, { hash, id: hash, invoice: text } as QuoteRow);
      return Promise.resolve({ id: hash });
    },
    clock,
    log: () => undefined,
  });
});

test("a visitor's invoice is paid with our own dollars through the jar", async () => {
  const v = visitor();
  expect(await house.pay(v.text)).toEqual({ hash: v.hash, payer: key.publicKey() });
  expect(sent).toEqual([`lock ${v.hash}`]);
  expect(await house.left()).toBe(2);
});

test("only small invoices with an amount", async () => {
  await expect(house.pay(visitor(101).text)).rejects.toThrow(/up to 100 sats/);
  await expect(house.pay(writeInvoice({ createdAt: clock.seconds(), msat: null }))).rejects.toThrow(/no amount/);
  await expect(house.pay("lnbc1nonsense")).rejects.toThrow();
  expect([sent.length, await house.left()]).toEqual([0, 3]);
});

test("a day has a limit, also when everybody comes at once, and the next day is new", async () => {
  const all = await Promise.allSettled(Array.from({ length: 6 }, () => house.pay(visitor().text)));
  expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(3);
  expect(sent).toHaveLength(3);
  expect(most).toBe(1); // One account, one transaction at a time.
  await expect(house.pay(visitor().text)).rejects.toThrow(/midnight UTC/);
  clock.ms += 86_400_000;
  expect(await house.left()).toBe(3);
});

test("the same invoice is never paid twice", async () => {
  const v = visitor();
  const both = await Promise.allSettled([house.pay(v.text), house.pay(v.text)]);
  expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(sent).toHaveLength(1);
});

test("a network that is away costs neither dollars nor a place", async () => {
  broken = true;
  await expect(house.pay(visitor().text)).rejects.toThrow(/try again with a new invoice/);
  broken = false;
  await house.pay(visitor().text);
  expect(await house.left()).toBe(2);
});

test("a lost answer is not told as a failure, so nobody is paid twice", async () => {
  silent = true;
  const v = visitor();
  // The dollars are in the jar, and the network has not said so.
  expect((await house.pay(v.text)).hash).toBe(v.hash);
  hidden = true;
  await expect(house.pay(visitor().text)).rejects.toThrow(/before you try again/);
  expect(await house.left()).toBe(1);
});

test("dollars that nobody promised for come back, also those of a broken promise, and promised ones stay", async () => {
  const [quiet, promised, paid] = [visitor(), visitor(), visitor()];
  for (const v of [quiet, promised, paid]) await house.pay(v.text);
  locks.set(promised.hash, "accepted").set(paid.hash, "paid");
  await house.sweep();
  expect(sent).toHaveLength(3); // Too early for anything.
  expect(await house.left()).toBe(0);
  clock.ms += 151_000;
  await house.sweep();
  await house.sweep();
  expect(sent.slice(3)).toEqual([`refund ${quiet.hash}`]);
  // What did not arrive is free for the next visitor.
  expect(await house.left()).toBe(1);
  clock.ms += 172_800_000;
  await house.sweep();
  expect(sent.slice(4)).toEqual([`refund ${promised.hash}`]);
});

test("nobody can close the house with invoices that cannot be paid", async () => {
  for (let i = 0; i < 12; i++) {
    const v = visitor();
    await house.pay(`lightning:${v.text.toUpperCase()}`);
    locks.set(v.hash, "returned");
    await house.sweep();
  }
  expect(await house.left()).toBe(3);
  await house.pay(visitor().text);
  // Only so many tries a day, or the fees would add up.
  for (let i = 0; i < 17; i++) {
    const v = visitor();
    await house.pay(v.text);
    locks.set(v.hash, "returned");
    await house.sweep();
  }
  await expect(house.pay(visitor().text)).rejects.toThrow(/midnight UTC/);
});
