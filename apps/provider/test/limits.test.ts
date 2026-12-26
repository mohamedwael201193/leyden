import { beforeEach, describe, expect, test } from "vitest";
import { Engine } from "../src/engine.ts";
import { quoteFor } from "../src/scanner.ts";
import type { QuoteRow } from "../src/store.ts";
import { reasonOf } from "../src/tools.ts";
import { makeWorld, PAYER } from "./fakes.ts";
import type { World } from "./fakes.ts";

let w: World;
beforeEach(async () => {
  w = await makeWorld();
});

test("too much in flight: no promise, and the dollars go back when the time runs out", async () => {
  const engine = new Engine({ ...w.parts, config: { ...w.parts.config, maxOpenStroops: 1 } });
  const quote = await w.quote();
  w.ledger.lock(quote.hash);
  await engine.begin(quote, PAYER);
  await engine.settled(quote.hash);
  expect(await w.store.payment(quote.hash)).toMatchObject({ state: "returned" });
  expect(w.ledger.calls).toEqual(["give_back"]);
  expect(w.node.orders).toEqual([]);
});

describe("the scanner's choice of quote", () => {
  const q = (id: string, createdAt: number, stroops: string, expiresAt = createdAt + 60): QuoteRow =>
    ({ id, createdAt, stroops, expiresAt }) as QuoteRow;

  test("a stranger's later and dearer quote does not spoil the payer's lock", () => {
    // Newest first, as the store gives them.
    const quotes = [q("stranger", 120, "41000000"), q("payer", 100, "40000000")];
    expect(quoteFor(quotes, { at: 130, amount: 40_000_000n })?.id).toBe("payer");
  });

  test("a stranger's own bill with the same hash does not get the payer's lock", () => {
    const quotes = [{ ...q("stranger", 120, "40000000"), node: "03" }, { ...q("payer", 100, "40000000"), node: "02" }];
    expect(quoteFor(quotes, { at: 130, amount: 40_000_000n, node: "02" })?.id).toBe("payer");
    expect(quoteFor(quotes, { at: 130, amount: 40_000_000n, node: "04" })).toBeUndefined();
  });

  test("a quote that came after the lock or ran out long before it is not chosen", () => {
    const quotes = [q("after", 200, "1"), q("fits", 100, "1"), q("old", 10, "1")];
    expect(quoteFor(quotes, { at: 150, amount: 5n })?.id).toBe("fits");
    expect(quoteFor([q("old", 10, "1")], { at: 500, amount: 5n })?.id).toBe("old");
  });

  test("without an amount the newest quote in time is chosen", () => {
    expect(quoteFor([q("b", 100, "9"), q("a", 90, "1")], { at: 110 })?.id).toBe("b");
  });
});

test("logs never name a host or an address", () => {
  const link = ["pg", "://", "reader", "@", "db-b.example", "/shop"].join("");
  const e = new Error(`getaddrinfo ENOTFOUND db-a.example.net connect 10.0.0.12:5432 ${link} host "db-c.example"`);
  const said = reasonOf(e);
  expect(said).not.toMatch(/db-a|10\.0\.0\.12|reader|db-b|db-c/);
  expect(said).toContain("ENOTFOUND <host>");
});
