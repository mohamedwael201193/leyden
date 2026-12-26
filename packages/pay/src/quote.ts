import type { Invoice } from "./bolt11.ts";
import type { Quote } from "./schemas.ts";

export type QuoteProblemCode =
  | "hash_differs"
  | "sats_differ"
  | "price_too_far"
  | "no_market_price"
  | "expired"
  | "lock_too_long";

export interface QuoteProblem {
  code: QuoteProblemCode;
  message: string;
}

export type QuoteCheck =
  | { ok: true; percent: number }
  | { ok: false; percent: number | null; problems: QuoteProblem[] };

/** The furthest a quote may be from the market, with every fee inside. */
export const MAX_PERCENT = 2.5;
/** A provider that stays silent holds the dollars for this long. */
export const MAX_ACCEPT_SECONDS = 180;
export const MAX_REFUND_SECONDS = 48 * 3600;

/** How far the quote is from the market in percent. Above zero means the payer pays more. */
function difference(msat: bigint, stroops: string, usdPerBtc: number): number {
  const market = (Number(msat) / 1e11) * usdPerBtc;
  return Math.round((Number(stroops) / 1e7 / market - 1) * 100_000) / 1000;
}

/**
 * Compares a quote with the invoice and with a market price that the wallet fetched on its own.
 * Nothing here depends on the provider being honest.
 */
export function checkQuote(
  invoice: Pick<Invoice, "hash" | "msat" | "expiresAt">,
  quote: Quote,
  marketPrice: string | number,
  now: number = Math.floor(Date.now() / 1000),
): QuoteCheck {
  const problems: QuoteProblem[] = [];
  const add = (code: QuoteProblemCode, message: string): number => problems.push({ code, message });

  if (quote.hash !== invoice.hash) add("hash_differs", "The quote is for a different invoice.");
  const sats = invoice.msat === null ? null : (invoice.msat + 999n) / 1000n;
  if (sats === null || BigInt(quote.sats) !== sats) {
    add("sats_differ", "The quote pays the shop a different amount than the invoice asks for.");
  }
  const price = Number(marketPrice);
  let percent: number | null = null;
  if (invoice.msat !== null && Number.isFinite(price) && price > 0) {
    percent = difference(invoice.msat, quote.stroops, price);
    if (Math.abs(percent) > MAX_PERCENT) {
      const side = percent > 0 ? "above" : "below";
      add("price_too_far", `The quote is ${Math.abs(percent).toFixed(1)}% ${side} the market price.`);
    }
  } else {
    add("no_market_price", "There is no market price to compare the quote with.");
  }
  if (now >= quote.expiresAt) add("expired", "The quote has expired. Ask for a new one.");
  if (now >= invoice.expiresAt) add("expired", "The invoice has expired. Ask the shop for a new one.");
  if (quote.acceptSeconds > MAX_ACCEPT_SECONDS || quote.refundSeconds > MAX_REFUND_SECONDS) {
    add("lock_too_long", "The quote would lock your dollars for too long.");
  }
  if (problems.length > 0 || percent === null) return { ok: false, percent, problems };
  return { ok: true, percent };
}
