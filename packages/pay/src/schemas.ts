// The shapes that travel between a wallet and a provider. Both sides check them with the same rules.
import { z } from "zod";

const hex32 = z.string().regex(/^[0-9a-f]{64}$/, "must be 32 bytes in hex");
const stroops = z.string().regex(/^\d{1,19}$/, "must be a whole number of stroops");
const account = z.string().regex(/^G[A-Z2-7]{55}$/, "must be a Stellar account");
const contract = z.string().regex(/^C[A-Z2-7]{55}$/, "must be a Stellar contract");
/** A person's account: a classic one (G...) or a contract account (C...), such as one opened with a passkey. */
const holder = z.string().regex(/^[GC][A-Z2-7]{55}$/, "must be a Stellar account");
const seconds = z.number().int().nonnegative();
const dollars = z.string().regex(/^\d+(\.\d+)?$/, "must be a price");

export const QuoteSchema = z.object({
  id: z.string().min(1),
  hash: hex32,
  sats: z.number().int().positive(),
  /** Everything the payer locks, with the fee inside. */
  stroops,
  feeStroops: stroops,
  usdPerBtc: dollars,
  expiresAt: seconds,
  acceptSeconds: z.number().int().positive(),
  refundSeconds: z.number().int().positive(),
  contract,
  provider: account,
  token: contract,
  memo: z.string(),
  /** True for a rehearsal: the provider stays silent on purpose. */
  silent: z.boolean().optional(),
});
export type Quote = z.infer<typeof QuoteSchema>;

export const PaymentStateSchema = z.enum([
  "quoted",
  "locked",
  "accepted",
  "shop_paid",
  "claimed",
  "returning",
  "returned",
  "failed",
]);
export type PaymentState = z.infer<typeof PaymentStateSchema>;

export const StepSchema = z.object({
  name: z.enum(["locked", "accepted", "shop_paid", "claimed", "returned"]),
  at: seconds,
  tx: hex32.optional(),
  secret: hex32.optional(),
  routingFeeMsat: z.number().int().nonnegative().optional(),
});
export type Step = z.infer<typeof StepSchema>;

export const PaymentSchema = z.object({
  hash: hex32,
  state: PaymentStateSchema,
  sats: z.number().int().positive(),
  stroops,
  /** Null until the lock is on the ledger. Left out of the public list. */
  payer: holder.nullable().optional(),
  memo: z.string(),
  createdAt: seconds,
  updatedAt: seconds,
  steps: z.array(StepSchema),
  error: z.string().nullable(),
});
export type Payment = z.infer<typeof PaymentSchema>;

export const StatusSchema = z.object({
  network: z.string(),
  lightning: z.string(),
  ready: z.boolean(),
  reason: z.string().nullable(),
  contract,
  provider: account,
  token: contract,
  canSendSats: z.number().int().nonnegative(),
  height: z.number().int().nonnegative().nullable(),
  /** The provider's Lightning node, so a receiver can check whose invoice it gets. */
  nodeId: z.string().nullable().optional(),
  canReceiveSats: z.number().int().nonnegative().optional(),
  price: z.object({ usdPerBtc: dollars, sources: z.array(z.string()), at: seconds }).nullable(),
  limits: z.object({
    minStroops: stroops,
    maxStroops: stroops,
    acceptSeconds: z.number().int(),
    refundSeconds: z.number().int(),
    quoteSeconds: z.number().int(),
    feeBps: z.number().int(),
  }),
  totals: z.object({
    paid: z.number().int(),
    returned: z.number().int(),
    rehearsed: z.number().int().optional(),
    stroops,
    medianMs: z.number().int().nullable(),
    received: z.number().int().optional(),
    receivedStroops: stroops.optional(),
  }),
  /** On a test network: what the demo customer can still spend on receive codes. */
  demo: z.object({ sats: z.number().int().nonnegative(), maxStroops: stroops }).nullable().optional(),
  /** Set where the provider also pays small invoices for visitors, out of an account of its own. */
  house: z.object({ payer: account, maxSats: z.number().int().positive(), left: z.number().int().nonnegative() }).nullable().optional(),
  /** Set where the provider keeps tabs. */
  tab: z
    .object({
      contract,
      /** The smallest and the largest tab, and the largest single purchase. */
      minStroops: stroops,
      maxStroops: stroops,
      purchaseStroops: stroops,
      /** What was bought from tabs so far, and how many are open. */
      purchases: z.number().int().nonnegative(),
      stroops,
      open: z.number().int().nonnegative(),
      /** From the voucher to the shop's secret, the middle one of the last hundred. */
      medianMs: z.number().int().nonnegative().nullable().optional(),
    })
    .nullable()
    .optional(),
});
export type Status = z.infer<typeof StatusSchema>;

export const QuoteRequestSchema = z.object({ invoice: z.string().min(1).max(7100) });
export const PayRequestSchema = z.object({ quote: z.string().min(1).max(64), payer: holder });
export const ShopRequestSchema = z.union([
  z.strictObject({ sats: z.number().int().positive().max(100_000_000) }),
  // Only things on the demo shop's menu, because the name ends up on the public list of payments.
  z.strictObject({ stroops, item: z.enum(["flat_whites", "espresso"]).optional() }),
]);
export type ShopRequest = z.infer<typeof ShopRequestSchema>;

export const ShopInvoiceSchema = z.object({ invoice: z.string(), check: z.url(), wallet: z.string() });
export type ShopInvoice = z.infer<typeof ShopInvoiceSchema>;

/** What the shop's own wallet says about its invoice. */
export const ShopCheckSchema = z.object({ state: z.enum(["UNPAID", "PAID", "ISSUED"]) });

export const ErrorCodeSchema = z.enum([
  "bad_invoice",
  "wrong_network",
  "no_amount",
  "too_small",
  "too_large",
  "expires_soon",
  "already_used",
  "already_paid",
  "not_ready",
  "price_disagrees",
  "busy_payer",
  "bad_request",
  "unknown_quote",
  "wrong_payer",
  "not_found",
  "too_many_requests",
  "server_error",
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;
export const ErrorSchema = z.object({ error: ErrorCodeSchema, message: z.string() });

export const isFinal = (state: PaymentState): boolean =>
  state === "claimed" || state === "returned" || state === "failed";
