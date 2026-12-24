import { expect, test } from "vitest";
import { checkQuote, checkReceipt, QuoteSchema } from "../src/index.ts";
import type { Quote } from "../src/index.ts";

const NOW = 1_798_100_000;
const invoice = { hash: "ab".repeat(32), msat: 8_262_000n, expiresAt: NOW + 600 };
const quote: Quote = QuoteSchema.parse({
  id: "q_1",
  hash: invoice.hash,
  sats: 8262,
  stroops: "40397308",
  feeStroops: "399974",
  usdPerBtc: "48411.20",
  expiresAt: NOW + 60,
  acceptSeconds: 120,
  refundSeconds: 172_800,
  contract: `C${"A".repeat(55)}`,
  provider: `G${"A".repeat(55)}`,
  token: `C${"B".repeat(55)}`,
  memo: "Two flat whites",
});

const problems = (q: Partial<Quote>, price: string | number = "48411.20", now = NOW): string[] => {
  const seen = checkQuote(invoice, { ...quote, ...q }, price, now);
  return seen.ok ? [] : seen.problems.map((p) => p.code);
};

test("a fair quote shows the whole difference from the market", () => {
  const seen = checkQuote(invoice, quote, "48411.20", NOW);
  expect(seen.ok).toBe(true);
  expect(seen.percent).toBeCloseTo(1, 2);
});

test("each problem is named", () => {
  expect(problems({ hash: "cd".repeat(32) })).toEqual(["hash_differs"]);
  expect(problems({ sats: 8000 })).toEqual(["sats_differ"]);
  expect(problems({ stroops: "41100000" })).toEqual(["price_too_far"]);
  expect(problems({ stroops: "38900000" })).toEqual(["price_too_far"]);
  expect(problems({}, "NaN")).toEqual(["no_market_price"]);
  expect(problems({}, 48411.2, NOW + 60)).toEqual(["expired"]);
  expect(problems({ refundSeconds: 172_801 })).toEqual(["lock_too_long"]);
  expect(problems({ acceptSeconds: 3600 })).toEqual(["lock_too_long"]);
});

test("the limit is 2.5% in total", () => {
  const at = (percent: number): string => String(Math.floor(39_997_334 * (1 + percent / 100)));
  expect(problems({ stroops: at(2.49) })).toEqual([]);
  expect(problems({ stroops: at(2.51) })).toEqual(["price_too_far"]);
});

test("an open amount never passes", () => {
  expect(checkQuote({ ...invoice, msat: null }, quote, 48411, NOW).ok).toBe(false);
});

test("the receipt is the SHA-256 of the secret", async () => {
  const hash = "66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925";
  expect(await checkReceipt("00".repeat(32), hash)).toBe(true);
  expect(await checkReceipt("01".repeat(32), hash)).toBe(false);
  expect(await checkReceipt("00", hash)).toBe(false);
});
