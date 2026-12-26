// Web services that want to be paid over Lightning. They answer "402 Payment Required" with an invoice, and whoever has paid it
// knows its secret, which opens the door. There are two ways to write that down, and we speak both:
//  * L402 (bLIP 26): the service gives a token, and token and secret together are good until it says otherwise.
//  * MPP, the Machine Payments Protocol (draft-lightning-charge-00): the proof repeats the whole question, and is good once.
import { base64urlnopad } from "@scure/base";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { decodeInvoice, InvoiceError } from "./bolt11.ts";
import type { Invoice } from "./bolt11.ts";

export interface Challenge {
  invoice: Invoice;
  /** Older services still use LSAT, the first name of L402. "Payment" is MPP. */
  scheme: "L402" | "LSAT" | "Payment";
  /** What the service wants to see again: its token, or for MPP the whole question. */
  token: string;
  /** Whether the proof opens the door only a single time. */
  once: boolean;
}

/** Where each question in the header begins, and one name="value" after the other. Values may also come without quotes. */
const BEGIN = /(?:^|,)\s*(L402|LSAT|Payment)\s+(?=[a-z_]+\s*=)/gi;
const PART = /([a-z_]+)\s*=\s*(?:"([^"]*)"|([^\s",]+))/gi;
const LONGEST = 16_000;

type Parts = Map<string, string>;
function questions(header: string): { scheme: string; parts: Parts }[] {
  const found = [...header.slice(0, LONGEST).matchAll(BEGIN)];
  return found.map((m, i) => {
    const text = header.slice(m.index + m[0].length, found[i + 1]?.index ?? LONGEST);
    return { scheme: (m[1] ?? "").toLowerCase(), parts: new Map([...text.matchAll(PART)].map((p) => [(p[1] ?? "").toLowerCase(), p[2] ?? p[3] ?? ""])) };
  });
}

/** JSON with its names in order, which is how MPP writes everything (RFC 8785). Only for strings and objects. */
function inOrder(value: unknown): string {
  if (typeof value !== "object" || value === null) return JSON.stringify(value);
  const fields = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${fields.map(([k, v]) => `${JSON.stringify(k)}:${inOrder(v)}`).join(",")}}`;
}
export const toToken = (value: object): string => base64urlnopad.encode(utf8ToBytes(inOrder(value)));
export function fromToken(text: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(base64urlnopad.decode(text.replace(/=+$/, "")))) as unknown;
  } catch {
    return null;
  }
}

function readL402(scheme: "L402" | "LSAT", parts: Parts): Challenge | null {
  const token = parts.get("token") ?? parts.get("macaroon") ?? "";
  // It goes into a header of ours, so it may only have the letters that such a token has.
  if (!/^[\w+/=.,:-]{1,8000}$/.test(token)) return null;
  return { token, invoice: decodeInvoice(parts.get("invoice") ?? ""), scheme, once: false };
}

function readMpp(parts: Parts, now: number): Challenge | null {
  const [id, realm, method, intent, request, expires] = ["id", "realm", "method", "intent", "request", "expires"].map((k) => parts.get(k));
  if (method !== "lightning" || intent !== "charge" || !id || realm === undefined || !request) return null;
  if (expires !== undefined && !(Date.parse(expires) / 1000 > now)) return null;
  const asked = fromToken(request) as { amount?: unknown; currency?: unknown; methodDetails?: { invoice?: unknown; paymentHash?: unknown } } | null;
  const details = asked?.methodDetails;
  if (typeof details?.invoice !== "string") return null;
  const invoice = decodeInvoice(details.invoice);
  // The invoice is what counts. Everything that is said next to it has to say the same.
  if (asked?.currency !== "sat" || invoice.msat === null || asked.amount !== String(invoice.msat / 1000n)) return null;
  if (details.paymentHash !== undefined && details.paymentHash !== invoice.hash) return null;
  return { token: inOrder({ id, realm, method, intent, request, expires }), invoice, scheme: "Payment", once: true };
}

/** Reads the `WWW-Authenticate` header of a 402 answer. Null when nobody asks for Lightning there. */
export function readChallenge(header: string | null, now = Date.now() / 1000): Challenge | null {
  // The one whose proof lasts comes first: whoever asks twice then pays once.
  const all = questions(header ?? "").sort((a, b) => Number(a.scheme === "payment") - Number(b.scheme === "payment"));
  for (const { scheme, parts } of all) {
    try {
      const good = scheme === "payment" ? readMpp(parts, now) : readL402(scheme === "lsat" ? "LSAT" : "L402", parts);
      if (good) return good;
    } catch (e) {
      if (!(e instanceof InvoiceError)) throw e;
    }
  }
  return null;
}

/** The `Authorization` header that opens the door. */
export const authorization = (c: Pick<Challenge, "token" | "scheme">, secret: string): string =>
  c.scheme === "Payment" ? `Payment ${toToken({ challenge: JSON.parse(c.token) as object, payload: { preimage: secret } })}` : `${c.scheme} ${c.token}:${secret}`;
