import { PGlite } from "@electric-sql/pglite";
import { afterEach, describe, expect, test } from "vitest";
import { sqlite } from "../src/databases.ts";
import { checkContract, SqlStore, StaleRow } from "../src/store.ts";
import type { Database, PaymentRow, QuoteRow } from "../src/store.ts";
import { PAYER, TOKEN, US } from "./fakes.ts";

/** The real Postgres engine, running inside this process. */
function localPostgres(): Database {
  const db = new PGlite();
  return {
    all: async (sql, values = []) => (await db.query<Record<string, unknown>>(sql, values)).rows,
    run: async (sql, values = []) => (await db.query(sql, values)).affectedRows ?? 0,
    close: () => db.close(),
  };
}

const quote = (id: string, hash: string, change: Partial<QuoteRow> = {}): QuoteRow => ({
  id, hash, sats: 1, stroops: "1", feeStroops: "0", usdPerBtc: "1", expiresAt: 10, acceptSeconds: 120, refundSeconds: 1,
  contract: TOKEN, provider: US, token: TOKEN, memo: "ナ", silent: false, invoice: "i", node: "n", msat: "1000", invoiceExpiresAt: 1,
  createdAt: 5, ...change,
});
const payment = (hash: string, change: Partial<PaymentRow> = {}): PaymentRow => ({
  hash, invoice: "i", node: "n", msat: "1000", sats: 1, memo: "m", silent: false, invoiceExpiresAt: 1, quoteExpiresAt: 1, quoteStroops: "1",
  stroops: "40000000", payer: PAYER, acceptBy: 1, refundAt: 1, state: "locked", askedAt: null, sent: null, secret: null,
  steps: [], error: null, slot: PAYER, createdAt: 1, updatedAt: 1, seenMs: 1, tookMs: null, version: 1, ...change,
});

describe.each([
  ["SQLite", () => sqlite(":memory:")],
  ["Postgres", localPostgres],
])("the store on %s", (_, make) => {
  let store: SqlStore;
  const open = async (): Promise<SqlStore> => (store = await SqlStore.open(make()));
  afterEach(() => store.close());

  test("quotes: newest first, and a rehearsal never blocks a real quote", async () => {
    await open();
    expect(await store.addQuote(quote("a", "h1"))).toBe(true);
    expect(await store.addQuote(quote("b", "h1", { createdAt: 9 }))).toBe(true);
    expect(await store.addQuote(quote("c", "h1", { silent: true }))).toBe(false);
    expect(await store.addQuote(quote("d", "h2", { silent: true }))).toBe(true);
    expect(await store.addQuote(quote("e", "h2"))).toBe(true);
    expect(await store.addQuote(quote("f", "h2", { silent: true }))).toBe(false);
    expect((await store.quotesFor("h1")).map((q) => q.id)).toEqual(["b", "a"]);
    expect(await store.quote("d")).toEqual(quote("d", "h2", { silent: true }));
    expect(await store.quote("nope")).toBeNull();
    await store.dropQuotes(9);
    expect((await store.quotesFor("h1")).map((q) => q.id)).toEqual(["b"]);
  });

  test("one open payment for each payer, freed when it ends", async () => {
    await open();
    expect(await store.addPayment(payment("h1"))).toBe("added");
    expect(await store.addPayment(payment("h1"))).toBe("known");
    expect(await store.addPayment(payment("h2"))).toBe("busy");
    expect(await store.addPayment(payment("h3", { slot: null }))).toBe("added");
    expect(await store.addPayment(payment("h4", { slot: null }))).toBe("added");
    const done = await store.savePayment(payment("h1", { state: "claimed" }));
    expect(done).toMatchObject({ slot: null, version: 2 });
    expect(await store.addPayment(payment("h2"))).toBe("added");
    expect((await store.unfinished()).sort()).toEqual(["h2", "h3", "h4"]);
  });

  test("only the writer with the latest version wins", async () => {
    await open();
    await store.addPayment(payment("h1"));
    const row = await store.payment("h1");
    if (!row) throw new Error("missing");
    await store.savePayment({ ...row, askedAt: 7 });
    await expect(store.savePayment({ ...row, state: "returning" })).rejects.toBeInstanceOf(StaleRow);
    expect(await store.payment("h1")).toMatchObject({ askedAt: 7, state: "locked", version: 2 });
  });

  test("totals and the list come from finished real payments", async () => {
    await open();
    expect(await store.totals()).toEqual({ paid: 0, returned: 0, rehearsed: 0, stroops: "0", medianMs: null, received: 0, receivedStroops: "0" });
    const rows: Partial<PaymentRow>[] = [
      { state: "claimed", tookMs: 9000, updatedAt: 1 },
      { state: "claimed", tookMs: 7000, updatedAt: 2 },
      { state: "claimed", tookMs: 30_000, updatedAt: 3 },
      { state: "returned", updatedAt: 4 },
      { state: "returned", silent: true, updatedAt: 5 },
      { state: "failed", updatedAt: 6 },
      { state: "accepted", updatedAt: 7 },
    ];
    for (const [i, r] of rows.entries()) await store.addPayment(payment(`h${i}`, { slot: null, ...r }));
    expect(await store.totals()).toEqual({ paid: 3, returned: 1, rehearsed: 1, stroops: "120000000", medianMs: 9000, received: 0, receivedStroops: "0" });
    expect((await store.latest(3)).map((p) => p.hash)).toEqual(["h3", "h2", "h1"]);
  });

  test("notes", async () => {
    await open();
    expect(await store.note("cursor")).toBeNull();
    await store.setNote("cursor", "1");
    await store.setNote("cursor", "2");
    expect(await store.note("cursor")).toBe("2");
  });
  test("money in flight counts only real payments that are promised and not settled", async () => {
    await open();
    const rows: Partial<PaymentRow>[] = [
      { state: "locked", stroops: "1" },
      { state: "accepted", stroops: "20" },
      { state: "shop_paid", stroops: "300" },
      { state: "accepted", stroops: "4000", silent: true },
      { state: "claimed", stroops: "50000" },
    ];
    for (const [i, r] of rows.entries()) await store.addPayment(payment(`f${i}`, { slot: null, ...r }));
    expect(await store.openStroops()).toBe(320n);
  });

  test("a rehearsal left alone for a day drops out of the work list", async () => {
    await open();
    await store.addPayment(payment("old", { silent: true, slot: null, updatedAt: 100 }));
    await store.addPayment(payment("new", { silent: true, slot: null, updatedAt: 900 }));
    await store.addPayment(payment("real", { updatedAt: 50 }));
    expect((await store.unfinished(500)).sort()).toEqual(["new", "real"]);
    expect((await store.unfinished()).sort()).toEqual(["new", "old", "real"]);
  });

  test("another contract waits until the open payments are finished", async () => {
    await open();
    await checkContract(store, "CA", US);
    await store.setNote("events_cursor", "77");
    await checkContract(store, "CA", US);
    expect(await store.note("events_cursor")).toBe("77");
    await store.addPayment(payment("open"));
    await expect(checkContract(store, "CB", US)).rejects.toThrow(/still open/);
    await store.savePayment({ ...payment("open"), state: "claimed" });
    await checkContract(store, "CB", US);
    expect(await store.note("jar_contract")).toBe("CB");
    expect(await store.note("events_cursor")).toBe("");
  });

  test("another provider cannot use the same memory", async () => {
    await open();
    await checkContract(store, "CA", US);
    await expect(checkContract(store, "CA", PAYER)).rejects.toThrow(/belongs to the provider/);
  });
});

