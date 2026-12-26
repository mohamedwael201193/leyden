// Receiving: a Lightning wallet pays, and the receiver gets Stellar dollars. The receiver picks the secret,
// so the provider can only take the Lightning payment after the receiver has taken the dollars.
import { z } from "zod";
import { decodeInvoice, InvoiceError } from "./bolt11.ts";
import { toHex } from "./hex.ts";
import { MAX_PERCENT } from "./quote.ts";

const hex32 = z.string().regex(/^[0-9a-f]{64}$/, "must be 32 bytes in hex");
const stroops = z.string().regex(/^\d{1,19}$/, "must be a whole number of stroops");
const account = z.string().regex(/^G[A-Z2-7]{55}$/, "must be a Stellar account");
/** The receiver may also be a contract account (C...), such as one opened with a passkey. */
const holder = z.string().regex(/^[GC][A-Z2-7]{55}$/, "must be a Stellar account");
const contract = z.string().regex(/^C[A-Z2-7]{55}$/, "must be a Stellar contract");
const seconds = z.number().int().nonnegative();
const dollars = z.string().regex(/^\d+(\.\d+)?$/, "must be a price");

/** The receiver keeps the secret. Only its hash leaves the browser. */
export const ReceiveRequestSchema = z.strictObject({ hash: hex32, stroops, payee: holder });
export type ReceiveRequest = z.infer<typeof ReceiveRequestSchema>;

export const OfferSchema = z.object({
  hash: hex32,
  /** A Lightning invoice for the receiver's hash. Any Lightning wallet can pay it. */
  invoice: z.string(),
  sats: z.number().int().positive(),
  /** What the receiver gets in the jar. The fee is already taken out. */
  stroops,
  feeStroops: stroops,
  usdPerBtc: dollars,
  /** The invoice stops working at this moment. */
  expiresAt: seconds,
  /** After the dollars are in the jar, the receiver has this long to take them. */
  windowSeconds: z.number().int().positive(),
  nodeId: z.string().regex(/^0[23][0-9a-f]{64}$/),
  contract,
  provider: account,
  token: contract,
  payee: holder,
});
export type Offer = z.infer<typeof OfferSchema>;

export const ReceiptStateSchema = z.enum([
  /** Waiting for a Lightning wallet to pay. */
  "invoiced",
  /** The Lightning payment arrived and waits for the secret. The provider puts the dollars in the jar. */
  "held",
  /** The dollars are in the jar for the receiver. */
  "locked",
  /** The receiver took the dollars, so the secret is public. The provider takes the Lightning payment. */
  "opened",
  /** Both sides have their money. */
  "settled",
  /** The receiver did not take the dollars in time. They go back to the provider. */
  "returning",
  /** The dollars went back to the provider and the Lightning payment back to its payer. */
  "returned",
  /** Nobody paid the invoice in time. */
  "expired",
  "failed",
]);
export type ReceiptState = z.infer<typeof ReceiptStateSchema>;

export const ReceiptStepSchema = z.object({
  name: z.enum(["held", "locked", "opened", "settled", "returned"]),
  at: seconds,
  tx: hex32.optional(),
  sats: z.number().int().nonnegative().optional(),
});
export type ReceiptStep = z.infer<typeof ReceiptStepSchema>;

export const ReceiptSchema = z.object({
  hash: hex32,
  state: ReceiptStateSchema,
  sats: z.number().int().positive(),
  stroops,
  payee: holder,
  /** The last moment to take the dollars from the jar, once they are there. */
  takeBy: seconds.nullable(),
  createdAt: seconds,
  updatedAt: seconds,
  steps: z.array(ReceiptStepSchema),
  error: z.string().nullable(),
});
export type Receipt = z.infer<typeof ReceiptSchema>;

export const isReceiptFinal = (state: ReceiptState): boolean =>
  state === "settled" || state === "returned" || state === "expired" || state === "failed";

/** A fresh secret and its SHA-256, both in hex. */
export async function newSecret(): Promise<{ secret: string; hash: string }> {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", secret));
  return { secret: toHex(secret), hash: toHex(hash) };
}

export type OfferProblemCode = "hash_differs" | "amount_differs" | "wrong_node" | "price_too_far" | "no_market_price" | "expired" | "wrong_payee" | "bad_invoice" | "window_too_short";
export type OfferCheck =
  | { ok: true; percent: number }
  | { ok: false; percent: number | null; problems: { code: OfferProblemCode; message: string }[] };

/**
 * Checks an offer against what the receiver asked for, the provider's node and a market price that the
 * browser fetched on its own. Nothing here depends on the provider being honest.
 */
export function checkOffer(
  offer: Offer,
  asked: ReceiveRequest,
  marketPrice: string | number,
  expect: { nodeId?: string | null; contract: string; token: string },
  now: number = Math.floor(Date.now() / 1000),
): OfferCheck {
  const problems: { code: OfferProblemCode; message: string }[] = [];
  const add = (code: OfferProblemCode, message: string): number => problems.push({ code, message });
  let percent: number | null = null;
  try {
    const invoice = decodeInvoice(offer.invoice);
    if (invoice.hash !== asked.hash || offer.hash !== asked.hash) add("hash_differs", "The invoice is not for your secret.");
    if (invoice.msat === null || invoice.msat !== BigInt(offer.sats) * 1000n) {
      add("amount_differs", "The invoice asks for another amount than the offer says.");
    }
    if (invoice.payee !== offer.nodeId || (expect.nodeId && expect.nodeId !== offer.nodeId)) {
      add("wrong_node", "The invoice belongs to another Lightning node than the provider's.");
    }
    if (now >= invoice.expiresAt || now >= offer.expiresAt) add("expired", "The invoice has expired. Ask for a new one.");
  } catch (e) {
    add("bad_invoice", e instanceof InvoiceError ? e.message : "The invoice cannot be read.");
  }
  if (offer.stroops !== asked.stroops) add("amount_differs", "The offer gives another amount than you asked for.");
  if (offer.payee !== asked.payee) add("wrong_payee", "The offer pays another account.");
  if (offer.contract !== expect.contract || offer.token !== expect.token) add("wrong_payee", "The offer names another contract or token.");
  if (offer.windowSeconds < 60) add("window_too_short", "The offer leaves too little time to take the dollars.");
  const price = Number(marketPrice);
  if (Number.isFinite(price) && price > 0) {
    // What the receiver gets against what the sats are worth. A fee makes this a little below zero.
    const worth = (offer.sats / 1e8) * price;
    percent = Math.round((Number(offer.stroops) / 1e7 / worth - 1) * 100_000) / 1000;
    if (percent < -MAX_PERCENT) add("price_too_far", `You would get ${Math.abs(percent).toFixed(1)}% less than the sats are worth.`);
  } else {
    add("no_market_price", "There is no market price to compare the offer with.");
  }
  if (problems.length > 0 || percent === null) return { ok: false, percent, problems };
  return { ok: true, percent };
}

/** A person has to approve the transaction, and a busy ledger may take some rounds until it is in. */
const TAKE_SECONDS = 45;

/** Why the receiver should not open this lock yet, or null when it is safe to take the dollars now. */
export function whyNotTake(
  lock: { payer: string; payee: string; amount: bigint; acceptBy: number; state: string } | null,
  offer: Pick<Offer, "payee" | "stroops">,
  ledgerNow: number,
): string | null {
  if (!lock) return "The dollars are not in the jar yet.";
  if (lock.payee !== offer.payee) return "The jar would pay another account.";
  if (lock.amount < BigInt(offer.stroops)) return "The jar holds less than the offer said.";
  if (lock.state !== "waiting") return "The jar is no longer open for you.";
  // The secret becomes public with the transaction, so it must land well before the deadline.
  if (lock.acceptBy - ledgerNow < TAKE_SECONDS) return "Too little time is left to take the dollars safely.";
  return null;
}
