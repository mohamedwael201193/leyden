// Asking every provider on the ledger for its price. Nobody has to know a provider in advance.
import { safeUrl } from "./address.ts";
import type { Invoice } from "./bolt11.ts";
import { ProviderClient, ProviderError } from "./client.ts";
import { freeBond } from "./jar.ts";
import type { Listed } from "./jar.ts";
import { checkQuote } from "./quote.ts";
import type { QuoteCheck } from "./quote.ts";
import type { Quote } from "./schemas.ts";

export interface Bid {
  provider: Listed;
  quote: Quote;
  check: QuoteCheck;
}
/** Why a provider is not in the list of prices, in a sentence for people. */
export interface NoBid {
  provider: Listed;
  reason: string;
}

/** Everything beyond this is a stranger wasting our time. */
const MOST_ASKED = 12;
/** A provider loses this part of a payment when it breaks its promise, so it needs that much of its bond free. */
const STAKE = 10n;

/** Of those, this many are picked by chance, so that nobody can push all others off the list with a few large bonds. */
const BY_CHANCE = 4;

/** Strangers wrote these addresses. Only real web addresses, so that none points into the payer's own network. */
const isWeb = (url: string): boolean => {
  try {
    safeUrl(url);
    return true;
  } catch {
    return false;
  }
};

/** The providers worth asking: a web address and a free bond, fewer broken promises first and then the larger bond. */
export function worthAsking(listed: readonly Listed[], chance: () => number = Math.random): Listed[] {
  const good = listed
    .filter((p) => isWeb(p.url) && freeBond(p) > 0n)
    .sort((a, b) => a.broken - b.broken || Number(freeBond(b) - freeBond(a)));
  if (good.length <= MOST_ASKED) return good;
  const rest = good.slice(MOST_ASKED - BY_CHANCE);
  const lucky = Array.from({ length: BY_CHANCE }, () => rest.splice(Math.floor(chance() * rest.length), 1)[0] as Listed);
  return [...good.slice(0, MOST_ASKED - BY_CHANCE), ...lucky];
}

/**
 * Asks all of them at once and returns the good prices, the best one first. A slow provider costs only its own place:
 * after `patience` milliseconds the ones that have answered are enough.
 */
export async function askMarket(
  listed: readonly Listed[],
  invoice: Invoice,
  marketPrice: string | number,
  options: { patience?: number; ask?: (url: string, invoice: string) => Promise<Quote> } = {},
): Promise<{ bids: Bid[]; others: NoBid[] }> {
  const { patience = 6_000, ask = (url: string, text: string) => new ProviderClient(url).quote(text) } = options;
  const bids: Bid[] = [];
  const others: NoBid[] = [];
  const one = async (provider: Listed): Promise<Bid | NoBid> => {
    const late = new Promise<never>((_, no) => {
      setTimeout(() => { no(new ProviderError("unreachable", "It did not answer in time.")); }, patience);
    });
    try {
      const quote = await Promise.race([ask(provider.url, invoice.text), late]);
      // A web address that quotes for somebody else would earn that provider a bad name.
      if (quote.provider !== provider.address) return { provider, reason: "It quoted for another account." };
      if (BigInt(quote.stroops) / STAKE > freeBond(provider)) return { provider, reason: "Its bond is too small for this payment." };
      const check = checkQuote(invoice, quote, marketPrice);
      return check.ok ? { provider, quote, check } : { provider, reason: check.problems[0]?.message ?? "Its quote is not good." };
    } catch (e) {
      return { provider, reason: e instanceof ProviderError ? e.message : "It gave an answer that we cannot read." };
    }
  };
  for (const found of await Promise.all(worthAsking(listed).map(one))) {
    if ("quote" in found) bids.push(found);
    else others.push(found);
  }
  bids.sort((a, b) => Number(BigInt(a.quote.stroops) - BigInt(b.quote.stroops)) || a.provider.broken - b.provider.broken);
  return { bids, others };
}
