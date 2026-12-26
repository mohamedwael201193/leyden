// Reads a BOLT11 invoice without trusting anyone: checksum, fields and the shop's signature.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { bech32 } from "@scure/base";

export type LightningNetwork = "mainnet" | "signet" | "testnet" | "regtest";

export interface Invoice {
  /** The invoice in lower case, without a "lightning:" prefix. */
  text: string;
  /** Signet and Mutinynet share one prefix, so both read as "signet". */
  network: LightningNetwork;
  /** Null when the shop left the amount open. */
  msat: bigint | null;
  hash: string;
  /** Null when the invoice only carries a hash of the description. */
  description: string | null;
  descriptionHash: string | null;
  createdAt: number;
  expiresAt: number;
  /** The shop node's public key, proven by the signature. */
  payee: string;
  /** Blocks the shop needs on the last hop. */
  minFinalBlocks: number;
}

/** After ten minutes somebody may have paid a bill already, or the same person with another wallet that seemed to hang. */
export const OLD_BILL_SECONDS = 600;
/**
 * What to tell a payer about an old bill, or null for a fresh one. A Lightning node takes one payment for a bill. Whoever
 * has learned its secret from the first one can keep a second one, on any wallet and on any chain. A payer cannot see from
 * the bill whether that has happened, but can see how old it is.
 */
export function oldBill(bill: Pick<Invoice, "createdAt">, now: number = Math.floor(Date.now() / 1000)): string | null {
  const age = now - bill.createdAt;
  if (age <= OLD_BILL_SECONDS) return null;
  const minutes = Math.floor(age / 60);
  const text = minutes < 120 ? `${String(minutes)} minutes` : minutes < 2880 ? `${String(Math.floor(minutes / 60))} hours` : `${String(Math.floor(minutes / 1440))} days`;
  return `This bill is ${text} old. If somebody has paid it already, a second payment can be lost. Ask the shop for a new one.`;
}

export type InvoiceErrorCode =
  | "empty"
  | "not_invoice"
  | "wrong_checksum"
  | "bad_amount"
  | "bad_field"
  | "unknown_feature"
  | "bad_signature";

export class InvoiceError extends Error {
  readonly code: InvoiceErrorCode;
  constructor(code: InvoiceErrorCode, message: string) {
    super(message);
    this.name = "InvoiceError";
    this.code = code;
  }
}

const NETWORKS: Record<string, LightningNetwork> = {
  bc: "mainnet",
  tbs: "signet",
  tb: "testnet",
  bcrt: "regtest",
};
/** Millisatoshi per unit, as a fraction. "p" is a tenth of a millisatoshi. */
const UNITS: Record<string, [bigint, bigint]> = {
  "": [100_000_000_000n, 1n],
  m: [100_000_000n, 1n],
  u: [100_000n, 1n],
  n: [100n, 1n],
  p: [1n, 10n],
};
const MAX_MSAT = 21_000_000n * 100_000_000_000n;
const LETTERS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const SIGNATURE_WORDS = 104;
const DATE_WORDS = 7;
/** Fields that must appear with exactly this many words. */
const FIXED: Record<string, number> = { p: 52, h: 52, s: 52, n: 53 };
/** Features a payer has to support when the invoice marks them as required (even bits). */
const KNOWN_FEATURES = new Set([8, 14, 16, 48]);

const field = (message: string): InvoiceError => new InvoiceError("bad_field", message);

function toNumber(words: readonly number[]): number {
  let n = 0;
  for (const w of words) n = n * 32 + w;
  // A date this far away means "never" for every use we have.
  return Math.min(n, Number.MAX_SAFE_INTEGER);
}

/** Turns 5-bit words into bytes and drops the padding, as the fields need it. */
function toBytes(words: readonly number[], keepRest = false): Uint8Array {
  const out: number[] = [];
  let held = 0;
  let bits = 0;
  for (const w of words) {
    held = (held << 5) | w;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((held >> bits) & 0xff);
      held &= (1 << bits) - 1;
    }
  }
  if (keepRest && bits > 0) out.push((held << (8 - bits)) & 0xff);
  return Uint8Array.from(out);
}

function readPrefix(prefix: string): { network: LightningNetwork; msat: bigint | null } {
  const m = /^ln(bcrt|tbs|bc|tb)(?:(\d+)([a-z]?))?$/.exec(prefix);
  const network = m?.[1] === undefined ? undefined : NETWORKS[m[1]];
  if (!m || !network) throw new InvoiceError("not_invoice", "This is not a Lightning invoice we can read.");
  if (m[2] === undefined) return { network, msat: null };
  const unit = UNITS[m[3] ?? ""];
  if (!unit) throw new InvoiceError("bad_amount", "The invoice uses an unknown unit for its amount.");
  const scaled = BigInt(m[2]) * unit[0];
  if (scaled % unit[1] !== 0n) {
    throw new InvoiceError("bad_amount", "The invoice asks for less than a thousandth of a satoshi.");
  }
  const msat = scaled / unit[1];
  if (msat <= 0n || msat > MAX_MSAT) throw new InvoiceError("bad_amount", "The invoice amount makes no sense.");
  return { network, msat };
}

function readFields(words: readonly number[]): Map<string, readonly number[]> {
  const fields = new Map<string, readonly number[]>();
  for (let i = 0; i < words.length; ) {
    const [type, high, low] = [words[i], words[i + 1], words[i + 2]];
    if (type === undefined || high === undefined || low === undefined) throw field("The invoice is cut short.");
    const size = high * 32 + low;
    const data = words.slice(i + 3, i + 3 + size);
    if (data.length !== size) throw field("The invoice is cut short.");
    i += 3 + size;
    const name = LETTERS.charAt(type);
    const wanted = FIXED[name];
    if (wanted !== undefined && size !== wanted) throw field("A field of the invoice has the wrong length.");
    if (fields.has(name)) {
      if ("psdhn".includes(name)) throw field("A field of the invoice appears twice.");
      continue;
    }
    fields.set(name, data);
  }
  return fields;
}

function checkFeatures(words: readonly number[]): void {
  const total = words.length * 5;
  words.forEach((w, i) => {
    for (let b = 0; b < 5; b++) {
      const bit = total - (i + 1) * 5 + b;
      if ((w >> b) & 1 && bit % 2 === 0 && !KNOWN_FEATURES.has(bit)) {
        throw new InvoiceError("unknown_feature", "The invoice needs a Lightning feature that we do not know.");
      }
    }
  });
}

function readPayee(prefix: string, data: readonly number[], signature: Uint8Array, named?: Uint8Array): string {
  const digest = sha256(concatBytes(utf8ToBytes(prefix), toBytes(data, true)));
  const compact = signature.slice(0, 64);
  try {
    if (named) {
      // With a named key only the canonical (low-S) signature counts.
      const good = secp256k1.verify(compact, digest, named, { prehash: false, lowS: true });
      if (!good) throw new Error("mismatch");
      return bytesToHex(named);
    }
    const sig = secp256k1.Signature.fromBytes(compact, "compact").addRecoveryBit(signature[64] ?? 255);
    return sig.recoverPublicKey(digest).toHex(true);
  } catch {
    throw new InvoiceError("bad_signature", "The signature on the invoice is not valid.");
  }
}

/** Reads and verifies an invoice. Throws an InvoiceError with a plain sentence when anything is off. */
export function decodeInvoice(input: string): Invoice {
  const trimmed = input.trim().replace(/^lightning:(\/\/)?/i, "");
  if (trimmed === "") throw new InvoiceError("empty", "Paste a Lightning invoice first.");
  if (!/^ln(bc|tb)/i.test(trimmed) || trimmed.length > 7000) {
    throw new InvoiceError("not_invoice", "This is not a Lightning invoice. It should start with lnbc or lntbs.");
  }
  let prefix: string;
  let words: number[];
  try {
    ({ prefix, words } = bech32.decode(trimmed as `${string}1${string}`, false));
  } catch {
    throw new InvoiceError("wrong_checksum", "The invoice has a typing mistake or is cut short. Copy it again.");
  }
  const { network, msat } = readPrefix(prefix);
  if (words.length < DATE_WORDS + SIGNATURE_WORDS) throw field("The invoice is cut short.");

  const data = words.slice(0, -SIGNATURE_WORDS);
  const signature = toBytes(words.slice(-SIGNATURE_WORDS));
  const fields = readFields(data.slice(DATE_WORDS));
  const [hash, secret] = [fields.get("p"), fields.get("s")];
  const [text, textHash] = [fields.get("d"), fields.get("h")];
  if (!hash) throw field("The invoice has no payment hash.");
  if (!secret) throw field("The invoice has no payment secret.");
  if ((text === undefined) === (textHash === undefined)) throw field("The invoice needs exactly one description.");
  checkFeatures(fields.get("9") ?? []);

  let description: string | null = null;
  if (text) {
    try {
      description = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(toBytes(text));
    } catch {
      throw field("The description of the invoice is not readable text.");
    }
  }
  const named = fields.get("n");
  const createdAt = toNumber(data.slice(0, DATE_WORDS));
  const expiry = fields.get("x");
  const blocks = fields.get("c");
  return {
    text: trimmed.toLowerCase(),
    network,
    msat,
    hash: bytesToHex(toBytes(hash)),
    description,
    descriptionHash: textHash ? bytesToHex(toBytes(textHash)) : null,
    createdAt,
    expiresAt: Math.min(createdAt + (expiry ? toNumber(expiry) : 3600), Number.MAX_SAFE_INTEGER),
    payee: readPayee(prefix, data, signature, named && toBytes(named)),
    minFinalBlocks: blocks ? toNumber(blocks) : 18,
  };
}
