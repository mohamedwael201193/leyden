import { Account, Address, Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Transaction, xdr } from "@stellar/stellar-sdk";
import { hexToBytes } from "@noble/hashes/utils.js";
import { LedgerError, prepareCall, readContractError, sendAndWait } from "./ledger.ts";
import type { SignAuth } from "./ledger.ts";
import type { Quote } from "./schemas.ts";

export type LockState = "waiting" | "accepted" | "paid" | "returned";
const STATES: readonly LockState[] = ["waiting", "accepted", "paid", "returned"];

export interface Lock {
  payer: string;
  payee: string;
  token: string;
  amount: bigint;
  acceptBy: number;
  refundAt: number;
  state: LockState;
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

export const hashArg = (hash: string): xdr.ScVal => nativeToScVal(hexToBytes(hash), { type: "bytes" });
const u64 = (n: number): xdr.ScVal => nativeToScVal(BigInt(n), { type: "u64" });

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

  /** The lock as the ledger has it now, or null when this hash was never used. */
  async readLock(hash: string): Promise<Lock | null> {
    const tx = new TransactionBuilder(new Account(NOBODY, "0"), {
      fee: "100",
      networkPassphrase: this.#config.networkPassphrase,
    })
      .addOperation(this.#contract.call("get", hashArg(hash)))
      .setTimeout(60)
      .build();
    const seen = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(seen)) throw readContractError(seen.error);
    if (!seen.result) throw new LedgerError("unknown", "The network gave no answer about the lock.");
    const raw = scValToNative(seen.result.retval) as {
      payer: string;
      payee: string;
      token: string;
      amount: bigint;
      accept_by: bigint;
      refund_at: bigint;
      state: number;
    } | null;
    if (!raw) return null;
    const state = STATES[raw.state];
    if (!state) throw new LedgerError("unknown", "The lock has a state that we do not know.");
    return {
      payer: raw.payer,
      payee: raw.payee,
      token: raw.token,
      amount: raw.amount,
      acceptBy: Number(raw.accept_by),
      refundAt: Number(raw.refund_at),
      state,
    };
  }

  /** The ledger's own clock, so that a wrong clock on the phone changes nothing. */
  async now(): Promise<number> {
    return Number((await this.server.getLatestLedger()).closeTime);
  }

  /** The lock for this quote, simulated and ready for the payer's signature. */
  async buildLock(payer: string, quote: Quote, smart?: SmartPayer): Promise<Unsigned & { acceptBy: number; refundAt: number }> {
    const { contract, token } = this.#config;
    if (quote.contract !== contract || quote.token !== token) {
      throw new LedgerError("quote_mismatch", "The quote names another contract or another token.");
    }
    const now = await this.now();
    if (now >= quote.expiresAt) throw new LedgerError("quote_expired", "The quote has expired. Ask for a new one.");
    const [acceptBy, refundAt] = [now + quote.acceptSeconds, now + quote.refundSeconds];
    const operation = this.#contract.call(
      "lock",
      new Address(payer).toScVal(),
      new Address(quote.provider).toScVal(),
      new Address(token).toScVal(),
      nativeToScVal(BigInt(quote.stroops), { type: "i128" }),
      hashArg(quote.hash),
      u64(acceptBy),
      u64(refundAt),
    );
    const transaction = await prepareCall(this.server, {
      source: await this.#account(smart?.feePayer ?? payer),
      ...(smart ? { smart: { address: payer, signAuth: smart.signAuth } } : {}),
      operation,
      networkPassphrase: this.#config.networkPassphrase,
      // Past this moment the provider would refuse the lock, so the ledger should too.
      validUntil: quote.expiresAt,
      permission: { contract, function: "lock", inside: [{ contract: token, function: "transfer" }] },
    });
    return { transaction, xdr: transaction.toXdr(), acceptBy, refundAt };
  }

  /** Sends what the wallet signed and returns the transaction's hash once it is on the ledger. */
  async sendLock(signedXdr: string): Promise<string> {
    return this.#send(signedXdr);
  }

  /** The way back after the wait. Any account may send it; the dollars only go to the payer. */
  async refund(hash: string, caller: string): Promise<Unsigned> {
    const transaction = await prepareCall(this.server, {
      source: await this.#account(caller),
      operation: this.#contract.call("refund", hashArg(hash)),
      networkPassphrase: this.#config.networkPassphrase,
      validUntil: (await this.now()) + SIGNING_SECONDS,
      permission: null,
    });
    return { transaction, xdr: transaction.toXdr() };
  }

  async sendRefund(signedXdr: string): Promise<string> {
    return this.#send(signedXdr);
  }

  /** Opens a lock with its secret. The dollars go to the lock's payee, whoever sends it. */
  async claim(secret: string, caller: string): Promise<Unsigned> {
    const transaction = await prepareCall(this.server, {
      source: await this.#account(caller),
      operation: this.#contract.call("claim", hashArg(secret)),
      networkPassphrase: this.#config.networkPassphrase,
      validUntil: (await this.now()) + SIGNING_SECONDS,
      permission: null,
    });
    return { transaction, xdr: transaction.toXdr() };
  }

  async sendClaim(signedXdr: string): Promise<string> {
    return this.#send(signedXdr);
  }

  async #send(signedXdr: string): Promise<string> {
    const tx = TransactionBuilder.fromXdr(signedXdr, this.#config.networkPassphrase);
    if (!("timeBounds" in tx)) throw new LedgerError("refused", "This kind of transaction is not supported.");
    return sendAndWait(this.server, tx);
  }

  async #account(address: string): Promise<Account> {
    try {
      return await this.server.getAccount(address);
    } catch (e) {
      if (e instanceof Error && /not found/i.test(e.message)) {
        throw new LedgerError("no_account", "This Stellar account does not exist yet.");
      }
      throw e;
    }
  }
}
