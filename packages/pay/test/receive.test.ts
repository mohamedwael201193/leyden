import { describe, expect, test } from "vitest";
import { checkReceipt, isReceiptFinal, newSecret, whyNotTake } from "../src/index.ts";

const PROVIDER = `G${"P".repeat(55)}`;
const ME = `G${"M".repeat(55)}`;
const TOKEN = `C${"T".repeat(55)}`;
const offer = { provider: PROVIDER, payee: ME, token: TOKEN, stroops: "100000000" };
const lock = { payer: PROVIDER, payee: ME, token: TOKEN, amount: 100_000_000n, acceptBy: 1300, state: "waiting" };

test("a new secret fits its hash, and two are never the same", async () => {
  const a = await newSecret();
  const b = await newSecret();
  expect(await checkReceipt(a.secret, a.hash)).toBe(true);
  expect(a.secret).not.toBe(b.secret);
});

describe("when the receiver may open the jar", () => {
  test("a lock for me, in time, with enough dollars", () => {
    expect(whyNotTake(lock, offer, 1000)).toBeNull();
  });
  test.each([
    ["missing", null, /not in the jar/],
    ["for somebody else", { ...lock, payee: PROVIDER }, /another account/],
    ["another token", { ...lock, token: `C${"X".repeat(55)}` }, /another token/],
    ["less than offered", { ...lock, amount: 99_999_999n }, /less than/],
    ["already closed", { ...lock, state: "returned" }, /no longer open/],
  ])("not when the lock is %s", (_, seen, why) => {
    expect(whyNotTake(seen, offer, 1000)).toMatch(why);
  });
  test("not in the last seconds, because the secret becomes public with the transaction", () => {
    expect(whyNotTake(lock, offer, 1285)).toMatch(/little time/);
  });
});

test("which receipts are finished", () => {
  expect(["settled", "returned", "expired", "failed"].every((s) => isReceiptFinal(s as never))).toBe(true);
  expect(["invoiced", "held", "locked", "opened", "returning"].some((s) => isReceiptFinal(s as never))).toBe(false);
});
