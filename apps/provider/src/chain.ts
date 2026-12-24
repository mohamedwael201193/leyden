// The provider's side of the jar on Stellar.
import { hashArg, Jar, LedgerError, prepareCall, sendAndWait, toHex } from "@leyden/pay";
import type { Lock } from "@leyden/pay";
import { Account, Address, Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Keypair } from "@stellar/stellar-sdk";
import type { Call } from "./store.ts";

export type JarEvent = "locked" | "accepted" | "claimed" | "returned";
export interface Seen {
  hash: string;
  tx: string;
  at: number;
  /** What the lock holds, when the event says it. */
  amount?: bigint;
}
/** The dollars that the provider puts in the jar for a receiver. */
export interface LockOrder {
  payee: string;
  hash: string;
  stroops: string;
  acceptBy: number;
  refundAt: number;
}

/** What the receiving side needs from the ledger. */
export interface ReceiveLedger {
  readLock(hash: string): Promise<Lock | null>;
  now(): Promise<number>;
  lockFor(order: LockOrder, remember: Remember): Promise<string>;
  /** The way back after the receiver's time ran out. Anyone may send it. */
  refund(hash: string, remember: Remember): Promise<string>;
  landed(tx: string): Promise<boolean>;
  /** The secret that opened a lock for this payee, read from the ledger's event. */
  secretOf(hash: string, payee: string, since: number): Promise<{ secret: string; tx: string } | null>;
  /** Our own balance of the token, in stroops. */
  balance(): Promise<bigint>;
}
/** Called with the transaction's hash after signing and before sending. */
export type Remember = (tx: string) => Promise<void>;

export interface Ledger {
  readLock(hash: string): Promise<Lock | null>;
  /** Sends one call and returns its transaction once it is on the ledger. */
  call(call: Call, hash: string, secret: string | null, remember: Remember): Promise<string>;
  landed(tx: string): Promise<boolean>;
  findEvent(event: JarEvent, hash: string, since: number): Promise<Seen | null>;
  /** How many of our transactions wait for their turn. */
  waiting(): number;
}

export interface ChainConfig {
  rpcUrl: string;
  passphrase: string;
  contract: string;
  token: string;
  key: Keypair;
}

/** Long enough for a busy ledger, short enough to learn soon that a transaction is lost. */
const VALID_SECONDS = 45;
const PAGE = 100;
/** The network's own limit on how far one request for events may look. */
const SCAN_LEDGERS = 10_000;
/** Ledgers close about every five seconds. Four leaves some room. */
const LEDGER_SECONDS = 4;

export class Chain implements Ledger, ReceiveLedger {
  readonly #config: ChainConfig;
  readonly #server: rpc.Server;
  readonly #jar: Jar;
  readonly #contract: Contract;
  readonly #us: string;
  readonly #line = new Line();

  constructor(config: ChainConfig) {
    this.#config = config;
    this.#jar = new Jar({ ...config, networkPassphrase: config.passphrase });
    this.#server = this.#jar.server;
    this.#contract = new Contract(config.contract);
    this.#us = config.key.publicKey();
  }

  async checkNetwork(): Promise<void> {
    const { passphrase } = await this.#server.getNetwork();
    if (passphrase !== this.#config.passphrase) throw new Error("STELLAR_RPC_URL belongs to another network");
  }

  readLock(hash: string): Promise<Lock | null> {
    return this.#jar.readLock(hash);
  }

  /**
   * One account signs everything, so one transaction goes at a time and sequence numbers never collide.
   * A lost answer is harmless: the jar moves each lock forward only once, and the caller reads the
   * lock again before it repeats a call.
   */
  call(call: Call, hash: string, secret: string | null, remember: Remember): Promise<string> {
    const job = async (): Promise<string> => {
      const operation =
        call === "claim" ? this.#contract.call("claim", hashArg(secret ?? "")) : this.#contract.call(call, hashArg(hash));
      const tx = await prepareCall(this.#server, {
        source: await this.#server.getAccount(this.#us),
        operation,
        networkPassphrase: this.#config.passphrase,
        validUntil: (await this.#jar.now()) + VALID_SECONDS,
        permission: call === "claim" ? null : { contract: this.#config.contract, function: call },
      });
      tx.sign(this.#config.key);
      await remember(toHex(tx.hash()));
      return sendAndWait(this.#server, tx);
    };
    return this.#line.add(call === "accept", job);
  }

  waiting(): number {
    return this.#line.waiting;
  }

  now(): Promise<number> {
    return this.#jar.now();
  }

  lockFor(order: LockOrder, remember: Remember): Promise<string> {
    const { contract, token } = this.#config;
    const operation = this.#contract.call(
      "lock",
      new Address(this.#us).toScVal(),
      new Address(order.payee).toScVal(),
      new Address(token).toScVal(),
      nativeToScVal(BigInt(order.stroops), { type: "i128" }),
      hashArg(order.hash),
      nativeToScVal(BigInt(order.acceptBy), { type: "u64" }),
      nativeToScVal(BigInt(order.refundAt), { type: "u64" }),
    );
    // Only this exact transfer of our own token may be signed for.
    const permission = { contract, function: "lock", inside: [{ contract: token, function: "transfer" }] };
    return this.#line.add(true, () => this.#sign(operation, permission, remember));
  }

  refund(hash: string, remember: Remember): Promise<string> {
    return this.#line.add(false, () => this.#sign(this.#contract.call("refund", hashArg(hash)), null, remember));
  }

  async secretOf(hash: string, payee: string, since: number): Promise<{ secret: string; tx: string } | null> {
    const event = await this.#find("claimed", hash, since, payee);
    if (!event) return null;
    const data: unknown = scValToNative(event.value) as unknown;
    const secret = typeof data === "object" && data !== null && "secret" in data ? data.secret : null;
    if (!(secret instanceof Uint8Array)) return null;
    return { secret: toHex(secret), tx: event.txHash };
  }

  async balance(): Promise<bigint> {
    const value = await this.#view("balance", new Address(this.#us).toScVal());
    return typeof value === "bigint" ? value : 0n;
  }

  async #sign(operation: ReturnType<Contract["call"]>, permission: Parameters<typeof prepareCall>[1]["permission"], remember: Remember): Promise<string> {
    const tx = await prepareCall(this.#server, {
      source: await this.#server.getAccount(this.#us),
      operation,
      networkPassphrase: this.#config.passphrase,
      validUntil: (await this.#jar.now()) + VALID_SECONDS,
      permission,
    });
    tx.sign(this.#config.key);
    await remember(toHex(tx.hash()));
    return sendAndWait(this.#server, tx);
  }

  async landed(tx: string): Promise<boolean> {
    return (await this.#server.getTransaction(tx)).status === rpc.Api.GetTransactionStatus.SUCCESS;
  }

  async findEvent(event: JarEvent, hash: string, since: number): Promise<Seen | null> {
    const found = await this.#find(event, hash, since, this.#us);
    return found ? this.#seen(found) : null;
  }

  async #find(event: JarEvent, hash: string, since: number, payee: string): Promise<rpc.Api.EventResponse | null> {
    const { latestLedger, oldestLedger } = await this.#server.getHealth();
    const age = Math.max(0, Math.floor(Date.now() / 1000) - since);
    let from = Math.max(oldestLedger + 10, latestLedger - Math.ceil(age / LEDGER_SECONDS) - 20);
    const filters = [this.#filter(event, hashArg(hash).toXdr("base64"), payee)];
    for (; from <= latestLedger; from += SCAN_LEDGERS) {
      const page = await this.#server.getEvents({ filters, startLedger: from, limit: 1 });
      const [first] = page.events;
      if (first) return first;
    }
    return null;
  }

  /** Locks that name us, after the cursor. Without a usable cursor it starts half an hour back. */
  async newLocks(cursor: string | null): Promise<{ locks: Seen[]; cursor: string; more: boolean }> {
    const filters = [this.#filter("locked", "*")];
    const page = await this.#eventsAfter(filters, cursor);
    return { locks: page.events.map((e) => this.#seen(e)), cursor: page.cursor, more: page.events.length === PAGE };
  }

  async #eventsAfter(filters: rpc.Api.EventFilter[], cursor: string | null): Promise<rpc.Api.GetEventsResponse> {
    if (cursor !== null) {
      try {
        return await this.#server.getEvents({ filters, cursor, limit: PAGE });
      } catch (e) {
        // After a very long stop the cursor points to a ledger that the network already dropped.
        const health = await this.#server.getHealth();
        const ledger = Number(BigInt(cursor.split("-")[0] ?? "0") >> 32n);
        if (ledger >= health.oldestLedger) throw e;
        return this.#server.getEvents({ filters, startLedger: health.oldestLedger + 10, limit: PAGE });
      }
    }
    const { latestLedger, oldestLedger } = await this.#server.getHealth();
    const startLedger = Math.max(oldestLedger + 10, latestLedger - 360);
    return this.#server.getEvents({ filters, startLedger, limit: PAGE });
  }

  #filter(event: JarEvent, hash: string, payee = this.#us): rpc.Api.EventFilter {
    const name = nativeToScVal(event, { type: "symbol" }).toXdr("base64");
    const who = new Address(payee).toScVal().toXdr("base64");
    return { type: "contract", contractIds: [this.#config.contract], topics: [[name, who, hash]] };
  }

  #seen(e: rpc.Api.EventResponse): Seen {
    const topic = e.topic[2];
    if (!topic) throw new Error("the event has no hash");
    let data: unknown = null;
    try {
      data = scValToNative(e.value) as unknown;
    } catch {
      // An event that cannot be read only loses its amount.
    }
    const amount = typeof data === "object" && data !== null && "amount" in data ? data.amount : undefined;
    return {
      hash: toHex(scValToNative(topic) as Uint8Array),
      tx: e.txHash,
      at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000),
      ...(typeof amount === "bigint" ? { amount } : {}),
    };
  }

  /** XLM for fees, in whole coins. Zero when the account does not exist. */
  async xlm(): Promise<number> {
    try {
      return Number((await this.#server.getAccountEntry(this.#us)).balance) / 1e7;
    } catch (e) {
      if (e instanceof Error && /not found/i.test(e.message)) return 0;
      throw e;
    }
  }

  /** A claim fails when our account cannot hold the token, and then the shop would be paid for nothing. */
  async canReceive(): Promise<boolean> {
    try {
      return (await this.#view("authorized", new Address(this.#us).toScVal())) === true;
    } catch (e) {
      if (e instanceof LedgerError) return false;
      throw e;
    }
  }

  async #view(name: string, ...args: Parameters<Contract["call"]> extends [string, ...infer A] ? A : never): Promise<unknown> {
    const tx = new TransactionBuilder(new Account(this.#us, "0"), { fee: "100", networkPassphrase: this.#config.passphrase })
      .addOperation(new Contract(this.#config.token).call(name, ...args))
      .setTimeout(60)
      .build();
    const seen = await this.#server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(seen)) throw new LedgerError("refused", "The token refused the question.");
    return seen.result ? scValToNative(seen.result.retval) : undefined;
  }
}

/**
 * One transaction at a time, so sequence numbers never collide.
 * Promises go first: every payer's two minutes are running, while a claim can wait a little.
 */
class Line {
  readonly #jobs: { urgent: boolean; run: () => Promise<void> }[] = [];
  #busy = false;

  get waiting(): number {
    return this.#jobs.length;
  }

  add<T>(urgent: boolean, job: () => Promise<T>): Promise<T> {
    return new Promise<T>((done, fail) => {
      const item = { urgent, run: () => job().then(done, fail) };
      const after = urgent ? this.#jobs.findIndex((j) => !j.urgent) : -1;
      if (after === -1) this.#jobs.push(item);
      else this.#jobs.splice(after, 0, item);
      this.#next();
    });
  }

  #next(): void {
    if (this.#busy) return;
    const item = this.#jobs.shift();
    if (!item) return;
    this.#busy = true;
    void item.run().finally(() => {
      this.#busy = false;
      this.#next();
    });
  }
}
