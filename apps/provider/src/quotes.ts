import { decodeInvoice, InvoiceError } from "@leyden/pay";
import type { Invoice, Quote } from "@leyden/pay";
import { randomBytes } from "node:crypto";
import type { Ledger } from "./chain.ts";
import type { Config } from "./config.ts";
import { maxFeeMsat } from "./engine.ts";
import type { HealthDesk } from "./health.ts";
import type { LightningNode } from "./node.ts";
import { toStroops } from "./price.ts";
import type { PriceDesk } from "./price.ts";
import type { QuoteRow, Store } from "./store.ts";
import { Refusal, seconds } from "./tools.ts";
import type { Clock } from "./tools.ts";

/** Invoices that somebody buys from a tab. */
export interface Bought {
  stateOf(hash: string): Promise<"pending" | "paid" | "failed" | null>;
}

export interface QuoteParts {
  config: Pick<Config, "limits" | "lightning" | "stellar">;
  store: Store;
  ledger: Pick<Ledger, "room" | "waiting">;
  node: Pick<LightningNode, "payment">;
  health: Pick<HealthDesk, "current">;
  prices: Pick<PriceDesk, "current">;
  tabs: Bought | null;
  clock: Clock;
}

/** The quote lives a minute, the provider then has two to promise, and the contract wants the bill to last until there. */
const LEFT_SECONDS = 200;
/** With more transactions waiting than this, a new payer would miss its two minutes. */
const BUSY = 6;
const MEMO_LENGTH = 120;

const dollars = (stroops: number): string => `$${(stroops / 1e7).toFixed(2)}`;

/** Descriptions come from strangers: one line, no control characters, a sensible length. */
const cleanMemo = (text: string | null): string => {
  const line = (text ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();
  // Cut between whole letters, never inside one.
  const letters = Array.from(new Intl.Segmenter().segment(line), (part) => part.segment);
  return line === "" ? "Lightning payment" : letters.slice(0, MEMO_LENGTH).join("");
};

function read(text: string): Invoice {
  try {
    return decodeInvoice(text);
  } catch (e) {
    if (e instanceof InvoiceError) throw new Refusal("bad_invoice", e.message);
    throw e;
  }
}

/** Reads an invoice and says no to every one that this provider cannot pay. */
export function payable(text: string, lightning: Config["lightning"], now: number, left = LEFT_SECONDS): Invoice & { msat: bigint } {
  const invoice = read(text);
  if (invoice.network !== lightning.invoiceNetwork) {
    const theirs = invoice.network === "mainnet" ? "This code asks for real bitcoin, and Leyden runs on a test network for now." : "This code is for another Bitcoin test network.";
    throw new Refusal("wrong_network", `${theirs} Codes for ${lightning.name[0]?.toUpperCase() ?? ""}${lightning.name.slice(1)} work here.`);
  }
  if (invoice.msat === null) throw new Refusal("no_amount", "The invoice has no amount. Ask the shop for one with an amount.");
  if (invoice.expiresAt - now < left) {
    throw new Refusal("expires_soon", "The invoice expires too soon. Ask the shop for a new one.");
  }
  if (invoice.minFinalBlocks >= lightning.maxBlocks) {
    throw new Refusal("bad_invoice", "The shop asks for more time than this provider can give.");
  }
  return { ...invoice, msat: invoice.msat };
}

export async function makeQuote(parts: QuoteParts, text: string, silent: boolean): Promise<Quote> {
  const { config, store, ledger, node, clock } = parts;
  const { limits, lightning, stellar } = config;
  const invoice = payable(text, lightning, seconds(clock.now()));

  // A rehearsal never touches Lightning, so it also works while the node rests.
  const health = silent ? null : await parts.health.current();
  if (health?.reason) throw new Refusal("not_ready", health.reason);
  if (health?.nodeId === invoice.payee) {
    throw lightning.ecash === null
      ? new Refusal("bad_invoice", "This code pays a Stellar account through this same provider. Ask for the account's address and send the dollars directly.")
      : new Refusal("not_ready", "This shop and this provider have the same wallet service, which shows no receipt for payments inside it. Choose another provider.");
  }

  if (!silent && ledger.waiting() > BUSY) {
    throw new Refusal("not_ready", "The provider is busy for a moment. Try again in a minute.");
  }
  const price = await parts.prices.current();
  const { stroops, fee } = toStroops(invoice.msat, price.usdPerBtc, limits.feeBps);
  if (stroops < BigInt(limits.minStroops)) {
    throw new Refusal("too_small", `The smallest payment is ${dollars(limits.minStroops)}.`);
  }
  if (stroops > BigInt(limits.maxStroops)) {
    throw new Refusal("too_large", `The largest payment is ${dollars(limits.maxStroops)}.`);
  }
  if (!silent && (await store.openStroops()) + stroops > BigInt(limits.maxOpenStroops)) {
    throw new Refusal("not_ready", "The provider has a lot on its way right now. Try again in a few minutes.");
  }
  if (!silent && (await ledger.room()) < stroops) {
    throw new Refusal("not_ready", "This provider has too little free bond for this payment right now. Try again in a few minutes.");
  }
  if (health && health.canSendMsat < invoice.msat + BigInt(maxFeeMsat(invoice.msat, lightning.wayBps))) {
    throw new Refusal("too_large", "The provider cannot send this much over Lightning right now.");
  }

  const [payment, known] = await Promise.all([store.payment(invoice.hash), silent ? null : node.payment(invoice.hash)]);
  const bought = (await parts.tabs?.stateOf(invoice.hash)) ?? null;
  if (payment?.state === "claimed" || payment?.state === "shop_paid" || known?.status === "succeeded" || bought === "paid") {
    throw alreadyPaid();
  }
  const used = new Refusal("already_used", "This provider has tried this invoice before. Choose another provider, or ask the shop for a new invoice.");
  if (payment || (known && known.status !== "none")) throw used;

  const now = seconds(clock.now());
  const row: QuoteRow = {
    id: `q_${randomBytes(16).toString("base64url")}`,
    hash: invoice.hash,
    sats: Number((invoice.msat + 999n) / 1000n),
    stroops: stroops.toString(),
    feeStroops: fee.toString(),
    usdPerBtc: price.usdPerBtc,
    expiresAt: now + limits.quoteSeconds,
    acceptSeconds: limits.acceptSeconds,
    refundSeconds: limits.refundSeconds,
    contract: stellar.contract,
    provider: stellar.key.publicKey(),
    token: stellar.token,
    memo: cleanMemo(invoice.description),
    silent,
    invoice: invoice.text,
    node: invoice.payee,
    msat: invoice.msat.toString(),
    invoiceExpiresAt: invoice.expiresAt,
    createdAt: now,
  };
  // A rehearsal never blocks a real payment, and a real quote rules out any later rehearsal.
  // After the quote is saved, and a tab looks for quotes after it has saved its purchase. So one of the two sees the other.
  if (!(await store.addQuote(row)) || (await parts.tabs?.stateOf(invoice.hash))) throw used;
  return quoteView(row);
}

function quoteView(row: QuoteRow): Quote {
  const { silent, id, hash, sats, stroops, feeStroops, usdPerBtc, expiresAt, acceptSeconds, refundSeconds } = row;
  const { contract, provider, token, memo } = row;
  const view = { id, hash, sats, stroops, feeStroops, usdPerBtc, expiresAt, acceptSeconds, refundSeconds };
  return { ...view, contract, provider, token, memo, ...(silent ? { silent } : {}) };
}

export const alreadyPaid = (): Refusal => new Refusal("already_paid", "This bill is already paid. To pay the shop again, ask it for a new one.");
