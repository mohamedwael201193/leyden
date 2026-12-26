import { beforeEach, describe, expect, test } from "vitest";
import { Engine, maxFeeMsat } from "../src/engine.ts";
import { Scanner } from "../src/scanner.ts";
import type { PaymentRow, QuoteRow } from "../src/store.ts";
import { BILL, dieAt, makeWorld, PAYER } from "./fakes.ts";
import type { World } from "./fakes.ts";

const OTHER = `G${"X".repeat(55)}`;
let w: World;
beforeEach(async () => {
  w = await makeWorld();
});

async function finish(quote: QuoteRow, payer = PAYER): Promise<PaymentRow> {
  await w.engine.begin(quote, payer);
  await w.engine.settled(quote.hash);
  return stored(quote);
}
async function stored(quote: QuoteRow): Promise<PaymentRow> {
  const row = await w.store.payment(quote.hash);
  if (!row) throw new Error("no payment");
  return row;
}
const steps = (row: PaymentRow): string[] => row.steps.map((s) => s.name);
const jar = (quote: QuoteRow): string | undefined => w.ledger.of(quote.hash)?.state;

describe("one payment", () => {
  test("pays the shop and collects", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    const row = await finish(quote);
    expect(row).toMatchObject({ state: "claimed", error: null, slot: null });
    expect(steps(row)).toEqual(["locked", "accepted", "shop_paid", "claimed"]);
    expect(row.steps.every((s) => s.name === "shop_paid" || s.tx !== undefined)).toBe(true);
    expect(row.steps[2]).toMatchObject({ secret: w.node.secrets.get(quote.hash), routingFeeMsat: 1000 });
    expect(row.tookMs).toBeGreaterThan(0);
    expect(w.node.orders).toEqual([{ invoice: quote.invoice, max_fee_msat: 42_000, max_blocks: 1008 }]);
    expect(jar(quote)).toBe("paid");
  });

  test("the fee limit is ten sats or half a percent", () => {
    expect(maxFeeMsat(100_000n, 50)).toBe(10_000);
    expect(maxFeeMsat(2_000_000n, 50)).toBe(10_000);
    expect(maxFeeMsat(8_262_000n, 50)).toBe(42_000);
    expect(maxFeeMsat(8_262_000n, 100)).toBe(83_000);
  });

  test("a failed Lightning payment sends the dollars back", async () => {
    w.node.result = "failed";
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    const row = await finish(quote);
    expect(row.state).toBe("returned");
    expect(row.error).toMatch(/could not be reached/);
    expect(steps(row)).toEqual(["locked", "accepted", "returned"]);
    expect(w.ledger.calls).toEqual(["accept", "give_back"]);
  });

  test("no lock on the ledger, no payment", async () => {
    const quote = await w.quote();
    expect(await w.engine.begin(quote, PAYER)).toBeNull();
    expect(await w.store.payment(quote.hash)).toBeNull();
    expect(w.node.orders).toEqual([]);
  });

  test("calling again and again changes nothing", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    await Promise.all([1, 2, 3, 4, 5].map(() => w.engine.begin(quote, PAYER)));
    const row = await finish(quote);
    expect((await finish(quote)).version).toBe(row.version);
    expect(w.ledger.calls).toEqual(["accept", "claim"]);
    expect(w.node.sent.get(quote.hash)).toBe(1);
  });

  test("a request with another payer finds nothing and does not disturb the real one", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    expect(await w.engine.begin(quote, OTHER)).toBeNull();
    expect(await w.store.payment(quote.hash)).toBeNull();
    expect((await finish(quote)).state).toBe("claimed");
    await expect(w.engine.begin(quote, OTHER)).rejects.toMatchObject({ code: "wrong_payer" });
  });

  test("a stranger's crumb under the same bill does not take the place of the real payer", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash, { payer: OTHER, amount: 1n });
    await expect(w.engine.begin(quote, OTHER)).rejects.toMatchObject({ code: "bad_request" });
    w.ledger.lock(quote.hash);
    expect((await finish(quote)).state).toBe("claimed");
    expect(w.ledger.of(quote.hash, OTHER)?.state).toBe("waiting");
  });

  test("two people pay one bill: the first is served, the second keeps the dollars", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    w.ledger.lock(quote.hash, { payer: OTHER });
    const first = finish(quote);
    await expect(w.engine.begin(quote, OTHER)).rejects.toMatchObject({ code: "wrong_payer" });
    expect((await first).state).toBe("claimed");
    expect(w.ledger.of(quote.hash, OTHER)?.state).toBe("waiting");
    expect(w.node.sent.get(quote.hash)).toBe(1);
  });

  test("dollars that change while our promise is on its way are never promised for", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    // The payer takes them back and puts a crumb in their place, just before our promise arrives.
    w.ledger.onWay = () => {
      w.ledger.onWay = null;
      w.ledger.lock(quote.hash, { amount: 1n });
    };
    const row = await finish(quote);
    expect(row.state).toBe("returned");
    expect(w.ledger.calls).toEqual([]);
    expect(w.node.orders).toEqual([]);
  });

  test("while the bond is tied to others there is no promise, and the dollars go back in time", async () => {
    w.ledger.bondRoom = 40_399_999n;
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    expect((await finish(quote)).state).toBe("returned");
    expect(w.ledger.calls).toEqual(["give_back"]);
    expect(w.node.orders).toEqual([]);
  });
});

describe("a lock that does not fit", () => {
  const cases: [string, object, RegExp][] = [
    ["too few dollars", { amount: 40_399_999n }, /less than the quote/],
    ["another bill with the same hash", { bill: { ...BILL, msat: 1n } }, /another bill/],
    ["a stranger's own bill with the same hash", { bill: { ...BILL, node: "03".padEnd(66, "b") } }, /another bill/],
    ["a refund that opens too early", { refundAt: 1_798_100_000 + 48_000 }, /too early/],
    ["no time left to accept", { acceptBy: 1_798_100_000 + 14 }, /not enough time/],
  ];
  test.each(cases)("%s is not taken, and leaves the place to the real payer", async (_, change, reason) => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash, { ...change, payer: OTHER });
    await expect(w.engine.begin(quote, OTHER)).rejects.toMatchObject({ code: "bad_request", message: expect.stringMatching(reason) as string });
    expect(await w.store.payment(quote.hash)).toBeNull();
    expect(w.ledger.calls).toEqual([]);
    w.ledger.lock(quote.hash);
    expect((await finish(quote)).state).toBe("claimed");
  });

  test("dollars that left the jar again take no place either", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash, { payer: OTHER, state: "returned" });
    expect(await w.engine.begin(quote, OTHER)).toBeNull();
    w.ledger.lock(quote.hash);
    expect((await finish(quote)).state).toBe("claimed");
  });

  test("more dollars than the quote are fine", async () => {
    const quote = await w.quote();
    w.ledger.lock(quote.hash, { amount: 50_000_000n });
    expect(await finish(quote)).toMatchObject({ state: "claimed", stroops: "50000000" });
  });

  test("dollars for another provider, or for a receiver, are never touched", async () => {
    for (const change of [{ payee: OTHER }, { bill: null }, { amount: 40_399_999n }]) {
      const quote = await w.quote();
      w.ledger.lock(quote.hash, change);
      await expect(w.engine.begin(quote, PAYER)).rejects.toMatchObject({ code: "bad_request" });
      expect(await w.store.payment(quote.hash)).toBeNull();
    }
    expect(w.ledger.calls).toEqual([]);
    expect(w.node.orders).toEqual([]);
  });

  test("a lock for an old price is not taken", async () => {
    const quote = await w.quote();
    w.clock.ms += 121_000;
    w.ledger.lock(quote.hash);
    await expect(w.engine.begin(quote, PAYER)).rejects.toThrow(/too late for its quote/);
    expect(w.node.orders).toEqual([]);
  });
});

describe("a payer whose account takes no dollars", () => {
  test("cannot hold us to a promise: the dollars wait in the jar and the bond is free", async () => {
    w.node.result = "failed";
    w.ledger.blocked.add(PAYER);
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    const row = await finish(quote);
    expect(row).toMatchObject({ state: "returned", error: expect.stringMatching(/does not take USDC/) as string });
    expect(w.ledger.calls).toEqual(["accept", "release"]);
    expect(w.ledger.of(quote.hash)?.state).toBe("owed");
    expect(row.steps.at(-1)).toMatchObject({ name: "returned", tx: w.ledger.events.at(-1)?.tx });
  });

  test("a stop right after that call changes nothing", async () => {
    w.node.result = "failed";
    w.ledger.blocked.add(PAYER);
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    // The call arrives, and its answer does not.
    const call = w.ledger.call.bind(w.ledger);
    let lost = false;
    w.ledger.call = async (...args) => {
      const tx = await call(...args);
      if (args[0] === "release" && !lost) {
        lost = true;
        throw new Error("the line is dead");
      }
      return tx;
    };
    expect(await finish(quote)).toMatchObject({ state: "returned", error: expect.stringMatching(/does not take USDC/) as string });
    expect(w.ledger.calls).toEqual(["accept", "release"]);
  });
});

describe("one open payment for each payer", () => {
  test("the second lock goes back while the first goes on", async () => {
    w.node.result = "pending";
    const [first, second] = [await w.quote(), await w.quote()];
    w.ledger.lock(first.hash);
    w.ledger.lock(second.hash);
    await w.engine.begin(first, PAYER);
    const row = await finish(second);
    expect(row).toMatchObject({ state: "returned" });
    expect(row.error).toMatch(/already have an open payment/);
    while (!w.node.sent.has(first.hash)) await new Promise((done) => setImmediate(done));
    w.node.finish(first.hash, "succeeded");
    await w.engine.settled(first.hash);
    expect((await stored(first)).state).toBe("claimed");
    expect(w.node.sent.has(second.hash)).toBe(false);
  });

  test("both at the same moment: exactly one is paid", async () => {
    const [first, second] = [await w.quote(), await w.quote()];
    w.ledger.lock(first.hash);
    w.ledger.lock(second.hash);
    const rows = await Promise.all([finish(first), finish(second)]);
    expect(rows.map((r) => r.state).sort()).toEqual(["claimed", "returned"]);
  });

  test("after a finished payment the payer can go again", async () => {
    for (let i = 0; i < 2; i++) {
      const quote = await w.quote();
      w.ledger.lock(quote.hash);
      expect((await finish(quote)).state).toBe("claimed");
    }
  });
});

test("a rehearsal is only watched, never accepted and never counted as a payment", async () => {
  const quote = await w.quote({ silent: true });
  w.ledger.lock(quote.hash);
  w.ledger.strangerRefunds = true;
  const row = await finish(quote);
  expect(row).toMatchObject({ state: "returned", error: null });
  expect(w.ledger.calls).toEqual([]);
  expect(w.node.orders).toEqual([]);
  expect(await w.store.latest(20)).toEqual([]);
  expect(await w.store.totals()).toEqual({ paid: 0, returned: 0, rehearsed: 1, stroops: "0", medianMs: null, received: 0, receivedStroops: "0" });
});

describe("trouble with the node", () => {
  test("unreachable before the promise: wait, and give the dollars back when time runs out", async () => {
    w.node.down = true;
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    const row = await finish(quote);
    expect(row.state).toBe("returned");
    expect(w.ledger.calls).toEqual(["give_back"]);
  });

  test("unreachable for hours after we asked: keep asking, then collect", async () => {
    w.node.takesMs = 10_000;
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    const goneAt = { ms: 0 };
    // The node goes away once the payment is on its way and comes back five hours later.
    function poll(): void {
      if (w.node.sent.size === 0) return void setImmediate(poll);
      if (goneAt.ms === 0) {
        goneAt.ms = w.clock.ms;
        w.node.down = true;
      }
      if (w.clock.ms - goneAt.ms < 5 * 3_600_000) return void setImmediate(poll);
      w.node.down = false;
    }
    poll();
    const row = await finish(quote);
    expect(w.clock.ms - goneAt.ms).toBeGreaterThan(5 * 3_600_000);
    expect(row.state).toBe("claimed");
    expect(w.node.sent.get(quote.hash)).toBe(1);
  });

  test("not enough to send: no promise", async () => {
    w.node.canSendMsat = 8_262_000;
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    expect((await finish(quote)).state).toBe("returned");
    expect(w.ledger.calls).toEqual(["give_back"]);
  });

  test("an invoice that the node cannot read goes back", async () => {
    w.node.refuses = true;
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    const row = await finish(quote);
    expect(row.state).toBe("returned");
    expect(row.error).toMatch(/cannot read/);
  });

  test("a secret that does not fit is never a success", async () => {
    const quote = await w.quote();
    const real = w.node.secrets.get(quote.hash) ?? "";
    w.node.secrets.set(quote.hash, "00".repeat(32));
    w.ledger.lock(quote.hash);
    await w.engine.begin(quote, PAYER);
    while (w.clock.ms < (quote.createdAt + 600) * 1000) await new Promise((done) => setImmediate(done));
    expect((await stored(quote)).state).toBe("accepted");
    expect(w.ledger.calls).toEqual(["accept"]);
    w.node.secrets.set(quote.hash, real);
    await w.engine.settled(quote.hash);
    expect((await stored(quote)).state).toBe("claimed");
  });

  test("an old payment under the same hash means no promise", async () => {
    const quote = await w.quote();
    w.node.finish(quote.hash, "failed");
    w.ledger.lock(quote.hash);
    expect((await finish(quote)).state).toBe("returned");
    expect(w.ledger.calls).toEqual(["give_back"]);
  });
});

test("two copies of the program work on one payment without paying twice", async () => {
  const second = new Engine(w.parts);
  for (const result of ["succeeded", "failed"] as const) {
    w.node.result = result;
    const quote = await w.quote();
    w.ledger.lock(quote.hash);
    await Promise.all([w.engine.begin(quote, PAYER), second.begin(quote, PAYER)]);
    await Promise.all([w.engine.settled(quote.hash), second.settled(quote.hash)]);
    expect((await stored(quote)).state).toBe(result === "succeeded" ? "claimed" : "returned");
    expect(w.node.sent.get(quote.hash)).toBe(1);
  }
});

// The program dies at every single call to the outside world, right before and right after it.
describe("a crash at any point", () => {
  const MINUTE = 60_000;
  const downtimes = [0, 3 * MINUTE, 2 * 60 * MINUTE, 40 * 60 * MINUTE, 72 * 60 * MINUTE];
  for (const result of ["succeeded", "failed"] as const) {
    for (const moment of ["before", "after"] as const) {
      test.each(downtimes)(`${moment} a call, Lightning ${result}, away for %i ms`, async (away) => {
        const outcomes = new Set<string>();
        for (let at = 1; ; at++) {
          w = await makeWorld();
          w.node.result = result;
          w.ledger.strangerRefunds = true;
          const quote = await w.quote();
          w.ledger.lock(quote.hash);

          const mortal = dieAt(w.parts, at, moment);
          const first = new Engine(mortal.parts);
          const whole = first.begin(quote, PAYER).then(() => first.settled(quote.hash));
          await Promise.race([whole, mortal.died]);
          const reachedTheEnd = mortal.calls() < at;

          w.clock.ms += away;
          // After a restart the scanner finds locks that were never saved.
          await w.engine.resume();
          await w.engine.begin(quote, PAYER).catch(() => null);
          await w.engine.settled(quote.hash);
          const known = await w.store.payment(quote.hash);
          if (!known) {
            // Nothing was written down, so nothing was promised or paid, and the payer has the way back.
            expect([w.ledger.calls, w.node.sent.size], `call ${at}`).toEqual([[], 0]);
            expect(away, `call ${at}`).toBeGreaterThan(0);
            continue;
          }
          const row = known;
          const [lock, paid] = [jar(quote), w.node.outcome(quote.hash) === "succeeded"];
          const where = `call ${at}: ${row.state}, jar ${lock}`;

          expect(w.node.sent.get(quote.hash) ?? 0, where).toBeLessThanOrEqual(1);
          if (paid && away < 48 * 60 * MINUTE) expect(lock, where).toBe("paid");
          if (lock === "paid") expect([paid, row.state], where).toEqual([true, "claimed"]);
          if (lock === "returned") expect(row.state, where).toBe(paid ? "failed" : "returned");
          expect(["paid", "returned"], where).toContain(lock);
          expect(await w.store.unfinished(), where).toEqual([]);
          const [last] = row.steps.slice(-1);
          expect(last?.tx, where).toBeDefined();
          outcomes.add(row.state);
          if (reachedTheEnd) break;
          expect(at).toBeLessThan(200);
        }
        if (result === "succeeded" && away === 0) expect([...outcomes]).toEqual(["claimed"]);
        if (result === "failed") expect([...outcomes]).toEqual(["returned"]);
      });
    }
  }
});

test("a lock that is not for us does not stop the search for other locks", async () => {
  const bad = await w.quote();
  w.ledger.lock(bad.hash, { bill: null, amount: 2n ** 127n - 1n });
  const good = await w.quote();
  w.ledger.lock(good.hash);
  const feed = {
    newLocks: (cursor: string | null) => {
      const locks = w.ledger.events.slice(Number(cursor ?? 0)).filter((e) => e.event === "locked");
      return Promise.resolve({ locks, cursor: String(w.ledger.events.length), more: false });
    },
  };
  const scanner = new Scanner({ feed, store: w.store, engine: w.engine, clock: w.clock, log: () => undefined });
  await scanner.look();
  await w.engine.settled(good.hash);
  expect((await w.store.payment(good.hash))?.state).toBe("claimed");
  expect(await w.store.payment(bad.hash)).toBeNull();
});

test("locks that were gone before we looked do not stop the search, and a new one is waited for", async () => {
  const [gone, good, late] = [await w.quote(), await w.quote(), await w.quote()];
  w.ledger.lock(gone.hash, { payer: `G${"Q".repeat(55)}`, state: "returned" });
  w.clock.ms += 30_000;
  w.ledger.lock(good.hash);
  let cursor = 0;
  const feed = {
    newLocks: (from: string | null) => {
      cursor = Number(from || 0);
      const locks = w.ledger.events.slice(cursor).filter((e) => e.event === "locked");
      return Promise.resolve({ locks, cursor: String(w.ledger.events.length), more: false });
    },
  };
  const scanner = new Scanner({ feed, store: w.store, engine: w.engine, clock: w.clock, log: () => undefined });
  await scanner.look();
  await w.engine.settled(good.hash);
  expect((await w.store.payment(good.hash))?.state).toBe("claimed");
  // The event is there, and the ledger's server does not show the lock yet.
  w.ledger.lock(late.hash, { payer: `G${"L".repeat(55)}` });
  const lock = w.ledger.locks.get(`${late.hash} G${"L".repeat(55)}`);
  w.ledger.locks.delete(`${late.hash} G${"L".repeat(55)}`);
  await expect(scanner.look()).rejects.toThrow(/not show a new lock/);
  if (lock) w.ledger.locks.set(`${late.hash} G${"L".repeat(55)}`, lock);
  await scanner.look();
  await w.engine.settled(late.hash);
  expect((await w.store.payment(late.hash))?.state).toBe("claimed");
});
