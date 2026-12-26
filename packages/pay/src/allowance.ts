// An allowance: a key that can pay Lightning bills from a contract account, up to a limit, and can do nothing else.
// The contract `contracts/allowance` enforces it. Everything here only builds what the owner or the key has to sign.
import { Address, buildAuthorizationEntryPreimage, Contract, hash, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { hexToBytes } from "@noble/hashes/utils.js";
import { toHex } from "./hex.ts";
import type { SmartPayer } from "./caller.ts";

/** What somebody needs to spend an allowance. The secret is an ordinary Stellar key, and it also pays the network fees. */
export interface AllowanceKey {
  /** The account that pays, C... */
  account: string;
  /** The contract that enforces the limits, C... */
  allowance: string;
  /** The number of the rule in the account that stands for this allowance. */
  rule: number;
  /** S... Whoever has it can spend the allowance, and nothing beyond it. */
  secret: string;
}

export interface AllowanceTerms {
  /** The jar that may be paid into. */
  jar: string;
  /** The most that may go in one period, in stroops of the jar's dollar. */
  limit: bigint;
  periodSeconds: number;
  /** The most that a price may be above the market, in hundredths of a percent. */
  mostOver: number;
  /** Lightning nodes that may be paid, in hex. An empty list allows every shop. */
  shops: string[];
}

export interface AllowanceState extends AllowanceTerms {
  began: number;
  spent: bigint;
  left: bigint;
}

const symbol = (s: string): xdr.ScVal => xdr.ScVal.scvSymbol(s);
const bytes = (b: Uint8Array): xdr.ScVal => xdr.ScVal.scvBytes(b);
const address = (a: string): xdr.ScVal => new Address(a).toScVal();
/** A struct of a contract: its fields by name, in the order of the names. */
const struct = (fields: Record<string, xdr.ScVal>): xdr.ScVal =>
  xdr.ScVal.scvMap(
    Object.entries(fields)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, val]) => new xdr.ScMapEntry({ key: symbol(key), val })),
  );

/** A key as the account knows it: a contract that can check its signatures, and the public key. */
export const signerArg = (allowance: string, publicKey: string): xdr.ScVal =>
  xdr.ScVal.scvVec([symbol("External"), address(allowance), bytes(Keypair.fromPublicKey(publicKey).rawPublicKey())]);

export const termsArg = (t: AllowanceTerms): xdr.ScVal =>
  struct({
    jar: address(t.jar),
    limit: nativeToScVal(t.limit, { type: "i128" }),
    most_over: nativeToScVal(t.mostOver, { type: "u32" }),
    period: nativeToScVal(BigInt(t.periodSeconds), { type: "u64" }),
    shops: xdr.ScVal.scvVec(t.shops.map((s) => bytes(hexToBytes(s)))),
  });

/**
 * The call with which an account gives an allowance to a key. The account's owner has to sign it. It answers with the
 * new rule, whose `id` belongs into the AllowanceKey. `untilLedger` ends the allowance by itself.
 */
export function giveAllowance(account: string, allowance: string, publicKey: string, terms: AllowanceTerms, name = "Allowance", untilLedger?: number): xdr.Operation {
  return new Contract(account).call(
    "add_context_rule",
    xdr.ScVal.scvVec([symbol("Default")]),
    nativeToScVal(name.slice(0, 20), { type: "string" }),
    untilLedger === undefined ? xdr.ScVal.scvVoid() : nativeToScVal(untilLedger, { type: "u32" }),
    xdr.ScVal.scvVec([signerArg(allowance, publicKey)]),
    xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: address(allowance), val: termsArg(terms) })]),
  );
}

/** The call with which the account takes an allowance away. */
export const endAllowance = (account: string, rule: number): xdr.Operation =>
  new Contract(account).call("remove_context_rule", nativeToScVal(rule, { type: "u32" }));

/** How many calls a permission covers. The account wants to know the rule for each of them. */
const callsIn = (i: xdr.SorobanAuthorizedInvocation): number => 1 + i.subInvocations.reduce((n, x) => n + callsIn(x), 0);

/** One key of an account, and how it signs. */
export interface AccountKey {
  /** The key as the account knows it, for example from `signerArg`. */
  signer: xdr.ScVal;
  /** Signs the 32 bytes that the account asks for, in the form that the key's checker reads. */
  sign: (digest: Uint8Array) => Uint8Array | Promise<Uint8Array>;
}
/** Somebody who may sign for a contract account: under which rule, as which key, and how. */
export interface AccountSigner extends AccountKey {
  account: string;
  rule: number;
  /** Other keys that the same rule asks for. They sign after the first one. */
  also?: AccountKey[];
}

/** The ledger wants the keys of a map in order. */
const inOrder = (entries: xdr.ScMapEntry[]): xdr.ScVal => {
  const name = (e: xdr.ScMapEntry): string => toHex(e.key.toXdr());
  return xdr.ScVal.scvMap(entries.sort((a, b) => (name(a) < name(b) ? -1 : 1)));
};

const theirs = ({ credentials: c }: xdr.SorobanAuthorizationEntry): xdr.SorobanAddressCredentials | null =>
  c.type === "sorobanCredentialsAddress" ? c.address : c.type === "sorobanCredentialsAddressV2" ? c.addressV2 : null;
const under = (i: xdr.SorobanAuthorizedInvocation, rule: number): xdr.ScVal => xdr.ScVal.scvVec(Array.from({ length: callsIn(i) }, () => xdr.ScVal.scvU32(rule)));

/**
 * The 32 bytes that every key of an OpenZeppelin smart account (stellar-accounts 0.8.0) signs for a permission. They cover the
 * account and the rule, so the signature is worth nothing anywhere else.
 */
export function permissionDigest(entry: xdr.SorobanAuthorizationEntry, rule: number, networkPassphrase: string, expiration = theirs(entry)?.signatureExpirationLedger ?? 0): Uint8Array {
  const account = theirs(entry)?.address;
  if (!account) throw new Error("This permission is not for a contract account.");
  const payload = hash(buildAuthorizationEntryPreimage(entry, expiration, networkPassphrase).toXdr());
  return hash(struct({ account: xdr.ScVal.scvAddress(account), context_rule_ids: under(entry.rootInvocation, rule), signature_payload: bytes(payload) }).toXdr());
}

/** Signs a permission for such an account, with all the keys that its rule asks for. */
export async function signPermission(entry: string, who: AccountSigner, networkPassphrase: string, expiration: number): Promise<string> {
  const asked = xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64");
  const c = asked.credentials;
  const old = theirs(asked);
  if (!old || Address.fromScAddress(old.address).toString() !== who.account) throw new Error("This permission is for another account.");
  const digest = permissionDigest(asked, who.rule, networkPassphrase, expiration);
  const signers: xdr.ScMapEntry[] = [];
  // One after the other: the first one may be a finger on a sensor, and nothing else should happen before that.
  for (const k of [who, ...(who.also ?? [])]) signers.push(new xdr.ScMapEntry({ key: k.signer, val: bytes(await k.sign(digest)) }));
  const signature = struct({ context_rule_ids: under(asked.rootInvocation, who.rule), signers: inOrder(signers) });
  const signed = new xdr.SorobanAddressCredentials({ address: old.address, nonce: old.nonce, signatureExpirationLedger: expiration, signature });
  const credentials = c.type === "sorobanCredentialsAddress" ? xdr.SorobanCredentials.sorobanCredentialsAddress(signed) : xdr.SorobanCredentials.sorobanCredentialsAddressV2(signed);
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: asked.rootInvocation }).toXdr("base64");
}

/** The same with an ordinary Stellar key, checked by the contract of the allowance. */
export function signAsKey(entry: string, key: AllowanceKey, networkPassphrase: string, expiration: number): Promise<string> {
  const pair = Keypair.fromSecret(key.secret);
  const who = { account: key.account, rule: key.rule, signer: signerArg(key.allowance, pair.publicKey()), sign: (digest: Uint8Array) => pair.sign(digest) };
  return signPermission(entry, who, networkPassphrase, expiration);
}

/** Lets the key pay through `jar.buildLock(key.account, quote, bill, allowancePayer(...))`. It sends and pays the fee itself. */
export function allowancePayer(key: AllowanceKey, networkPassphrase: string, ledger: () => Promise<number>): SmartPayer {
  return {
    feePayer: Keypair.fromSecret(key.secret).publicKey(),
    // About eight minutes: enough for the transaction, too short to be useful to anybody later.
    signAuth: async (entry) => signAsKey(entry, key, networkPassphrase, (await ledger()) + 100),
  };
}

/** Reads what the contract answers to `get`. */
export function readAllowance(raw: unknown, now: number): AllowanceState | null {
  if (raw === null || raw === undefined) return null;
  const s = raw as { terms: { jar: string; limit: bigint; period: bigint; most_over: number; shops: Uint8Array[] }; began: bigint; spent: bigint };
  const { terms: t } = s;
  const over = BigInt(now) >= s.began + t.period;
  return {
    jar: t.jar,
    limit: t.limit,
    periodSeconds: Number(t.period),
    mostOver: t.most_over,
    shops: t.shops.map((n) => toHex(n)),
    began: Number(s.began),
    spent: over ? 0n : s.spent,
    left: over ? t.limit : t.limit - s.spent,
  };
}
