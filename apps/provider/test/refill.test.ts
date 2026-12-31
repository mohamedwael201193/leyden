import { expect, test } from "vitest";
import type { Health } from "../src/health.ts";
import { KEEP_SATS, LOW_SATS, Refill, refillSats } from "../src/refill.ts";
import { FakeClock } from "./fakes.ts";
import { writeInvoice } from "./invoice.ts";

test("nothing moves while the provider has enough, or while the purse has only what it keeps", () => {
  expect(refillSats(LOW_SATS, 900_000, 200_000)).toBe(0);
  expect(refillSats(4_121, 900_000, KEEP_SATS)).toBe(0);
  expect(refillSats(4_121, 900_000, KEEP_SATS + 1_000)).toBe(0);
});

test("a refill leaves the purse its share and fits into the channel", () => {
  expect(refillSats(4_121, 926_218, 132_795)).toBe(50_000);
  const some = refillSats(4_121, 926_218, 50_000);
  expect(some).toBeGreaterThan(5_000);
  expect(50_000 - some).toBeGreaterThan(KEEP_SATS);
  expect(refillSats(100, 10_000, 200_000)).toBeLessThan(10_000);
});

const health = (canSend: number, over: Partial<Health> = {}): { current: () => Promise<Health> } => ({
  current: () => Promise.resolve({ reason: null, canSendMsat: BigInt(canSend) * 1000n, canReceiveMsat: 900_000_000n, height: 1, nodeId: "02", ...over }),
});

test("it asks once, waits for the answer, and asks again only later", async () => {
  const clock = new FakeClock();
  const paid: number[] = [];
  const node = { invoice: (msat: number) => Promise.resolve((paid.push(msat / 1000), writeInvoice({ msat: BigInt(msat), createdAt: 1_798_000_000 }))) };
  const customer = { sats: () => Promise.resolve(132_795), give: () => Promise.resolve("") };
  const refill = new Refill(health(4_121), node, customer, clock, () => undefined);
  await refill.tend();
  await refill.tend();
  expect(paid).toEqual([50_000]);
  clock.ms += 11 * 60_000;
  await refill.tend();
  expect(paid.length).toBe(2);
});

test("a node that does not run gets nothing", async () => {
  const never = { invoice: () => Promise.reject(new Error("asked")) };
  const customer = { sats: () => Promise.reject(new Error("no")), give: () => Promise.reject(new Error("paid")) };
  const lines: string[] = [];
  const off = health(0, { height: null, canReceiveMsat: 0n, reason: "The Lightning node is not running." });
  await new Refill(off, never, { ...customer, sats: () => Promise.resolve(200_000) }, new FakeClock(), (m) => lines.push(m)).tend();
  expect(lines).toEqual([]);
});
