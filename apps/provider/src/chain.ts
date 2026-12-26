// The provider's side of the jar on Stellar.
import { accountArg, amountArg, freeBond, hashArg, intoContract, Jar, LedgerError, prepareCall, sendAndWait, TabDesk, timeArg, toHex } from "@leyden/pay";
import type { CallShape, Lock, Tab, Voucher } from "@leyden/pay";
import { Account, Address, Contract, nativeToScVal, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import type { Keypair } from "@stellar/stellar-sdk";
import type { Call, PaymentRow } from "./store.ts";
import { realClock, remember as keepFor } from "./tools.ts";

export type JarEvent = "locked" | "accepted" | "claimed" | "returned" | "released";
export interface Seen {
  hash: string;
  payer: string;
  tx: string;
  at: number;
  /** What the lock holds, when the event says it. */
  amount?: bigint;
  /** The Lightning node of the bill that the contract has read. */
  node?: string;
}
/** The dollars that the provider puts in the jar for a receiver. */
export interface LockOrder {
  payee: string;
  hash: string;
  stroops: string;
  /** The receiver's last moment to take them. */
  until: number;
}

/** The dollars of one payment: whose they are, and what we have seen of them. */
export type Dollars = Pick<PaymentRow, "hash" | "payer" | "stroops" | "refundAt">;

/** What the receiving side needs from the ledger. */
export interface ReceiveLedger {
  /** Dollars that we hold for a receiver under this hash. */
  readHold(hash: string): Promise<Lock | null>;
  now(): Promise<number>;
  hold(order: LockOrder, remember: Remember): Promise<string>;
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
  readLock(hash: string, payer: string): Promise<Lock | null>;
  /** Sends one call and returns its transaction once it is on the ledger. */
  call(call: Call, dollars: Dollars, secret: string | null, remember: Remember): Promise<string>;
  landed(tx: string): Promise<boolean>;
  findEvent(event: JarEvent, hash: string, payer: string, since: number): Promise<Seen | null>;
  /** What we can still promise: ten times the free part of our bond. One dollar of it is never free. */
  room(): Promise<bigint>;
  /** How many of our transactions wait for their turn. */
  waiting(): number;
}

/** What the tabs need from the ledger. */
export interface TabLedger {
  readTab(id: string): Promise<Tab | null>;
  now(): Promise<number>;
  closeTab(id: string, voucher: Voucher | null, secret: string | null, remember: Remember): Promise<string>;
  /** The secret of the last purchase came after the tab was closed. */
  claimTab(id: string, secret: string, remember: Remember): Promise<string>;
  /** The last purchase never arrived, so its dollars need not wait any longer. */
  giveBackTab(id: string, remember: Remember): Promise<string>;
}

export interface ChainConfig {
  rpcUrl: string;
  passphrase: string;
  contract: string;
  token: string;
  /** The contract that keeps tabs, or null when we keep none. */
  tab: string | null;
  key: Keypair;
}

/** Long enough for a busy ledger, short enough to learn soon that a transaction is lost. */
const VALID_SECONDS = 45;
const PAGE = 100;
/** The network's own limit on how far one request for events may look. */
const SCAN_LEDGERS = 10_000;
/** Ledgers close about every five seconds. Four leaves some room. */
const LEDGER_SECONDS = 4;
/** In ledgers. */
const TWO_WEEKS = 14 * 17_280;

export class Chain implements Ledger, ReceiveLedger, TabLedger {
  readonly #config: ChainConfig;
  readonly #server: rpc.Server;
  readonly #jar: Jar;
  readonly #contract: Contract;
  readonly #tabs: TabDesk | null;
  readonly #us: string;
  readonly #line = new Line();

  constructor(config: ChainConfig) {
    this.#config = config;
    this.#jar = new Jar({ ...config, networkPassphrase: config.passphrase });
    this.#server = this.#jar.server;
    this.#tabs = config.tab === null ? null : new TabDesk({ ...config, networkPassphrase: config.passphrase, contract: config.tab });
    this.#contract = new Contract(config.contract);
    this.#us = config.key.publicKey();
  }

  async checkNetwork(): Promise<void> {
    const { passphrase } = await this.#server.getNetwork();
    if (passphrase !== this.#config.passphrase) throw new Error("STELLAR_RPC_URL belongs to another network");
    if ((await this.#jar.token()) !== this.#config.token) throw new Error("JAR_CONTRACT holds another token than TOKEN_CONTRACT");
    if (this.#tabs && (await this.#tabs.token()) !== this.#config.token) throw new Error("TAB_CONTRACT holds another token than TOKEN_CONTRACT");
  }

  /**
   * Puts our web address and our bond on the ledger, so that wallets find us and know what we stand to lose.
   * Only the missing part of the bond is sent. Returns the transaction, or null when everything is in place.
   */
  async openShop(url: string, bond: bigint): Promise<string | null> {
    const us = await this.#jar.provider(this.#us);
    const missing = bond - (us?.bond ?? 0n);
    if (us && us.url === url && missing <= 0n) return null;
    const more = missing > 0n ? missing : 0n;
    const { contract, token } = this.#config;
    const permission: CallShape = { contract, function: "open", inside: more > 0n ? [intoContract(token, this.#us, contract, more)] : [] };
    const operation = this.#contract.call("open", accountArg(this.#us), nativeToScVal(url, { type: "string" }), amountArg(more));
    return this.#line.add(true, () => this.#sign(operation, permission, () => Promise.resolve()));
  }

  /**
   * Pays for two more months of the contract and its code on the ledger, once less than two weeks are left.
   * Returns the transaction, or null when it is not time yet.
   */
  async stay(): Promise<string | null> {
    const tab = this.#config.tab === null ? null : await this.#stay(new Contract(this.#config.tab));
    return (await this.#stay(this.#contract)) ?? tab;
  }

  async #stay(contract: Contract): Promise<string | null> {
    const instance = contract.getFootprint();
    const { entries, latestLedger } = await this.#server.getLedgerEntries(instance);
    const data = entries[0]?.val;
    const executable = data?.type === "contractData" && data.contractData.val.type === "scvContractInstance" ? data.contractData.val.instance.executable : null;
    if (executable?.type !== "contractExecutableWasm") throw new Error("the ledger does not show the contract");
    const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.wasmHash }));
    const ends = [...entries, ...(await this.#server.getLedgerEntries(code)).entries].map((e) => e.liveUntilLedgerSeq ?? 0);
    if (Math.min(...ends) - latestLedger > TWO_WEEKS) return null;
    return this.#line.add(false, () => this.#sign(contract.call("stay"), null, () => Promise.resolve()));
  }

  readonly #bond = keepFor(3000, realClock, () => this.#jar.provider(this.#us));
  async room(): Promise<bigint> {
    const us = await this.#bond();
    const free = us ? freeBond(us) : 0n;
    return free > 0n ? free * 10n : 0n;
  }

  readLock(hash: string, payer: string): Promise<Lock | null> {
    return this.#jar.readLock(hash, payer);
  }

  readHold(hash: string): Promise<Lock | null> {
    return this.#jar.readLock(hash, this.#us);
  }

  /**
   * One account signs everything, so one transaction goes at a time and sequence numbers never collide.
   * A lost answer is harmless: the jar moves each lock forward only once, and the caller reads the
   * lock again before it repeats a call.
   */
  call(call: Call, dollars: Dollars, secret: string | null, remember: Remember): Promise<string> {
    const [hash, payer] = [hashArg(dollars.hash), accountArg(dollars.payer)];
    const operation = {
      // We promise for exactly the dollars that we have seen. The contract refuses if the payer has changed them.
      accept: () => this.#contract.call("accept", hash, payer, amountArg(dollars.stroops), timeArg(dollars.refundAt)),
      claim: () => this.#contract.call("claim", payer, hashArg(secret ?? "")),
      give_back: () => this.#contract.call("give_back", hash, payer),
      release: () => this.#contract.call("release", hash, payer),
    }[call]();
    const permission = call === "claim" ? null : { contract: this.#config.contract, function: call };
    return this.#line.add(call === "accept", () => this.#sign(operation, permission, remember));
  }

  readTab(id: string): Promise<Tab | null> {
    return this.#desk().read(id);
  }

  closeTab(id: string, voucher: Voucher | null, secret: string | null, remember: Remember): Promise<string> {
    const permission = { contract: this.#config.tab ?? "", function: "close" };
    return this.#line.add(false, () => this.#sign(this.#desk().closing(id, voucher, secret), permission, remember));
  }

  claimTab(id: string, secret: string, remember: Remember): Promise<string> {
    return this.#line.add(false, () => this.#sign(this.#desk().claiming(id, secret), null, remember));
  }

  giveBackTab(id: string, remember: Remember): Promise<string> {
    const permission = { contract: this.#config.tab ?? "", function: "give_back" };
    return this.#line.add(false, () => this.#sign(this.#desk().givingBack(id), permission, remember));
  }

  #desk(): TabDesk {
    if (!this.#tabs) throw new Error("this provider keeps no tabs");
    return this.#tabs;
  }

  waiting(): number {
    return this.#line.waiting;
  }

  now(): Promise<number> {
    return this.#jar.now();
  }

  hold(order: LockOrder, remember: Remember): Promise<string> {
    const { contract, token } = this.#config;
    const operation = this.#contract.call(
      "hold",
      accountArg(this.#us),
      accountArg(order.payee),
      amountArg(order.stroops),
      hashArg(order.hash),
      timeArg(order.until),
    );
    // Only this exact transfer of our own token may be signed for.
    const permission = { contract, function: "hold", inside: [intoContract(token, this.#us, contract, order.stroops)] };
    return this.#line.add(true, () => this.#sign(operation, permission, remember));
  }

  refund(hash: string, remember: Remember): Promise<string> {
    return this.#line.add(false, () => this.#sign(this.#contract.call("refund", hashArg(hash), accountArg(this.#us)), null, remember));
  }

  /** The payer's dollars go back to the payer. Anyone may send this once the time is over. */
  sendHome(hash: string, payer: string, remember: Remember): Promise<string> {
    return this.#line.add(false, () => this.#sign(this.#contract.call("refund", hashArg(hash), accountArg(payer)), null, remember));
  }

  async secretOf(hash: string, payee: string, since: number): Promise<{ secret: string; tx: string } | null> {
    const event = await this.#find("claimed", hash, since, payee, this.#us);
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

  async #sign(operation: ReturnType<Contract["call"]>, permission: CallShape | null, remember: Remember): Promise<string> {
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

  async findEvent(event: JarEvent, hash: string, payer: string, since: number): Promise<Seen | null> {
    const found = await this.#find(event, hash, since, this.#us, payer);
    return found ? this.#seen(found) : null;
  }

  async #find(event: JarEvent, hash: string, since: number, payee: string, payer: string): Promise<rpc.Api.EventResponse | null> {
    const { latestLedger, oldestLedger } = await this.#server.getHealth();
    const age = Math.max(0, Math.floor(Date.now() / 1000) - since);
    let from = Math.max(oldestLedger + 10, latestLedger - Math.ceil(age / LEDGER_SECONDS) - 20);
    const filters = [this.#filter(event, hashArg(hash).toXdr("base64"), payee)];
    for (; from <= latestLedger; from += SCAN_LEDGERS) {
      const page = await this.#server.getEvents({ filters, startLedger: from, limit: PAGE });
      // Several people can have dollars in the jar for one bill.
      const theirs = page.events.find((e) => this.#seen(e).payer === payer);
      if (theirs) return theirs;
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
    const { amount, payer, node } = (typeof data === "object" && data !== null ? data : {}) as { amount?: unknown; payer?: unknown; node?: unknown };
    return {
      hash: toHex(scValToNative(topic) as Uint8Array),
      payer: typeof payer === "string" ? payer : "",
      tx: e.txHash,
      at: Math.floor(Date.parse(e.ledgerClosedAt) / 1000),
      ...(typeof amount === "bigint" ? { amount } : {}),
      ...(node instanceof Uint8Array ? { node: toHex(node) } : {}),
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
