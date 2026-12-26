// Writes real, signed BOLT11 invoices for the tests.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bech32 } from "@scure/base";
import { randomBytes } from "node:crypto";

const LETTERS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
export const SHOP_KEY = randomBytes(32);

export interface InvoiceWish {
  prefix?: string;
  msat?: bigint | null;
  note?: string;
  createdAt: number;
  expiry?: number;
  blocks?: number;
  hash?: string;
  /** The key of the node that signs. The shop's, unless a test needs another node. */
  key?: Uint8Array;
}

const number = (n: number, size: number): number[] =>
  Array.from({ length: size }, (_, i) => Math.floor(n / 32 ** (size - 1 - i)) % 32);
const field = (name: string, words: number[]): number[] => [LETTERS.indexOf(name), ...number(words.length, 2), ...words];

export function writeInvoice(wish: InvoiceWish): string {
  const { prefix = "lntbs", msat = 8_262_000n, note = "Two flat whites", createdAt, expiry = 3600, blocks = 18 } = wish;
  const hrp = prefix + (msat === null ? "" : `${msat * 10n}p`);
  const data = [
    ...number(createdAt, 7),
    ...field("p", bech32.toWords(wish.hash ? Buffer.from(wish.hash, "hex") : randomBytes(32))),
    ...field("s", bech32.toWords(randomBytes(32))),
    ...field("d", bech32.toWords(Buffer.from(note))),
    ...field("x", number(expiry, 4)),
    ...field("c", number(blocks, 3)),
  ];
  const padded = [...data, ...Array<number>((8 - (data.length % 8)) % 8).fill(0)];
  const bytes = bech32.fromWords(padded).slice(0, Math.ceil((data.length * 5) / 8));
  const digest = sha256(Buffer.concat([Buffer.from(hrp), bytes]));
  const signature = secp256k1.sign(digest, wish.key ?? SHOP_KEY, { prehash: false, format: "recovered" });
  // The library puts the recovery number first, an invoice puts it last.
  const last = Uint8Array.from([...signature.slice(1), signature[0] ?? 0]);
  return bech32.encode(hrp, [...data, ...bech32.toWords(last)], false);
}

export const shopNodeId = (): string => Buffer.from(secp256k1.getPublicKey(SHOP_KEY, true)).toString("hex");
