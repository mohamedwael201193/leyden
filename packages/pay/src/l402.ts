// Web services that take Lightning and nothing else (L402, bLIP 26). They answer "402 Payment Required" with an invoice and
// a token. Whoever has paid the invoice knows its secret, and token and secret together open the door.
import { decodeInvoice, InvoiceError } from "./bolt11.ts";
import type { Invoice } from "./bolt11.ts";

export interface Challenge {
  /** What the service wants to see again, exactly as it wrote it. */
  token: string;
  invoice: Invoice;
  /** Older services still use the first name of the protocol. */
  scheme: "L402" | "LSAT";
}

/** One name="value" after the other. Values may also come without quotes. */
const PART = /([a-z_]+)\s*=\s*(?:"([^"]*)"|([^\s",]+))/gi;

/** Reads the `WWW-Authenticate` header of a 402 answer. Null when nobody asks for Lightning there. */
export function readChallenge(header: string | null): Challenge | null {
  const found = /(?:^|,\s*)(L402|LSAT)\s+(.*)$/is.exec(header ?? "");
  if (!found) return null;
  const parts = new Map([...(found[2] ?? "").matchAll(PART)].map((m) => [(m[1] ?? "").toLowerCase(), m[2] ?? m[3] ?? ""]));
  const token = parts.get("token") ?? parts.get("macaroon") ?? "";
  // It goes into a header of ours, so it may only have the letters that such a token has.
  if (!/^[\w+/=.,:-]{1,8000}$/.test(token)) return null;
  try {
    return { token, invoice: decodeInvoice(parts.get("invoice") ?? ""), scheme: found[1]?.toUpperCase() === "LSAT" ? "LSAT" : "L402" };
  } catch (e) {
    if (e instanceof InvoiceError) return null;
    throw e;
  }
}

/** The `Authorization` header that opens the door. */
export const authorization = (c: Pick<Challenge, "token" | "scheme">, secret: string): string => `${c.scheme} ${c.token}:${secret}`;
