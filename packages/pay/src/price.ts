// What the price guard sees right now. The contract `contracts/price` asks several oracles and takes the middle one.
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { Caller } from "./caller.ts";

const DECIMALS = 14;
/** How each kind of oracle is called. The contract stores only its address and its language. */
const NAMES: Record<string, string> = { Sep40: "Reflector", RedStone: "RedStone", Chainlink: "Chainlink" };

export interface GuardedPrice {
  /** What the contract would answer to the jar, or null when no two feeds agree. */
  usd: number | null;
  feeds: { name: string; usd: number | null; at: number | null }[];
}

export class PriceGuard extends Caller {
  async read(): Promise<GuardedPrice> {
    const bitcoin = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), nativeToScVal("BTC", { type: "symbol" })]);
    type Raw = { price: bigint; timestamp: bigint } | null;
    const [middle, quotes, feeds] = (await Promise.all([this.ask("lastprice", [bitcoin]), this.ask("quotes"), this.ask("feeds")])) as [Raw, Raw[], { source: [string] }[]];
    const usd = (p: Raw): number | null => p && Number(p.price) / 10 ** DECIMALS;
    return { usd: usd(middle), feeds: feeds.map((f, i) => ({ name: NAMES[f.source[0]] ?? f.source[0], usd: usd(quotes[i] ?? null), at: quotes[i] ? Number(quotes[i].timestamp) : null })) };
  }
}
