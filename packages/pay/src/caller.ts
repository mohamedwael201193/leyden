// What every contract of ours has in common for a wallet: asking it, and building calls that somebody else signs.
import { Account, Address, Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Transaction, xdr } from "@stellar/stellar-sdk";
import { hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { LedgerError, patiently, prepareCall, readContractError, sendAndWait } from "./ledger.ts";
import type { CallShape, SignAuth } from "./ledger.ts";

export interface ContractConfig {
  rpcUrl: string;
  networkPassphrase: string;
  /** The contract's address. Take it from your own settings, never from a quote. */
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
export const SIGNING_SECONDS = 120;

export const hashArg = (hash: string): xdr.ScVal => nativeToScVal(hexToBytes(hash), { type: "bytes" });
export const accountArg = (address: string): xdr.ScVal => new Address(address).toScVal();
export const amountArg = (stroops: bigint | string): xdr.ScVal => nativeToScVal(BigInt(stroops), { type: "i128" });
export const timeArg = (seconds: number): xdr.ScVal => nativeToScVal(BigInt(seconds), { type: "u64" });
export const countArg = (n: number): xdr.ScVal => nativeToScVal(n, { type: "u32" });
export const billArg = (text: string): xdr.ScVal => nativeToScVal(utf8ToBytes(text), { type: "bytes" });

/** The one transfer that belongs to a call of ours: these dollars, from this account, into the contract. */
export const intoContract = (token: string, from: string, contract: string, amount: bigint | string): CallShape => ({
  contract: token,
  function: "transfer",
  args: [accountArg(from), accountArg(contract), amountArg(amount)],
});

/** It never sees a key: every write returns something to sign. */
export class Caller {
  readonly server: rpc.Server;
  protected readonly config: ContractConfig;
  protected readonly contract: Contract;

  constructor(config: ContractConfig) {
    this.config = config;
    this.contract = new Contract(config.contract);
    this.server = new rpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith("http://"), timeout: 15_000 });
  }

  /** The ledger's own clock, so that a wrong clock on the phone changes nothing. */
  async now(): Promise<number> {
    return Number((await patiently(() => this.server.getLatestLedger())).closeTime);
  }

  /** A call that anybody may send, so it must not ask for any permission. */
  protected async anybody(caller: string, operation: xdr.Operation, latest = Infinity): Promise<Unsigned> {
    const transaction = await prepareCall(this.server, {
      source: await this.account(caller),
      operation,
      networkPassphrase: this.config.networkPassphrase,
      validUntil: Math.min((await this.now()) + SIGNING_SECONDS, latest),
      permission: null,
    });
    return { transaction, xdr: transaction.toXdr() };
  }

  /** Asks a contract without sending anything. */
  protected async ask(name: string, args: xdr.ScVal[] = [], contract = this.config.contract): Promise<unknown> {
    const tx = new TransactionBuilder(new Account(NOBODY, "0"), {
      fee: "100",
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(new Contract(contract).call(name, ...args))
      .setTimeout(60)
      .build();
    const seen = await patiently(() => this.server.simulateTransaction(tx));
    if (rpc.Api.isSimulationError(seen)) throw readContractError(seen.error);
    if (!seen.result) throw new LedgerError("unknown", "The network gave no answer.");
    return scValToNative(seen.result.retval) as unknown;
  }

  /** Sends what a wallet has signed and returns the transaction's hash once it is on the ledger. */
  async send(signedXdr: string): Promise<string> {
    const tx = TransactionBuilder.fromXdr(signedXdr, this.config.networkPassphrase);
    if (!("timeBounds" in tx)) throw new LedgerError("refused", "This kind of transaction is not supported.");
    return sendAndWait(this.server, tx);
  }

  protected async account(address: string): Promise<Account> {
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
