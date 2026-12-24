import { z } from "zod";
import { reasonOf, Refusal, remember, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

export interface Price {
  /** Dollars for one bitcoin with two decimals. One USDC counts as one dollar. */
  usdPerBtc: string;
  sources: string[];
  at: number;
}

export interface PriceSource {
  name: string;
  url: string;
  read(body: unknown): string;
}

const Coinbase = z.object({ data: z.object({ amount: z.string(), currency: z.literal("USD") }) });
const Kraken = z.object({ result: z.object({ XXBTZUSD: z.object({ c: z.array(z.string()).min(1) }) }) });
const Bitstamp = z.object({ last: z.string() });

/** The first two are asked every time. The last one steps in when one of them is silent. */
export const SOURCES: PriceSource[] = [
  {
    name: "coinbase",
    url: "https://api.coinbase.com/v2/prices/BTC-USD/spot",
    read: (b) => Coinbase.parse(b).data.amount,
  },
  {
    name: "kraken",
    url: "https://api.kraken.com/0/public/Ticker?pair=XBTUSD",
    read: (b) => Kraken.parse(b).result.XXBTZUSD.c[0] ?? "",
  },
  {
    name: "bitstamp",
    url: "https://www.bitstamp.net/api/v2/ticker/btcusd/",
    read: (b) => Bitstamp.parse(b).last,
  },
];

const KEEP_MS = 10_000;
const MAX_GAP = 0.005;

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const [low, high] = [sorted[mid - 1], sorted[mid]];
  if (high === undefined) throw new Error("no values");
  return sorted.length % 2 === 1 || low === undefined ? high : (low + high) / 2;
}

export class PriceDesk {
  /** The current price, or a Refusal when it is missing or the sources disagree. */
  readonly current: () => Promise<Price>;

  constructor(clock: Clock, log: Log, get: typeof fetch = fetch, sources: PriceSource[] = SOURCES) {
    const ask = async (s: PriceSource): Promise<{ name: string; value: number } | null> => {
      try {
        const answer = await get(s.url, { signal: AbortSignal.timeout(4000) });
        if (!answer.ok) throw new Error(`status ${answer.status}`);
        const value = Number(s.read(await answer.json()));
        if (!Number.isFinite(value) || value <= 0) throw new Error("not a price");
        return { name: s.name, value };
      } catch (e) {
        log("a price source did not answer", { source: s.name, reason: reasonOf(e) });
        return null;
      }
    };
    this.current = remember(KEEP_MS, clock, async () => {
      const found = (await Promise.all(sources.slice(0, 2).map(ask))).filter((p) => p !== null);
      for (const spare of sources.slice(2)) {
        if (found.length >= 2) break;
        const p = await ask(spare);
        if (p) found.push(p);
      }
      if (found.length < 2) throw new Refusal("not_ready", "There is no reliable market price right now.");
      const values = found.map((p) => p.value);
      if (Math.max(...values) / Math.min(...values) - 1 > MAX_GAP) {
        throw new Refusal("price_disagrees", "The price sources disagree right now. Try again in a moment.");
      }
      return { usdPerBtc: median(values).toFixed(2), sources: found.map((p) => p.name), at: seconds(clock.now()) };
    });
  }
}

const cents = (price: string): bigint => BigInt(price.replace(".", ""));
const upward = (a: bigint, b: bigint): bigint => (a + b - 1n) / b;

/** What the payer locks. Every division rounds up, so that dust never costs the provider. */
export function toStroops(msat: bigint, usdPerBtc: string, feeBps: number): { stroops: bigint; fee: bigint } {
  // msat / 1e11 bitcoin * cents / 100 dollars * 1e7 stroops
  const base = upward(msat * cents(usdPerBtc), 1_000_000n);
  const fee = upward(base * BigInt(feeBps), 10_000n);
  return { stroops: base + fee, fee };
}

export const toSats = (stroops: bigint, usdPerBtc: string): bigint => (stroops * 1000n) / cents(usdPerBtc);

/** What a Lightning wallet sends so that the receiver gets `stroops`. Rounds up, so dust never costs the provider. */
export function toSatsFor(stroops: bigint, usdPerBtc: string, feeBps: number): { sats: bigint; feeStroops: bigint } {
  const feeStroops = upward(stroops * BigInt(feeBps), 10_000n);
  // (stroops + fee) / 1e7 dollars, at cents / 100 dollars per bitcoin, times 1e8 sats
  return { sats: upward((stroops + feeStroops) * 1000n, cents(usdPerBtc)), feeStroops };
}
