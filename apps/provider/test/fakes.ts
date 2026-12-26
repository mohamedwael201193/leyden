// Stand-ins for the ledger, the Lightning node and the clock. They keep the same rules as the real ones.
import { decodeInvoice, LedgerError } from "@leyden/pay";
import type { Lock } from "@leyden/pay";
import { createHash, randomBytes } from "node:crypto";
import type { Dollars, JarEvent, Ledger, Remember, Seen } from "../src/chain.ts";
import { sqlite } from "../src/databases.ts";
import { Engine } from "../src/engine.ts";
import type { EngineParts } from "../src/engine.ts";
import type { LightningNode, NodeInfo, Outcome, PayOrder } from "../src/node.ts";
import { SqlStore } from "../src/store.ts";
import type { Call, QuoteRow } from "../src/store.ts";
import type { Clock } from "../src/tools.ts";
import { shopNodeId } from "./invoice.ts";

export const US = `G${"U".repeat(55)}`;
export const PAYER = `G${"P".repeat(55)}`;
export const TOKEN = `C${"T".repeat(55)}`;
export const START = 1_798_100_000;
const HOUR = 3600;
/** What the contract has read in the bill of every quote below. */
export const BILL = { node: shopNodeId(), msat: 8_262_000n, about: "ab".repeat(32) };
/** Each payer has dollars of their own under a hash. */
const at = (hash: string, payer: string): string => `${hash} ${payer}`;

export const sha = (hex: string): string => createHash("sha256").update(Buffer.from(hex, "hex")).digest("hex");
const tick = (): Promise<void> => new Promise((done) => setImmediate(done));

/** Waiting takes no real time here: the clock jumps. */
export class FakeClock implements Clock {
  ms = START * 1000;
  now = (): number => this.ms;
  seconds = (): number => Math.floor(this.ms / 1000);
  async sleep(ms: number): Promise<void> {
    this.ms += ms;
    await tick();
  }
}

export class FakeLedger implements Ledger {
  readonly locks = new Map<string, Lock>();
  readonly events: (Seen & { event: JarEvent })[] = [];
  readonly calls: Call[] = [];
  /** Somebody always uses the permissionless refund as soon as it opens. */
  strangerRefunds = false;
  /** Accounts that take no dollars. */
  readonly blocked = new Set<string>();
  /** What the bond still allows us to promise. */
  bondRoom = 10_000_000_000n;
  /** Something that happens while a call of ours is on its way to the ledger. */
  onWay: (() => void) | null = null;
  readonly clock: FakeClock;
  #seq = 0;
  constructor(clock: FakeClock) {
    this.clock = clock;
  }

  lock(hash: string, change: Partial<Lock> = {}): void {
    const now = this.clock.seconds();
    const base: Lock = {
      payer: PAYER, payee: US, amount: 40_400_000n, acceptBy: now + 120, refundAt: now + 48 * HOUR, state: "waiting", bill: BILL,
    };
    const lock = { ...base, ...change };
    this.locks.set(at(hash, lock.payer), lock);
    this.#record("locked", hash, lock.payer);
  }

  /** The lock of the payer that most tests are about. */
  of = (hash: string, payer = PAYER): Lock | undefined => this.locks.get(at(hash, payer));

  async readLock(hash: string, payer: string): Promise<Lock | null> {
    await tick();
    const lock = this.of(hash, payer);
    if (!lock) return null;
    if (this.strangerRefunds && this.clock.seconds() >= this.#opens(lock) && this.#open(lock)) {
      lock.state = "returned";
      this.#record("returned", hash, payer);
    }
    return { ...lock };
  }

  async call(call: Call, dollars: Dollars, secret: string | null, remember: Remember): Promise<string> {
    const { hash, payer } = dollars;
    const before = this.of(hash, payer);
    if (!before) throw new Error("not found");
    const tx = (++this.#seq).toString(16).padStart(64, "0");
    await remember(tx);
    this.onWay?.();
    // The ledger looks at what is there when the call arrives, not when it was written.
    const lock = this.of(hash, payer) ?? before;
    if (call === "give_back" && this.blocked.has(payer)) throw new LedgerError("no_trustline", "This account cannot hold USDC yet.");
    if (!this.#open(lock) || (call === "accept" && lock.state !== "waiting")) throw new Error("closed");
    if (call === "accept" && (lock.amount !== BigInt(dollars.stroops) || lock.refundAt !== dollars.refundAt)) throw new Error("changed");
    if (call === "claim" && lock.state !== "accepted") throw new Error("not accepted");
    if (call === "claim" && (secret === null || sha(secret) !== hash)) throw new Error("wrong secret");
    if ((call === "accept" || call === "claim") && this.clock.seconds() >= (call === "accept" ? lock.acceptBy : this.#opens(lock))) {
      throw new Error("too late");
    }
    if (call === "accept" && this.bondRoom < lock.amount) throw new Error("bond too small");
    this.calls.push(call);
    this.clock.ms += 5000;
    lock.state = ({ accept: "accepted", claim: "paid", give_back: "returned", release: "owed" } as const)[call];
    this.#record(({ accept: "accepted", claim: "claimed", give_back: "returned", release: "released" } as const)[call], hash, payer, tx);
    return tx;
  }

  room = (): Promise<bigint> => Promise.resolve(this.bondRoom);
  waiting = (): number => 0;
  landed = (tx: string): Promise<boolean> => Promise.resolve(this.events.some((e) => e.tx === tx));
  findEvent = (event: JarEvent, hash: string, payer: string): Promise<Seen | null> =>
    Promise.resolve(this.events.find((e) => e.event === event && e.hash === hash && e.payer === payer) ?? null);

  #open = (lock: Lock): boolean => lock.state === "waiting" || lock.state === "accepted";
  #opens = (lock: Lock): number => (lock.state === "waiting" ? lock.acceptBy : lock.refundAt);
  #record(event: JarEvent, hash: string, payer: string, tx = randomBytes(32).toString("hex")): void {
    this.events.push({ event, hash, payer, tx, at: this.clock.seconds() });
  }
}

export class FakeNode implements LightningNode {
  readonly secrets = new Map<string, string>();
  /** How often money really left for each hash. */
  readonly sent = new Map<string, number>();
  readonly orders: PayOrder[] = [];
  readonly #known = new Map<string, { result: "succeeded" | "failed" | "pending"; readyAt: number }>();
  result: "succeeded" | "failed" | "pending" = "succeeded";
  takesMs = 1500;
  down = false;
  refuses = false;
  canSendMsat = 1_000_000_000;
  readonly clock: FakeClock;
  constructor(clock: FakeClock) {
    this.clock = clock;
  }

  async info(): Promise<NodeInfo> {
    await this.#reach();
    return {
      node_id: "02".padEnd(66, "0"), running: true, height: 100, synced_at: this.clock.seconds(),
      can_send_msat: this.canSendMsat, channels: [{ usable: true }],
    };
  }
  async pay(order: PayOrder): Promise<Outcome | "refused"> {
    await this.#reach();
    this.orders.push(order);
    if (this.refuses) return "refused";
    const hash = order.invoice.startsWith("ln") ? decodeInvoice(order.invoice).hash : order.invoice.replace("invoice:", "");
    if (!this.#known.has(hash)) {
      this.sent.set(hash, (this.sent.get(hash) ?? 0) + 1);
      this.#known.set(hash, { result: this.result, readyAt: this.clock.ms + this.takesMs });
    }
    return this.#look(hash);
  }
  async payment(hash: string): Promise<Outcome> {
    await this.#reach();
    return this.#look(hash);
  }
  finish(hash: string, result: "succeeded" | "failed"): void {
    this.#known.set(hash, { result, readyAt: 0 });
  }
  outcome = (hash: string): string => this.#look(hash).status;
  #look(hash: string): Outcome {
    const p = this.#known.get(hash);
    if (!p) return { status: "none" };
    if (p.result === "pending" || this.clock.ms < p.readyAt) return { status: "pending" };
    if (p.result === "failed") return { status: "failed" };
    return { status: "succeeded", secret: this.secrets.get(hash) ?? null, fee_msat: 1000 };
  }
  async #reach(): Promise<void> {
    await tick();
    if (this.down) throw new Error("connection refused");
  }
}

export async function makeWorld() {
  const clock = new FakeClock();
  const ledger = new FakeLedger(clock);
  const node = new FakeNode(clock);
  const store = await SqlStore.open(sqlite(":memory:"));
  const parts: EngineParts = {
    store, ledger, node, clock,
    log: () => undefined,
    config: { provider: US, maxBlocks: 1008, paymentRoom: 49_000, maxOpenStroops: 1_000_000_000, wayBps: 50 },
  };
  return {
    clock, ledger, node, store, parts,
    engine: new Engine(parts),
    async quote(change: Partial<QuoteRow> = {}): Promise<QuoteRow> {
      const secret = randomBytes(32).toString("hex");
      const hash = sha(secret);
      node.secrets.set(hash, secret);
      const now = clock.seconds();
      const quote: QuoteRow = {
        id: `q_${hash.slice(0, 8)}`, hash, sats: 8262, stroops: "40400000", feeStroops: "400000", usdPerBtc: "48411.20",
        expiresAt: now + 60, acceptSeconds: 120, refundSeconds: 172_800, contract: TOKEN, provider: US, token: TOKEN,
        memo: "Two flat whites", silent: false, invoice: `invoice:${hash}`, node: BILL.node, msat: "8262000", invoiceExpiresAt: now + HOUR,
        createdAt: now, ...change,
      };
      await store.addQuote(quote);
      return quote;
    },
  };
}
export type World = Awaited<ReturnType<typeof makeWorld>>;

/** Wraps the outside world so that the program "dies" at one exact call and never hears back. */
export function dieAt(parts: EngineParts, at: number, moment: "before" | "after") {
  let count = 0;
  let dead = false;
  let die: () => void = () => undefined;
  const died = new Promise<void>((done) => (die = done));
  const silence = new Promise<never>(() => undefined);
  const wrap = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(from, name) {
        const value: unknown = Reflect.get(from, name, from);
        if (typeof value !== "function") return value;
        return (...args: unknown[]): unknown => {
          if (dead) return silence;
          const mine = ++count === at;
          const stop = (): Promise<never> => {
            dead = true;
            die();
            return silence;
          };
          if (mine && moment === "before") return stop();
          const answer = (value as (...a: unknown[]) => Promise<unknown>).apply(from, args);
          return answer.then((v) => (dead ? silence : mine ? stop() : v));
        };
      },
    });
  return {
    parts: { ...parts, store: wrap(parts.store), ledger: wrap(parts.ledger), node: wrap(parts.node) },
    died,
    calls: (): number => count,
  };
}
