import { expect, test } from "vitest";
import { PriceDesk, toSats, toStroops } from "../src/price.ts";
import { FakeClock } from "./fakes.ts";

/** Answers like the three public price pages. Null means that the page is down. */
function desk(prices: { coinbase: string | null; kraken: string | null; bitstamp: string | null }) {
  const asked: string[] = [];
  const clock = new FakeClock();
  const get = (input: string | URL | Request): Promise<Response> => {
    const host = new URL(input).host;
    const name = host.includes("coinbase") ? "coinbase" : host.includes("kraken") ? "kraken" : "bitstamp";
    asked.push(name);
    const p = prices[name];
    if (p === null) return Promise.reject(new Error("down"));
    const bodies = {
      coinbase: { data: { amount: p, base: "BTC", currency: "USD" } },
      kraken: { error: [], result: { XXBTZUSD: { c: [p, "0.1"] } } },
      bitstamp: { last: p },
    };
    return Promise.resolve(Response.json(bodies[name]));
  };
  return { desk: new PriceDesk(clock, () => undefined, get), asked, clock, prices };
}

test("the middle of two sources", async () => {
  const d = desk({ coinbase: "48400.00", kraken: "48422.40", bitstamp: "1" });
  expect(await d.desk.current()).toMatchObject({ usdPerBtc: "48411.20", sources: ["coinbase", "kraken"] });
  expect(d.asked).toEqual(["coinbase", "kraken"]);
});

test("a gap above half a percent is refused", async () => {
  await expect(desk({ coinbase: "48000", kraken: "48250", bitstamp: null }).desk.current()).rejects.toMatchObject({
    code: "price_disagrees",
  });
  const near = desk({ coinbase: "48000", kraken: "48239", bitstamp: null });
  expect((await near.desk.current()).usdPerBtc).toBe("48119.50");
});

test("the spare source steps in, but one source alone is not enough", async () => {
  const d = desk({ coinbase: null, kraken: "48000", bitstamp: "48010" });
  expect((await d.desk.current()).sources).toEqual(["kraken", "bitstamp"]);
  await expect(desk({ coinbase: null, kraken: "48000", bitstamp: null }).desk.current()).rejects.toMatchObject({
    code: "not_ready",
  });
});

test("one answer serves everybody for ten seconds", async () => {
  const d = desk({ coinbase: "48000", kraken: "48000", bitstamp: null });
  await Promise.all([d.desk.current(), d.desk.current()]);
  d.clock.ms += 9999;
  await d.desk.current();
  expect(d.asked).toHaveLength(2);
  d.clock.ms += 1;
  await d.desk.current();
  expect(d.asked).toHaveLength(4);
});

test("dollars round up, sats round down", () => {
  // 8262 sats at 48411.20 are 3.99973334 dollars.
  expect(toStroops(8_262_000n, "48411.20", 100)).toEqual({ stroops: 40_397_308n, fee: 399_974n });
  expect(toStroops(1n, "48411.20", 0)).toEqual({ stroops: 5n, fee: 0n });
  expect(toSats(40_000_000n, "48411.20")).toBe(8262n);
});
