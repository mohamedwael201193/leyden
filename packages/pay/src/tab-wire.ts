// What a payer and a provider send each other about a tab. Both sides check it with the same rules.
import { z } from "zod";

const hex32 = z.string().regex(/^[0-9a-f]{64}$/, "must be 32 bytes in hex");
const hex64 = z.string().regex(/^[0-9a-f]{128}$/, "must be 64 bytes in hex");
const stroops = z.string().regex(/^\d{1,19}$/, "must be a whole number of stroops");
const seconds = z.number().int().nonnegative();

export const VoucherSchema = z.object({
  /** Everything that was bought before, and how many purchases it was. */
  spent: stroops,
  count: z.number().int().nonnegative().max(0xffff_ffff),
  /** What this purchase costs, and the hash in the shop's invoice. */
  more: stroops,
  hash: hex32,
  signature: hex64,
});
export type Voucher = z.infer<typeof VoucherSchema>;

export const PurchaseSchema = z.object({
  hash: hex32,
  state: z.enum(["pending", "paid", "failed"]),
  voucher: VoucherSchema,
  /** The shop's receipt. */
  secret: hex32.nullable(),
  error: z.string().nullable(),
  routingFeeMsat: z.number().int().nonnegative().nullable(),
  tookMs: z.number().int().nonnegative().nullable(),
});
export type Purchase = z.infer<typeof PurchaseSchema>;

export const TabViewSchema = z.object({
  id: hex32,
  state: z.enum(["open", "closing", "closed"]),
  amount: stroops,
  until: seconds,
  /** The purchase that proves how much was spent, and the one after it, if there is one. */
  best: PurchaseSchema.nullable(),
  last: PurchaseSchema.nullable(),
  /** The transaction that closed the tab. */
  tx: hex32.nullable(),
});
export type TabView = z.infer<typeof TabViewSchema>;

export const TabPriceSchema = z.object({
  hash: hex32,
  sats: z.number().int().positive(),
  stroops,
  usdPerBtc: z.string().regex(/^\d+(\.\d+)?$/),
  expiresAt: seconds,
});
export type TabPrice = z.infer<typeof TabPriceSchema>;

const invoice = z.string().min(1).max(7100);
export const TabPriceRequestSchema = z.object({ tab: hex32, invoice });
export const TabBuyRequestSchema = z.object({ tab: hex32, invoice, voucher: VoucherSchema });
/** Only the tab's own key may look, because the answer has receipts in it. */
export const TabLookRequestSchema = z.object({ tab: hex32, at: seconds, signature: hex64 });
export const TabCloseRequestSchema = z.object({ tab: hex32, voucher: VoucherSchema });
