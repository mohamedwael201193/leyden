// Payments on the house: what they may cost, and that nothing is lost on the way.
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
let locks: Map<string, Lock["state"]>;
let sent: string[];
let running: number;
let most: number;
let broken: boolean;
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
  [sent, running, most, broken] = [[], 0, 0, false];
  const made = (what: string, hash: string) => ({ transaction: { sign: () => undefined, toXdr: () => `${what} ${hash}` }, xdr: "" });
  const send = async (xdr: string): Promise<string> => {
    most = Math.max(most, ++running);
    await clock.sleep(5);
    running--;
    if (broken) throw new Error("the network is away");
    const [what = "", hash = ""] = xdr.split(" ");
    locks.set(hash, what === "lock" ? "waiting" : "returned");
    sent.push(xdr);
    return "ab".repeat(32);
  };
  const jar = {
    buildLock: (_payer: string, quote: { hash: string }) => Promise.resolve({ ...made("lock", quote.hash), acceptBy: 0, refundAt: 0, fair: true }),
    sendLock: send,
    refund: (hash: string) => Promise.resolve(made("refund", hash)),
    sendRefund: send,
    readLock: (hash: string) => Promise.resolve(locks.has(hash) ? ({ state: locks.get(hash) } as Lock) : null),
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
      quotes.set(hash, { hash, id: hash } as QuoteRow);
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

test("a network that is away costs a place but no dollars, and does not block the next visitor", async () => {
  broken = true;
  await expect(house.pay(visitor().text)).rejects.toThrow(/try again with a new invoice/);
  broken = false;
  await house.pay(visitor().text);
  expect(await house.left()).toBe(1);
});

test("dollars that nobody promised for come back, and promised ones stay", async () => {
  const [silent, promised, paid] = [visitor(), visitor(), visitor()];
  for (const v of [silent, promised, paid]) await house.pay(v.text);
  locks.set(promised.hash, "accepted").set(paid.hash, "paid");
  await house.sweep();
  expect(sent).toHaveLength(3); // Too early for anything.
  clock.ms += 151_000;
  await house.sweep();
  await house.sweep();
  expect(sent.slice(3)).toEqual([`refund ${silent.hash}`]);
  expect(locks.get(silent.hash)).toBe("returned");
});
