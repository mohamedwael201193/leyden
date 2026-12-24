// Stand-ins for the receiving side: a ledger that keeps the jar's rules and a node that holds payments.
import type { Lock } from "@leyden/pay";
import { randomBytes } from "node:crypto";
import type { LockOrder, ReceiveLedger, Remember } from "../src/chain.ts";
import { Receiver } from "../src/inbound.ts";
import type { ReceiverConfig } from "../src/inbound.ts";
import type { HoldNode, HoldOrder, Incoming, NodeInfo } from "../src/node.ts";
import type { Store } from "../src/store.ts";
import type { FakeClock } from "./fakes.ts";
import { sha, TOKEN, US } from "./fakes.ts";
import { shopNodeId, writeInvoice } from "./invoice.ts";

const tick = (): Promise<void> => new Promise((done) => setImmediate(done));
const tx = (): string => randomBytes(32).toString("hex");

export class FakeReceiveLedger implements ReceiveLedger {
  readonly locks = new Map<string, Lock>();
  readonly claims = new Map<string, { secret: string; tx: string }>();
  readonly sent = new Set<string>();
  /** Everything that happened, in order, shared with the node to check what came first. */
  readonly timeline: string[];
  purse = 1_000_000_000n;
  /** The receiver's browser: called once our lock is on the ledger. */
  onLock: ((hash: string) => void) | null = null;
  /** The program "dies" right after the lock reaches the ledger and never hears back. */
  dieAfterLock = false;
  readonly clock: FakeClock;
  constructor(clock: FakeClock, timeline: string[]) {
    this.clock = clock;
    this.timeline = timeline;
  }

  async readLock(hash: string): Promise<Lock | null> {
    await tick();
    const lock = this.locks.get(hash);
    return lock ? { ...lock } : null;
  }
  now = (): Promise<number> => Promise.resolve(this.clock.seconds());
  balance = (): Promise<bigint> => Promise.resolve(this.purse);
  landed = (hash: string): Promise<boolean> => Promise.resolve(this.sent.has(hash));
  secretOf = (hash: string): Promise<{ secret: string; tx: string } | null> => Promise.resolve(this.claims.get(hash) ?? null);

  async lockFor(order: LockOrder, remember: Remember): Promise<string> {
    if (this.locks.has(order.hash)) throw new Error("HashUsed");
    if (this.purse < BigInt(order.stroops)) throw new Error("not enough");
    const hash = tx();
    await remember(hash);
    this.clock.ms += 5000;
    this.purse -= BigInt(order.stroops);
    this.locks.set(order.hash, {
      payer: US, payee: order.payee, token: TOKEN, amount: BigInt(order.stroops), acceptBy: order.acceptBy, refundAt: order.refundAt, state: "waiting",
    });
    this.sent.add(hash);
    this.timeline.push("lock");
    if (this.dieAfterLock) return new Promise<never>(() => undefined);
    this.onLock?.(order.hash);
    return hash;
  }

  async refund(hash: string, remember: Remember): Promise<string> {
    const lock = this.locks.get(hash);
    if (!lock || lock.state !== "waiting" || this.clock.seconds() < lock.acceptBy) throw new Error("TooEarly or Closed");
    const sent = tx();
    await remember(sent);
    this.clock.ms += 5000;
    lock.state = "returned";
    this.purse += lock.amount;
    this.sent.add(sent);
    this.timeline.push("refund");
    return sent;
  }

  /** The receiver opens the jar with the secret, as the contract allows: only before the deadline. */
  receiverClaims(secret: string): boolean {
    const hash = sha(secret);
    const lock = this.locks.get(hash);
    if (!lock || lock.state !== "waiting" || this.clock.seconds() >= lock.acceptBy) return false;
    lock.state = "paid";
    const sent = tx();
    this.claims.set(hash, { secret, tx: sent });
    this.timeline.push("receiver claims");
    return true;
  }
}

export class FakeHoldNode implements HoldNode {
  readonly invoices = new Map<string, HoldOrder>();
  readonly #incoming = new Map<string, Incoming>();
  readonly timeline: string[];
  height = 1000;
  canReceiveMsat = 10_000_000_000;
  readonly clock: FakeClock;
  constructor(clock: FakeClock, timeline: string[]) {
    this.clock = clock;
    this.timeline = timeline;
  }

  async info(): Promise<NodeInfo> {
    await tick();
    return {
      node_id: shopNodeId(), running: true, height: this.height, synced_at: this.clock.seconds(), can_send_msat: 0,
      channels: [{ usable: true, can_receive_msat: this.canReceiveMsat }],
    };
  }
  async hold(order: HoldOrder): Promise<string> {
    await tick();
    if (this.invoices.has(order.hash)) throw new Error("this hash was already used");
    this.invoices.set(order.hash, order);
    return writeInvoice({ createdAt: this.clock.seconds(), msat: BigInt(order.msat), hash: order.hash, expiry: order.expiry, note: order.note });
  }
  async incoming(hash: string): Promise<Incoming> {
    await tick();
    const seen = this.#incoming.get(hash);
    if (seen) return { ...seen, height: this.height };
    return { status: this.invoices.has(hash) ? "pending" : "none" };
  }
  /** A Lightning wallet pays the invoice and the node holds the payment. */
  pay(hash: string, change: Partial<Incoming> = {}): void {
    const order = this.invoices.get(hash);
    if (!order) throw new Error("no such invoice");
    this.#incoming.set(hash, { status: "held", amount_msat: order.msat, claim_deadline: this.height + 140, ...change });
  }
  async take(secret: string): Promise<Incoming> {
    const hash = sha(secret);
    const seen = await this.incoming(hash);
    if (seen.status !== "held") return seen;
    this.#incoming.set(hash, { ...seen, status: "succeeded" });
    this.timeline.push("node takes");
    return { status: "claiming" };
  }
  async release(hash: string): Promise<Incoming> {
    const seen = await this.incoming(hash);
    if (seen.status === "held") {
      this.#incoming.set(hash, { status: "failed" });
      this.timeline.push("node releases");
    }
    return this.incoming(hash);
  }
}

export const RECEIVE_CONFIG: ReceiverConfig = {
  provider: US, contract: `C${"J".repeat(55)}`, token: TOKEN, minStroops: 5_000_000, maxStroops: 250_000_000,
  maxOpenStroops: 1_000_000_000, feeBps: 100, windowSeconds: 300, invoiceSeconds: 600, finalBlocks: 144, blockSeconds: 30,
};

export function makeReceiving(store: Store, clock: FakeClock, config: Partial<ReceiverConfig> = {}) {
  const timeline: string[] = [];
  const ledger = new FakeReceiveLedger(clock, timeline);
  const node = new FakeHoldNode(clock, timeline);
  const prices = { current: () => Promise.resolve({ usdPerBtc: "48400.00", sources: ["coinbase", "kraken"], at: clock.seconds() }) };
  const parts = { store, ledger, node, prices, clock, log: () => undefined, config: { ...RECEIVE_CONFIG, ...config } };
  return { ledger, node, timeline, parts, receiver: new Receiver(parts) };
}
