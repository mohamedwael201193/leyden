import { Account, Address, Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Transaction, xdr } from "@stellar/stellar-sdk";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { readAllowance } from "./allowance.ts";
import type { AllowanceKey, AllowanceState } from "./allowance.ts";
import { toHex } from "./hex.ts";
import { LedgerError, patiently, prepareCall, readContractError, sendAndWait } from "./ledger.ts";
import type { CallShape, SignAuth } from "./ledger.ts";
import { MAX_PERCENT } from "./quote.ts";
import type { Quote } from "./schemas.ts";

/** "owed": the provider has let go of the dollars, and they wait in the jar until the payer's account takes them. */
export type LockState = "waiting" | "accepted" | "paid" | "returned" | "owed";
const STATES: readonly LockState[] = ["waiting", "accepted", "paid", "returned", "owed"];

/** What the contract itself has read in the shop's bill. */
export interface LockedBill {
  /** The Lightning node that signed the bill. */
  node: string;
  msat: bigint;
  /** SHA-256 of what the bill says it is for. */
  about: string;
}

export interface Lock {
  payer: string;
  payee: string;
  amount: bigint;
  acceptBy: number;
  refundAt: number;
  state: LockState;
  /** Null when a provider holds dollars for a receiver. */
  bill: LockedBill | null;
}

/** A provider as the ledger knows it. Anybody can be one, so the address comes from a stranger. */
export interface Listed {
  address: string;
  url: string;
  /** What it stands to lose, and the part that is tied to open promises. */
  bond: bigint;
  tied: bigint;
  /** Promises that it broke. */
  broken: number;
}

/** One dollar of the bond stands behind nothing: it keeps the provider's place on the list. */
export const LEAST_BOND = 10_000_000n;
/** A promise ties a tenth of the payment. This is what is left of the bond for new ones. */
export const freeBond = (p: Pick<Listed, "bond" | "tied">): bigint => p.bond - p.tied - LEAST_BOND;

/** The proof that a node's bill was paid through the jar. */
export interface PaidBill {
  msat: bigint;
  about: string;
  secret: string;
  at: number;
}

export interface JarConfig {
  rpcUrl: string;
  networkPassphrase: string;
  /** The jar's address. Take it from your own settings, never from a quote. */
  contract: string;
  /** The USDC contract. Take it from your own settings, never from a quote. */
  token: string;
}

export interface Unsigned {
  transaction: Transaction;
  xdr: string;
}

/**
 * For a payer that is a contract account (C...), such as a passkey account. It cannot send transactions itself, so
 * an ordinary account sends them and pays the network fee. That account can never move the payer's dollars.
 */
export interface SmartPayer {
  feePayer: string;
  signAuth: SignAuth;
}

/** Reading needs an account in the envelope, but not a real one. */
const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
/** A shorter window would expire while the wallet's question is still open. */
const SIGNING_SECONDS = 120;
/** The contract shows at most this many providers at once. */
const PAGE = 50;

export const hashArg = (hash: string): xdr.ScVal => nativeToScVal(hexToBytes(hash), { type: "bytes" });
export const accountArg = (address: string): xdr.ScVal => new Address(address).toScVal();
export const amountArg = (stroops: bigint | string): xdr.ScVal => nativeToScVal(BigInt(stroops), { type: "i128" });
export const timeArg = (seconds: number): xdr.ScVal => nativeToScVal(BigInt(seconds), { type: "u64" });
export const countArg = (n: number): xdr.ScVal => nativeToScVal(n, { type: "u32" });
export const billArg = (text: string): xdr.ScVal => nativeToScVal(utf8ToBytes(text), { type: "bytes" });

/** The one transfer that belongs to a call of the jar: these dollars, from this account, into the jar. */
export const intoTheJar = (token: string, from: string, jar: string, amount: bigint | string): CallShape => ({
  contract: token,
  function: "transfer",
  args: [accountArg(from), accountArg(jar), amountArg(amount)],
});

type RawShop = { node: Uint8Array; msat: bigint; about: Uint8Array };

/** The contract as a wallet sees it. It never sees a key: every write returns something to sign. */
export class Jar {
  readonly server: rpc.Server;
  readonly #config: JarConfig;
  readonly #contract: Contract;

  constructor(config: JarConfig) {
    this.#config = config;
    this.#contract = new Contract(config.contract);
    this.server = new rpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith("http://"), timeout: 15_000 });
  }

  /** The lock as the ledger has it now, or null when this payer never locked anything for this hash. */
  async readLock(hash: string, payer: string): Promise<Lock | null> {
    const raw = (await this.#ask("get", [hashArg(hash), accountArg(payer)])) as {
      payer: string;
      payee: string;
      amount: bigint;
      accept_by: bigint;
      refund_at: bigint;
      state: number;
      kind: ["Hold"] | ["Bill", RawShop];
    } | null;
    if (!raw) return null;
    const state = STATES[raw.state];
    if (!state) throw new LedgerError("unknown", "The lock has a state that we do not know.");
    const shop = raw.kind[0] === "Bill" ? raw.kind[1] : null;
    return {
      payer: raw.payer,
      payee: raw.payee,
      amount: raw.amount,
      acceptBy: Number(raw.accept_by),
      refundAt: Number(raw.refund_at),
      state,
      bill: shop && { node: toHex(shop.node), msat: shop.msat, about: toHex(shop.about) },
    };
  }

  /** The ledger's own proof that this node's bill was paid through the jar, or null. */
  async receipt(hash: string, node: string): Promise<PaidBill | null> {
    const raw = (await this.#ask("receipt", [hashArg(hash), hashArg(node)])) as (Omit<RawShop, "node"> & { secret: Uint8Array; at: bigint }) | null;
    return raw && { msat: raw.msat, about: toHex(raw.about), secret: toHex(raw.secret), at: Number(raw.at) };
  }

  /** What the contract reads in a Lightning bill. It fails with the contract's reason when the bill is not good. */
  async readBill(text: string): Promise<LockedBill & { hash: string; madeAt: number; endsAt: number }> {
    const raw = (await this.#ask("read", [billArg(text)])) as RawShop & { hash: Uint8Array; made: bigint; ends: bigint };
    return {
      hash: toHex(raw.hash),
      node: toHex(raw.node),
      msat: raw.msat,
      about: toHex(raw.about),
      madeAt: Number(raw.made),
      endsAt: Number(raw.ends),
    };
  }

  /** Every provider on the ledger that still has a bond. */
  async providers(): Promise<Listed[]> {
    const all: Listed[] = [];
    for (let from = 0; ; from += PAGE) {
      const page = (await this.#ask("providers", [countArg(from), countArg(PAGE)])) as [string, Omit<Listed, "address" | "url"> & { url: unknown }][];
      for (const [address, p] of page) {
        if (p.bond > 0n) all.push({ address, url: String(p.url), bond: p.bond, tied: p.tied, broken: p.broken });
      }
      if (page.length < PAGE) return all;
    }
  }

  /** One provider, or null when it never opened. */
  async provider(address: string): Promise<Listed | null> {
    const p = (await this.#ask("provider", [accountArg(address)])) as (Omit<Listed, "address" | "url"> & { url: unknown }) | null;
    return p && { address, url: String(p.url), bond: p.bond, tied: p.tied, broken: p.broken };
  }

  /** What an allowance still permits, or null when there is none. */
  async allowance(key: Pick<AllowanceKey, "account" | "allowance" | "rule">): Promise<AllowanceState | null> {
    const [raw, now] = await Promise.all([this.#ask("get", [accountArg(key.account), countArg(key.rule)], key.allowance), this.now()]);
    return readAllowance(raw, now);
  }

  /** The dollar that this contract was made for. It can never change. */
  async token(): Promise<string> {
    return ((await this.#ask("setup")) as { token: string }).token;
  }

  /** The ledger's own clock, so that a wrong clock on the phone changes nothing. */
  async now(): Promise<number> {
    return Number((await patiently(() => this.server.getLatestLedger())).closeTime);
  }

  /**
   * The lock for this quote, simulated and ready for the payer's signature. The payer signs for the shop's own bill, and
   * the contract reads it again: the shop's signature, the amount and the time. It also compares the price with the
   * oracle on the ledger. `fair` is false when the oracle had no fresh price, and then only the wallet has compared it.
   */
  async buildLock(
    payer: string,
    quote: Quote,
    bill: string,
    smart?: SmartPayer,
  ): Promise<Unsigned & { acceptBy: number; refundAt: number; fair: boolean }> {
    const { contract, token } = this.#config;
    if (quote.contract !== contract || quote.token !== token) {
      throw new LedgerError("quote_mismatch", "The quote names another contract or another token.");
    }
    const now = await this.now();
    if (now >= quote.expiresAt) throw new LedgerError("quote_expired", "The quote has expired. Ask for a new one.");
    const [acceptBy, refundAt] = [now + quote.acceptSeconds, now + quote.refundSeconds];
    const source = await this.#account(smart?.feePayer ?? payer);
    const build = (mostOver: number): Promise<Transaction> =>
      prepareCall(this.server, {
        source,
        ...(smart ? { smart: { address: payer, signAuth: smart.signAuth } } : {}),
        operation: this.#contract.call(
          "pay",
          accountArg(payer),
          accountArg(quote.provider),
          amountArg(quote.stroops),
          billArg(bill.trim().toLowerCase()),
          timeArg(acceptBy),
          timeArg(refundAt),
          countArg(mostOver),
        ),
        networkPassphrase: this.#config.networkPassphrase,
        // Past this moment the provider would refuse the lock, so the ledger should too.
        validUntil: quote.expiresAt,
        permission: { contract, function: "pay", inside: [intoTheJar(token, payer, contract, quote.stroops)] },
      });
    const checked = await build(Math.round(MAX_PERCENT * 100)).catch((e: unknown) => {
      if (e instanceof LedgerError && e.code === "no_price") return null;
      throw e;
    });
    const transaction = checked ?? (await build(0));
    return { transaction, xdr: transaction.toXdr(), acceptBy, refundAt, fair: checked !== null };
  }

  /** Sends what the wallet signed and returns the transaction's hash once it is on the ledger. */
  async sendLock(signedXdr: string): Promise<string> {
    return this.#send(signedXdr);
  }

  /** The way back after the wait. Any account may send it; the dollars only go to the payer. */
  async refund(hash: string, payer: string, caller: string): Promise<Unsigned> {
    return this.#open(caller, this.#contract.call("refund", hashArg(hash), accountArg(payer)));
  }

  async sendRefund(signedXdr: string): Promise<string> {
    return this.#send(signedXdr);
  }

  /**
   * Opens the lock of this payer with its secret. The dollars go to the lock's payee, whoever sends it.
   *
   * The secret is public from the moment in which this is sent. So a receiver names the lock's deadline in `before`, and
   * the ledger drops the transaction when it comes too late for it, instead of failing with the secret in plain sight.
   */
  async claim(secret: string, payer: string, caller: string, before = Infinity): Promise<Unsigned> {
    return this.#open(caller, this.#contract.call("claim", accountArg(payer), hashArg(secret)), before - 1);
  }

  async sendClaim(signedXdr: string): Promise<string> {
    return this.#send(signedXdr);
  }

  /** A call that anybody may send, so it must not ask for any permission. */
  async #open(caller: string, operation: xdr.Operation, latest = Infinity): Promise<Unsigned> {
    const transaction = await prepareCall(this.server, {
      source: await this.#account(caller),
      operation,
      networkPassphrase: this.#config.networkPassphrase,
      validUntil: Math.min((await this.now()) + SIGNING_SECONDS, latest),
      permission: null,
    });
    return { transaction, xdr: transaction.toXdr() };
  }

  /** Asks a contract without sending anything. */
  async #ask(name: string, args: xdr.ScVal[] = [], contract = this.#config.contract): Promise<unknown> {
    const tx = new TransactionBuilder(new Account(NOBODY, "0"), {
      fee: "100",
      networkPassphrase: this.#config.networkPassphrase,
    })
      .addOperation(new Contract(contract).call(name, ...args))
      .setTimeout(60)
      .build();
    const seen = await patiently(() => this.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(seen)) throw readContractError(seen.error);
    if (!seen.result) throw new LedgerError("unknown", "The network gave no answer.");
    return scValToNative(seen.result.retval) as unknown;
  }

  async #send(signedXdr: string): Promise<string> {
    const tx = TransactionBuilder.fromXdr(signedXdr, this.#config.networkPassphrase);
    if (!("timeBounds" in tx)) throw new LedgerError("refused", "This kind of transaction is not supported.");
    return sendAndWait(this.server, tx);
  }

  async #account(address: string): Promise<Account> {
    try {
      return await patiently(() => this.server.getAccount(address));
    } catch (e) {
      if (e instanceof Error && /not found/i.test(e.message)) {
        throw new LedgerError("no_account", "This Stellar account does not exist yet.");
      }
      throw e;
    }
  }
}
