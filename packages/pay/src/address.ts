// Turns whatever a shop shows into something payable: an invoice, a Lightning address or an LNURL code.
// Addresses and LNURL codes answer with a fresh invoice, which is then checked like any other.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";
import { z } from "zod";
import { decodeInvoice } from "./bolt11.ts";
import type { Invoice } from "./bolt11.ts";

export type Code =
  | { kind: "invoice"; text: string }
  /** A Lightning address or an LNURL code. The url is where to ask for an invoice. */
  | { kind: "address"; name: string; url: string };

export type CodeErrorCode = "empty" | "unknown" | "offer" | "chain_only" | "bad_address" | "no_answer" | "refused" | "not_for_paying" | "amount" | "bad_invoice";

export class CodeError extends Error {
  readonly code: CodeErrorCode;
  constructor(code: CodeErrorCode, message: string) {
    super(message);
    this.name = "CodeError";
    this.code = code;
  }
}

const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;
const ADDRESS = /^([a-z0-9._+-]{1,64})@([a-z0-9.-]+)$/;

/** Only https and only a real host name, so a code can never point at a machine on the payer's own network. */
export function safeUrl(text: string): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new CodeError("bad_address", "This code points to an address that does not exist.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !HOST.test(url.hostname)) {
    throw new CodeError("bad_address", "This code does not point to a safe web address.");
  }
  return url;
}

/** Works out what kind of code this is. Nothing is fetched here. */
export function readCode(input: string): Code {
  let text = input.trim();
  if (text === "") throw new CodeError("empty", "Paste a Lightning code or address first.");
  // A web link or a bitcoin address may carry the Lightning code inside.
  const inside = /[?&]lightning=([^&#]+)/i.exec(text)?.[1];
  if (inside) {
    try {
      text = decodeURIComponent(inside);
    } catch {
      throw new CodeError("bad_address", "The code has a typing mistake or is cut short. Copy it again.");
    }
  }
  if (/^bitcoin:/i.test(text) || /^(bc1|tb1)[a-z0-9]{20,}$/i.test(text)) {
    throw new CodeError("chain_only", "This is a plain Bitcoin address without a Lightning code. Ask the shop for a Lightning one.");
  }
  text = text.replace(/^(lightning|lnurlp?):(\/\/)?/i, (all: string) => (/^lnurlp?:\/\//i.test(all) ? "https://" : ""));
  const low = text.toLowerCase();
  if (low.startsWith("lno1")) {
    throw new CodeError("offer", "This is a reusable Lightning offer (BOLT 12), which Leyden cannot pay yet. Ask the shop for an invoice or an address.");
  }
  if (low.startsWith("lnurl1")) {
    let url: string;
    try {
      url = new TextDecoder("utf-8", { fatal: true }).decode(bech32.fromWords(bech32.decode(low as `${string}1${string}`, false).words));
    } catch {
      throw new CodeError("bad_address", "The code has a typing mistake or is cut short. Copy it again.");
    }
    const safe = safeUrl(url);
    return { kind: "address", name: safe.hostname, url: safe.href };
  }
  const [, user, host] = ADDRESS.exec(low) ?? [];
  if (user && host) {
    return { kind: "address", name: low, url: safeUrl(`https://${host}/.well-known/lnurlp/${user}`).href };
  }
  if (low.startsWith("https://")) {
    const safe = safeUrl(text);
    return { kind: "address", name: safe.hostname, url: safe.href };
  }
  if (/^ln(bc|tb)/.test(low)) return { kind: "invoice", text };
  throw new CodeError("unknown", "This is not a Lightning code. It should look like lnbc…, lntbs…, lnurl… or name@shop.com.");
}

export interface PayTarget {
  /** The address, or the host behind an LNURL code. */
  name: string;
  callback: string;
  minMsat: bigint;
  maxMsat: bigint;
  /** What the owner says this is for. */
  text: string;
  metadata: string;
}

const Refused = z.object({ status: z.literal("ERROR"), reason: z.string().max(400).default("") });
const msat = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Target = z.object({ tag: z.string(), callback: z.string().max(2000), minSendable: msat, maxSendable: msat, metadata: z.string().max(200_000) });
const Answer = z.object({ pr: z.string().max(7100), verify: z.string().max(2000).optional().nullable() });
const Settled = z.object({ settled: z.boolean(), pr: z.string().max(7100).optional().nullable() });

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
const plain: Fetch = (url, init) => fetch(url, init);

async function ask<T>(schema: z.ZodType<T>, url: string, who: string, get: Fetch): Promise<T> {
  let body: unknown;
  try {
    const r = await get(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(12_000) });
    body = await r.json();
  } catch {
    throw new CodeError("no_answer", `${who} did not answer. Check the address, or ask for an invoice instead.`);
  }
  const no = Refused.safeParse(body);
  if (no.success) throw new CodeError("refused", `${who} says: ${no.data.reason || "no"}`);
  const good = schema.safeParse(body);
  if (!good.success) throw new CodeError("no_answer", `${who} gave an answer we cannot read.`);
  return good.data;
}

/** Asks a Lightning address or an LNURL code what it accepts. */
export async function openAddress(code: Extract<Code, { kind: "address" }>, get: Fetch = plain): Promise<PayTarget> {
  const t = await ask(Target, code.url, code.name, get);
  if (t.tag !== "payRequest") throw new CodeError("not_for_paying", "This code is not for paying. It may be for a login or a withdrawal.");
  if (t.maxSendable < t.minSendable) throw new CodeError("no_answer", `${code.name} gave an answer we cannot read.`);
  let text = "";
  try {
    const lines = z.array(z.array(z.unknown())).parse(JSON.parse(t.metadata));
    const found = lines.find((l) => l[0] === "text/plain")?.[1];
    if (typeof found === "string") text = found.slice(0, 200);
  } catch {
    throw new CodeError("no_answer", `${code.name} gave an answer we cannot read.`);
  }
  return { name: code.name, callback: safeUrl(t.callback).href, minMsat: BigInt(t.minSendable), maxMsat: BigInt(t.maxSendable), text, metadata: t.metadata };
}

/** The whole number of sats that a dollar amount buys at a market price. */
export function dollarsToMsat(stroops: string | bigint, usdPerBtc: number): bigint {
  const sats = Math.round((Number(BigInt(stroops)) / 1e7 / usdPerBtc) * 1e8);
  if (!Number.isSafeInteger(sats) || sats < 1) throw new CodeError("amount", "The amount is too small to send over Lightning.");
  return BigInt(sats) * 1000n;
}

/**
 * Asks for an invoice of exactly this amount and checks the answer: the amount must be the one asked for, and
 * a description hash, when there is one, must belong to what the address said about itself.
 */
export async function invoiceFrom(target: PayTarget, amount: bigint, get: Fetch = plain): Promise<{ invoice: Invoice; verify: string | null }> {
  if (amount < target.minMsat || amount > target.maxMsat) {
    const sats = (n: bigint): string => Number(n / 1000n).toLocaleString("en-US");
    throw new CodeError("amount", `${target.name} accepts between ${sats(target.minMsat + 999n)} and ${sats(target.maxMsat)} sats.`);
  }
  const url = new URL(target.callback);
  url.searchParams.set("amount", amount.toString());
  const got = await ask(Answer, url.href, target.name, get);
  const invoice = decodeInvoice(got.pr);
  if (invoice.msat !== amount) throw new CodeError("bad_invoice", `${target.name} sent an invoice for another amount.`);
  if (invoice.descriptionHash !== null && invoice.descriptionHash !== bytesToHex(sha256(utf8ToBytes(target.metadata)))) {
    throw new CodeError("bad_invoice", `${target.name} sent an invoice that belongs to something else.`);
  }
  let verify: string | null = null;
  try {
    if (got.verify) verify = safeUrl(got.verify).href;
  } catch {
    // The payment works without it. There is only nobody to ask afterwards.
  }
  return { invoice, verify };
}

/** Asks the receiver's own service whether this invoice was paid (LUD-21). */
export async function addressSaysPaid(verify: string, invoice: string, get: Fetch = plain): Promise<boolean> {
  const url = safeUrl(verify);
  const said = await ask(Settled, url.href, url.hostname, get);
  if (said.pr && said.pr.toLowerCase() !== invoice.toLowerCase()) throw new CodeError("bad_invoice", `${url.hostname} answered about another invoice.`);
  return said.settled;
}
