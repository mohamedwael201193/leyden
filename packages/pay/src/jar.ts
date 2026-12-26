import type { Transaction } from "@stellar/stellar-sdk";
import { readAllowance } from "./allowance.ts";
import type { AllowanceKey, AllowanceState } from "./allowance.ts";
import { decodeInvoice, oldBill } from "./bolt11.ts";
import { accountArg, amountArg, billArg, Caller, countArg, hashArg, intoContract, timeArg } from "./caller.ts";
import type { SmartPayer, Unsigned } from "./caller.ts";
import { toHex } from "./hex.ts";
import { LedgerError, prepareCall } from "./ledger.ts";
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

const NO_PRICE = "The contract cannot compare this price right now: one of its price oracles does not answer properly. Nothing was signed.";

/** The contract shows at most this many providers at once. */
const PAGE = 50;

type RawShop = { node: Uint8Array; msat: bigint; about: Uint8Array };

/** The contract as a wallet sees it. It never sees a key: every write returns something to sign. */
export class Jar extends Caller {
  /** The lock as the ledger has it now, or null when this payer never locked anything for this hash. */
  async readLock(hash: string, payer: string): Promise<Lock | null> {
    const raw = (await this.ask("get", [hashArg(hash), accountArg(payer)])) as {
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
    const raw = (await this.ask("receipt", [hashArg(hash), hashArg(node)])) as (Omit<RawShop, "node"> & { secret: Uint8Array; at: bigint }) | null;
    return raw && { msat: raw.msat, about: toHex(raw.about), secret: toHex(raw.secret), at: Number(raw.at) };
  }

  /** What the contract reads in a Lightning bill. It fails with the contract's reason when the bill is not good. */
  async readBill(text: string): Promise<LockedBill & { hash: string; madeAt: number; endsAt: number }> {
    const raw = (await this.ask("read", [billArg(text)])) as RawShop & { hash: Uint8Array; made: bigint; ends: bigint };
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
      const page = (await this.ask("providers", [countArg(from), countArg(PAGE)])) as [string, Omit<Listed, "address" | "url"> & { url: unknown }][];
      for (const [address, p] of page) {
        if (p.bond > 0n) all.push({ address, url: String(p.url), bond: p.bond, tied: p.tied, broken: p.broken });
      }
      if (page.length < PAGE) return all;
    }
  }

  /** One provider, or null when it never opened. */
  async provider(address: string): Promise<Listed | null> {
    const p = (await this.ask("provider", [accountArg(address)])) as (Omit<Listed, "address" | "url"> & { url: unknown }) | null;
    return p && { address, url: String(p.url), bond: p.bond, tied: p.tied, broken: p.broken };
  }

  /** Whether this account can take dollars right now. Ask it before a secret is shown: a claim that fails has shown it. */
  async takesDollars(account: string): Promise<boolean> {
    try {
      return (await this.ask("authorized", [accountArg(account)], this.config.token)) === true;
    } catch (e) {
      // The dollar's contract stops when the account has no line for it. A server that is silent says nothing.
      if (e instanceof LedgerError && e.code !== "unknown") return false;
      throw e;
    }
  }

  /** What an allowance still permits, or null when there is none. */
  async allowance(key: Pick<AllowanceKey, "account" | "allowance" | "rule">): Promise<AllowanceState | null> {
    const [raw, now] = await Promise.all([this.ask("get", [accountArg(key.account), countArg(key.rule)], key.allowance), this.now()]);
    return readAllowance(raw, now);
  }

  /** The dollar that this contract was made for, and the contract that it asks for the price of bitcoin. They can never change. */
  async setup(): Promise<{ token: string; oracle: string }> {
    return (await this.ask("setup")) as { token: string; oracle: string };
  }
  async token(): Promise<string> {
    return (await this.setup()).token;
  }

  /**
   * The lock for this quote, simulated and ready for the payer's signature. The payer signs for the shop's own bill, and
   * the contract reads it again: the shop's signature, the amount and the time. It also compares the price with the
   * oracles on the ledger. When those have no fresh price it stops with `no_price` and builds nothing, so that no wallet
   * signs without that limit by accident. `withoutPrice` goes on all the same. Only pass it after the person has been told
   * that nobody but the wallet itself has compared the price.
   *
   * A bill that is older than ten minutes stops it with `old_bill`, because it may be paid already. `nobodyHasPaid` goes on.
   * Only pass it after the person has said so.
   */
  async buildLock(
    payer: string,
    quote: Quote,
    bill: string,
    smart?: SmartPayer,
    { withoutPrice = false, nobodyHasPaid = false }: { withoutPrice?: boolean; nobodyHasPaid?: boolean } = {},
  ): Promise<Unsigned & { acceptBy: number; refundAt: number; /** Whether the contract compares the price as well. */ fair: boolean }> {
    const { contract, token } = this.config;
    if (quote.contract !== contract || quote.token !== token) {
      throw new LedgerError("quote_mismatch", "The quote names another contract or another token.");
    }
    const now = await this.now();
    if (now >= quote.expiresAt) throw new LedgerError("quote_expired", "The quote has expired. Ask for a new one.");
    const old = nobodyHasPaid ? null : oldBill(decodeInvoice(bill), now);
    if (old !== null) throw new LedgerError("old_bill", old);
    const [acceptBy, refundAt] = [now + quote.acceptSeconds, now + quote.refundSeconds];
    const source = await this.account(smart?.feePayer ?? payer);
    const build = (mostOver: number): Promise<Transaction> =>
      prepareCall(this.server, {
        source,
        ...(smart ? { smart: { address: payer, signAuth: smart.signAuth } } : {}),
        operation: this.contract.call(
          "pay",
          accountArg(payer),
          accountArg(quote.provider),
          amountArg(quote.stroops),
          billArg(bill.trim().toLowerCase()),
          timeArg(acceptBy),
          timeArg(refundAt),
          countArg(mostOver),
        ),
        networkPassphrase: this.config.networkPassphrase,
        // Past this moment the provider would refuse the lock, so the ledger should too.
        validUntil: quote.expiresAt,
        permission: { contract, function: "pay", inside: [intoContract(token, payer, contract, quote.stroops)] },
      });
    const checked = await build(Math.round(MAX_PERCENT * 100)).catch((why: unknown) => {
      // An oracle that uses up everything a transaction may use is as good as silent.
      const e = why instanceof LedgerError && why.message.includes("Error(Budget") ? new LedgerError("no_price", NO_PRICE) : why;
      if (withoutPrice && e instanceof LedgerError && e.code === "no_price") return null;
      throw e;
    });
    const transaction = checked ?? (await build(0));
    return { transaction, xdr: transaction.toXdr(), acceptBy, refundAt, fair: checked !== null };
  }

  /** Sends what the wallet signed and returns the transaction's hash once it is on the ledger. */
  async sendLock(signedXdr: string): Promise<string> {
    return this.send(signedXdr);
  }

  /** The way back after the wait. Any account may send it; the dollars only go to the payer. */
  async refund(hash: string, payer: string, caller: string): Promise<Unsigned> {
    return this.anybody(caller, this.contract.call("refund", hashArg(hash), accountArg(payer)));
  }

  async sendRefund(signedXdr: string): Promise<string> {
    return this.send(signedXdr);
  }

  /**
   * Opens the lock of this payer with its secret. The dollars go to the lock's payee, whoever sends it.
   *
   * The secret is public from the moment in which this is sent. So a receiver names the lock's deadline in `before`, and
   * the ledger drops the transaction when it comes too late for it, instead of failing with the secret in plain sight.
   */
  async claim(secret: string, payer: string, caller: string, before = Infinity): Promise<Unsigned> {
    return this.anybody(caller, this.contract.call("claim", accountArg(payer), hashArg(secret)), before - 1);
  }

  async sendClaim(signedXdr: string): Promise<string> {
    return this.send(signedXdr);
  }
}
