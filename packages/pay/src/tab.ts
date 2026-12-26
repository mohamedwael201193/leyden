// A tab: dollars once, and then many small Lightning purchases without a transaction for each of them.
//
// The contract `contracts/tab` keeps the dollars. For each purchase the payer's key signs a voucher that counts only
// together with the secret of the shop's invoice, so nobody has to trust anybody. This file is the payer's side of it, and
// the few rules that both sides share.
import { ed25519 } from "@noble/curves/ed25519.js";
import { concatBytes, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { hash, Keypair, scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
import { z } from "zod";
import { decodeInvoice } from "./bolt11.ts";
import type { Invoice } from "./bolt11.ts";
import { accountArg, amountArg, Caller, countArg, hashArg, intoContract, SIGNING_SECONDS, timeArg } from "./caller.ts";
import type { SmartPayer, Unsigned } from "./caller.ts";
import { ProviderClient, ProviderError } from "./client.ts";
import { toHex } from "./hex.ts";
import { prepareCall } from "./ledger.ts";
import type { CallShape } from "./ledger.ts";
import { MAX_PERCENT } from "./quote.ts";
import { checkReceipt } from "./receipt.ts";
import type { Status } from "./schemas.ts";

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

/** What a provider offers for tabs. */
export type TabOffer = Pick<NonNullable<Status["tab"]>, "contract" | "minStroops" | "maxStroops" | "purchaseStroops">;

const invoice = z.string().min(1).max(7100);
export const TabPriceRequestSchema = z.object({ tab: hex32, invoice });
export const TabBuyRequestSchema = z.object({ tab: hex32, invoice, voucher: VoucherSchema });
/** Only the tab's own key may look, because the answer has receipts in it. */
export const TabLookRequestSchema = z.object({ tab: hex32, at: seconds, signature: hex64 });
export const TabCloseRequestSchema = z.object({ tab: hex32, voucher: VoucherSchema });

// --- the words that a key signs

const VOUCHER = "Leyden tab, voucher 1";
const LOOK = "Leyden tab, look 1";
/** The last voucher of a tab buys nothing. */
export const NOTHING = "0".repeat(64);

/** Where a tab is. Its words name all of this, so a signature is worth nothing anywhere else. */
export interface TabPlace {
  networkPassphrase: string;
  /** The tab contract, C... */
  contract: string;
  /** The public key of the vouchers, in hex. */
  id: string;
}

const number = (n: bigint, bytes: number): Uint8Array => hexToBytes(n.toString(16).padStart(bytes * 2, "0"));
const place = (p: TabPlace): Uint8Array => concatBytes(hash(utf8ToBytes(p.networkPassphrase)), utf8ToBytes(p.contract), hexToBytes(p.id));

/** The same bytes as in the contract: every part has a fixed length. */
export const voucherWords = (p: TabPlace, v: Omit<Voucher, "signature">): Uint8Array =>
  concatBytes(utf8ToBytes(VOUCHER), place(p), number(BigInt(v.spent), 16), number(BigInt(v.count), 4), number(BigInt(v.more), 16), hexToBytes(v.hash));
export const lookWords = (p: TabPlace, at: number): Uint8Array => concatBytes(utf8ToBytes(LOOK), place(p), number(BigInt(at), 8));

const signedBy = (id: string, words: Uint8Array, signature: string): boolean => {
  try {
    return ed25519.verify(hexToBytes(signature), words, hexToBytes(id), { zip215: false });
  } catch {
    return false;
  }
};
export const checkVoucher = (p: TabPlace, v: Voucher): boolean => signedBy(p.id, voucherWords(p, v), v.signature);
export const checkLook = (p: TabPlace, at: number, signature: string): boolean => signedBy(p.id, lookWords(p, at), signature);

/** What a purchase has added up to. */
export const worth = (p: Purchase | null): { spent: bigint; count: number } =>
  p === null ? { spent: 0n, count: 0 } : p.state === "paid" ? { spent: BigInt(p.voucher.spent) + BigInt(p.voucher.more), count: p.voucher.count + 1 } : { spent: BigInt(p.voucher.spent), count: p.voucher.count };

// --- the contract

export interface Tab {
  payer: string;
  provider: string;
  /** What is still in the contract. */
  amount: bigint;
  until: number;
  open: boolean;
  /** The part that waits for the secret behind `hash`. */
  held: bigint;
  hash: string;
}

const voucherArg = (v: Voucher): xdr.ScVal =>
  xdr.ScVal.scvMap(
    ([["count", countArg(v.count)], ["hash", hashArg(v.hash)], ["more", amountArg(v.more)], ["signature", hashArg(v.signature)], ["spent", amountArg(v.spent)]] as const).map(
      ([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val }),
    ),
  );
const maybe = (v: xdr.ScVal | null): xdr.ScVal => v ?? xdr.ScVal.scvVoid();

/** The tab contract as a wallet and a provider see it. */
export class TabDesk extends Caller {
  /** The tab of this key as the ledger has it now, or null. */
  async read(id: string): Promise<Tab | null> {
    const raw = (await this.ask("get", [hashArg(id)])) as (Omit<Tab, "until" | "hash"> & { until: bigint; hash: Uint8Array }) | null;
    return raw && { payer: raw.payer, provider: raw.provider, amount: raw.amount, until: Number(raw.until), open: raw.open, held: raw.held, hash: toHex(raw.hash) };
  }

  async token(): Promise<string> {
    return (await this.ask("token")) as string;
  }

  /** Puts dollars on a tab with a provider. `id` is the public key that will sign the vouchers. */
  async open(payer: string, provider: string, id: string, amount: bigint, lastsSeconds: number, smart?: SmartPayer): Promise<Unsigned> {
    const until = (await this.now()) + lastsSeconds;
    const { contract, token } = this.config;
    const operation = this.contract.call("open", accountArg(payer), accountArg(provider), hashArg(id), amountArg(amount), timeArg(until));
    return this.#signed(payer, operation, { contract, function: "open", inside: [intoContract(token, payer, contract, amount)] }, smart);
  }

  /** The payer wants the rest back. The provider then has one more hour to close. */
  hurry(payer: string, id: string, smart?: SmartPayer): Promise<Unsigned> {
    return this.#signed(payer, this.contract.call("hurry", hashArg(id)), { contract: this.config.contract, function: "hurry" }, smart);
  }

  /** The way back when the time is over. Any account may send it; the dollars only go to the payer. */
  refund(id: string, caller: string): Promise<Unsigned> {
    return this.anybody(caller, this.contract.call("refund", hashArg(id)));
  }

  /** What a provider sends. */
  closing(id: string, voucher: Voucher | null, secret: string | null): xdr.Operation {
    return this.contract.call("close", hashArg(id), maybe(voucher && voucherArg(voucher)), maybe(secret === null ? null : hashArg(secret)));
  }
  claiming(id: string, secret: string): xdr.Operation {
    return this.contract.call("claim", hashArg(id), hashArg(secret));
  }
  givingBack(id: string): xdr.Operation {
    return this.contract.call("give_back", hashArg(id));
  }

  async #signed(payer: string, operation: xdr.Operation, permission: CallShape, smart?: SmartPayer): Promise<Unsigned> {
    const transaction = await prepareCall(this.server, {
      source: await this.account(smart?.feePayer ?? payer),
      ...(smart ? { smart: { address: payer, signAuth: smart.signAuth } } : {}),
      operation,
      networkPassphrase: this.config.networkPassphrase,
      validUntil: (await this.now()) + SIGNING_SECONDS,
      permission,
    });
    return { transaction, xdr: transaction.toXdr() };
  }
}

/** Reads the one line that the ledger keeps about a whole tab. */
export function readSettled(value: xdr.ScVal): { count: number; spent: bigint; back: bigint; held: bigint } | null {
  const v = scValToNative(value) as { count?: unknown; spent?: unknown; back?: unknown; held?: unknown };
  return typeof v.count === "number" && typeof v.spent === "bigint" && typeof v.back === "bigint" && typeof v.held === "bigint" ? { count: v.count, spent: v.spent, back: v.back, held: v.held } : null;
}

// --- the payer

/** Everything that spends a tab. Whoever has it can spend what is on the tab, and nothing beyond it. */
export interface TabKey {
  contract: string;
  networkPassphrase: string;
  /** The provider's web address. */
  url: string;
  /** S..., an ordinary Stellar key. It needs no account on the ledger. */
  secret: string;
}
export const newTabSecret = (): string => StrKey.encodeEd25519SecretSeed(randomBytes(32));
export const tabId = (secret: string): string => toHex(Keypair.fromSecret(secret).rawPublicKey());

export interface Bought {
  hash: string;
  sats: number;
  stroops: bigint;
  /** The shop's own proof that it was paid. */
  secret: string;
  seconds: number;
}

/** Small purchases cost more on the way in relation. This much above the market is all right for any of them. */
const FEW_SATS = 3n;

/** Compares a price with the invoice and with a market price that the payer has fetched on its own. */
export function checkTabPrice(bill: Pick<Invoice, "hash" | "msat">, price: TabPrice, marketPrice: string | number): string | null {
  const market = Number(marketPrice);
  if (bill.msat === null) return "The invoice has no amount. Ask the shop for one with an amount.";
  if (price.hash !== bill.hash) return "The price is for a different invoice.";
  if (!Number.isFinite(market) || market <= 0) return "There is no market price to compare with.";
  const fair = (msat: bigint): number => (Number(msat) / 1e11) * market * 1e7;
  const most = Math.ceil(Math.max(fair(bill.msat) * (1 + MAX_PERCENT / 100), fair(bill.msat + FEW_SATS * 1000n)));
  return Number(price.stroops) <= most ? null : "The price is too far above the market.";
}

const LOOK_MS = 700;
const PATIENCE_MS = 90_000;
const inDollars = (s: bigint): string => `$${(Number(s) / 1e7).toFixed(4).replace(/(\.\d\d)00$/, "$1")}`;

/**
 * Buys from a tab, one purchase after the other. It needs no memory: the provider gives back the last voucher, and the
 * payer's own signature under it proves how much was spent. A provider that hides a voucher only harms itself.
 */
export class TabWallet {
  readonly id: string;
  readonly #pair: Keypair;
  readonly #place: TabPlace;
  readonly #client: Pick<ProviderClient, "tabPrice" | "tabBuy" | "tabLook" | "tabClose">;
  #now: { spent: bigint; count: number; amount: bigint } | null = null;
  /** Prices for invoices of the same size, for as long as they are good. It saves a question for every purchase. */
  readonly #prices = new Map<string, TabPrice>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(key: TabKey, client: Pick<ProviderClient, "tabPrice" | "tabBuy" | "tabLook" | "tabClose"> = new ProviderClient(key.url)) {
    this.#pair = Keypair.fromSecret(key.secret);
    this.id = toHex(this.#pair.rawPublicKey());
    this.#place = { networkPassphrase: key.networkPassphrase, contract: key.contract, id: this.id };
    this.#client = client;
  }

  /** What was spent, as far as this program knows it. */
  get state(): { spent: bigint; count: number; amount: bigint } | null {
    return this.#now;
  }

  /** Asks the provider for the last voucher and checks it. Waits for a purchase that is still on its way. */
  async look(): Promise<TabView> {
    const end = Date.now() + PATIENCE_MS;
    for (;;) {
      const at = Math.floor(Date.now() / 1000);
      const view = await this.#client.tabLook({ tab: this.id, at, signature: this.#sign(lookWords(this.#place, at)) });
      const { best, last } = view;
      for (const p of [best, last]) if (p) await this.#mine(p);
      if (last?.state === "pending" && view.state === "open" && Date.now() < end) {
        await new Promise((done) => setTimeout(done, LOOK_MS));
        continue;
      }
      if (last?.state === "pending" && view.state === "open") throw new ProviderError("not_ready", "The last purchase is still on its way to the shop. Try again in a moment.");
      this.#now = { ...worth(best), amount: BigInt(view.amount) };
      return view;
    }
  }

  /** Pays one Lightning invoice from the tab. `most` is the payer's own limit for it, in stroops. */
  buy(text: string, most: bigint, marketPrice: string | number): Promise<Bought> {
    return this.#alone(() => this.#buy(decodeInvoice(text), most, marketPrice));
  }

  /** What is still on the tab. */
  get left(): bigint | null {
    return this.#now && this.#now.amount - this.#now.spent;
  }

  /** Says that nothing more will be bought. The provider then closes the tab, and the rest goes back. */
  finish(): Promise<TabView> {
    return this.#alone(async () => {
      await this.look();
      const { spent, count } = this.#now ?? { spent: 0n, count: 0 };
      return this.#client.tabClose({ tab: this.id, voucher: this.#voucher(spent, count, 0n, NOTHING) });
    });
  }

  async #buy(bill: Invoice, most: bigint, marketPrice: string | number): Promise<Bought> {
    const started = Date.now();
    if (!this.#now) await this.look();
    const now = this.#now;
    if (!now) throw new ProviderError("not_found", "This tab is not open.");
    const price = await this.#price(bill);
    const wrong = checkTabPrice(bill, price, marketPrice);
    if (wrong !== null) throw new ProviderError("price_disagrees", `${wrong} Nothing was paid.`);
    const cost = BigInt(price.stroops);
    if (cost > most) throw new ProviderError("too_large", `This costs ${inDollars(cost)}, more than the ${inDollars(most)} that were allowed for it. Nothing was paid.`);
    if (now.spent + cost > now.amount) throw new ProviderError("too_large", `This costs ${inDollars(cost)}, and ${inDollars(now.amount - now.spent)} are left on the tab. Nothing was paid.`);
    // From here on the provider may pay. Until its answer is known, the next purchase asks first.
    this.#now = null;
    const voucher = this.#voucher(now.spent, now.count, cost, bill.hash);
    let got = await this.#client.tabBuy({ tab: this.id, invoice: bill.text, voucher }).catch((e: unknown) => {
      // A refusal is certain, because the provider says it before it pays. A lost answer is not.
      if (e instanceof ProviderError && e.status > 0) {
        this.#now = now;
        this.#prices.clear();
        throw e;
      }
      return null;
    });
    if (got?.hash !== bill.hash || got.state === "pending") {
      const { last, best } = await this.look();
      got = [last, best].find((p) => p?.hash === bill.hash) ?? null;
      if (!got) throw new ProviderError("unreachable", "The provider did not take this purchase. Nothing was paid.");
    }
    await this.#mine(got);
    if (got.state !== "paid" || got.secret === null) {
      this.#now = now;
      throw new ProviderError("not_ready", got.error ?? "The shop could not be paid. Nothing was spent.");
    }
    this.#now = { spent: now.spent + cost, count: now.count + 1, amount: now.amount };
    return { hash: bill.hash, sats: price.sats, stroops: cost, secret: got.secret, seconds: (Date.now() - started) / 1000 };
  }

  async #price(bill: Invoice): Promise<TabPrice> {
    const size = String(bill.msat);
    const known = this.#prices.get(size);
    if (known && known.expiresAt - 5 > Date.now() / 1000) return { ...known, hash: bill.hash };
    const price = await this.#client.tabPrice({ tab: this.id, invoice: bill.text });
    this.#prices.set(size, price);
    return price;
  }

  /** Only what this key has signed counts, and a purchase counts only with the shop's secret. */
  async #mine(p: Purchase): Promise<void> {
    const good = p.voucher.hash === p.hash && checkVoucher(this.#place, p.voucher) && (p.state !== "paid" || (p.secret !== null && (await checkReceipt(p.secret, p.hash))));
    if (!good) throw new ProviderError("bad_answer", "The provider shows a purchase that this key has not made.");
  }

  #voucher(spent: bigint, count: number, more: bigint, of: string): Voucher {
    const v = { spent: spent.toString(), count, more: more.toString(), hash: of };
    return { ...v, signature: this.#sign(voucherWords(this.#place, v)) };
  }

  #sign(words: Uint8Array): string {
    return toHex(this.#pair.sign(words));
  }

  #alone<T>(job: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(job, job);
    this.#queue = next.catch(() => undefined);
    return next;
  }
}
