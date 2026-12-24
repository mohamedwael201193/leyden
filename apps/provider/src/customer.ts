// The demo customer. It pays a visitor's receive code from ecash that the demo shop earned: whenever somebody
// buys a coffee, the shop's wallet service (a public Cashu mint on the test network, which we do not run) owes
// the shop that amount, and this file collects it. So one visitor's coffee pays the next visitor's code.
//
// Only for test money. Coins are random and not backed up: a crash at the wrong moment can lose a few of them.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Database } from "./store.ts";
import { reasonOf, Refusal, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

const TABLES = [
  `CREATE TABLE IF NOT EXISTS provider_coins (
    secret TEXT PRIMARY KEY, amount BIGINT NOT NULL, keyset TEXT NOT NULL, c TEXT NOT NULL, sent_for TEXT)`,
  `CREATE TABLE IF NOT EXISTS provider_bills (quote TEXT PRIMARY KEY, sats BIGINT NOT NULL, created_at BIGINT NOT NULL)`,
];
const Point = secp256k1.Point;
type P = InstanceType<typeof Point>;
const ORDER = Point.Fn.ORDER;

const Keysets = z.object({ keysets: z.array(z.object({ id: z.string(), unit: z.string(), active: z.boolean(), input_fee_ppk: z.number().int().nonnegative().optional() })) });
const Keys = z.object({ keysets: z.array(z.object({ id: z.string(), keys: z.record(z.string(), z.string()) })) });
const Signature = z.object({ amount: z.number().int().positive(), id: z.string(), C_: z.string() });
const Signatures = z.object({ signatures: z.array(Signature) });
const Bill = z.object({ state: z.enum(["UNPAID", "PENDING", "PAID", "ISSUED"]) });
const Order = z.object({ quote: z.string(), amount: z.number().int().positive(), fee_reserve: z.number().int().nonnegative() });
const Paid = z.object({ state: z.string(), change: z.array(Signature).nullish() });
const States = z.object({ states: z.array(z.object({ state: z.string() })) });

interface Coin {
  secret: string;
  amount: number;
  id: string;
  C: string;
}
interface Blank {
  out: { amount: number; id: string; B_: string };
  secret: string;
  r: bigint;
}
interface Keyset {
  id: string;
  fee: number;
  keys: Record<string, string>;
}

/** A payment with its coins set aside, ready to go to the mint. */
interface Ready {
  set: Keyset;
  quote: string;
  reserve: number;
  coins: Coin[];
}

/** Powers of two that add up to n, as the mint signs only those. */
export const split = (n: number): number[] => Array.from({ length: 40 }, (_, i) => 2 ** i).filter((a) => Math.floor(n / a) % 2 === 1);

/** NUT-00: a point nobody knows the logarithm of. */
export function hashToCurve(secret: Uint8Array): P {
  const seed = sha256(concatBytes(utf8ToBytes("Secp256k1_HashToCurve_Cashu_"), secret));
  for (let i = 0; i < 65_536; i++) {
    const count = new Uint8Array(4);
    new DataView(count.buffer).setUint32(0, i, true);
    try {
      return Point.fromBytes(concatBytes(new Uint8Array([2]), sha256(concatBytes(seed, count))));
    } catch {
      // Not on the curve. Half of all tries are not.
    }
  }
  throw new Error("no point found");
}

const scalar = (): bigint => (BigInt(`0x${randomBytes(32).toString("hex")}`) % (ORDER - 1n)) + 1n;
const inputFee = (set: Keyset, coins: number): number => Math.ceil((coins * set.fee) / 1000);
const sum = (coins: { amount: number }[]): number => coins.reduce((total, c) => total + c.amount, 0);

function blind(set: Keyset, amounts: number[]): Blank[] {
  return amounts.map((amount) => {
    const secret = randomBytes(32).toString("hex");
    const r = scalar();
    const B_ = hashToCurve(utf8ToBytes(secret)).add(Point.BASE.multiply(r));
    return { out: { amount, id: set.id, B_: B_.toHex(true) }, secret, r };
  });
}

function unblind(set: Keyset, made: Blank[], signed: z.infer<typeof Signature>[]): Coin[] {
  return signed.map((s, i) => {
    const key = set.keys[String(s.amount)];
    const blank = made[i];
    if (key === undefined || !blank) throw new Error("the mint signed something we did not ask for");
    const C = Point.fromHex(s.C_).subtract(Point.fromHex(key).multiply(blank.r));
    return { amount: s.amount, id: s.id, secret: blank.secret, C: C.toHex(true) };
  });
}

export interface CustomerConfig {
  mintUrl: string;
  /** The largest code the demo customer pays. */
  maxStroops: number;
  maxPerHour: number;
}

export class Customer {
  readonly maxStroops: number;
  readonly #db: Database;
  readonly #config: CustomerConfig;
  readonly #clock: Clock;
  readonly #log: Log;
  /** One change of the coins at a time. */
  #queue: Promise<unknown> = Promise.resolve();
  readonly #paying = new Set<string>();
  readonly #recent: number[] = [];
  #collectedAt = 0;

  private constructor(db: Database, config: CustomerConfig, clock: Clock, log: Log) {
    this.#db = db;
    this.#config = config;
    this.#clock = clock;
    this.#log = log;
    this.maxStroops = config.maxStroops;
  }

  static async open(db: Database, config: CustomerConfig, clock: Clock, log: Log): Promise<Customer> {
    for (const sql of TABLES) await db.run(sql);
    return new Customer(db, config, clock, log);
  }

  /** The shop made a bill at its wallet service. Once a visitor pays it, its sats are ours to collect. */
  async addBill(quote: string, sats: number): Promise<void> {
    await this.#db.run("INSERT INTO provider_bills (quote, sats, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [quote, sats, this.#now()]);
  }

  async sats(): Promise<number> {
    // Looking at the balance is also the moment to collect, at most once a minute and without making anyone wait.
    if (this.#now() - this.#collectedAt >= 60) {
      this.#collectedAt = this.#now();
      this.#alone(() => this.#collect()).catch((e: unknown) => {
        this.#log("the demo customer could not collect", { reason: reasonOf(e) });
      });
    }
    const [row] = await this.#db.all("SELECT COALESCE(SUM(amount), 0) AS total FROM provider_coins WHERE sent_for IS NULL");
    return Number(row?.total ?? 0);
  }

  /** Sends the payment on its way. Returns where the mint itself says what became of it. */
  async pay(invoice: string, hash: string): Promise<string> {
    if (this.#paying.has(hash)) throw new Refusal("already_used", "The demo customer is already paying this code.");
    const hourAgo = this.#now() - 3600;
    while ((this.#recent[0] ?? Infinity) <= hourAgo) this.#recent.shift();
    if (this.#recent.length >= this.#config.maxPerHour) {
      throw new Refusal("too_many_requests", "The demo customer paid many codes in the last hour. Pay this one from another wallet, or come back later.");
    }
    this.#recent.push(this.#now());
    this.#paying.add(hash);
    let ready: Ready;
    try {
      ready = await this.#alone(() => this.#prepare(invoice, hash));
    } catch (e) {
      this.#paying.delete(hash);
      if (e instanceof Refusal) throw e;
      this.#log("the demo customer cannot pay", { hash, reason: reasonOf(e) });
      throw new Refusal("not_ready", "The demo customer's wallet does not answer right now.");
    }
    // The answer comes only when the payment is finished, and it waits for the receiver on purpose.
    void this.#send(hash, ready).finally(() => this.#paying.delete(hash));
    return `${this.#config.mintUrl}/v1/melt/quote/bolt11/${ready.quote}`;
  }

  /** Asks the mint for its price and sets aside coins of exactly that amount. */
  async #prepare(invoice: string, hash: string): Promise<Ready> {
    await this.#comeBack();
    await this.#collect();
    const set = await this.#keyset();
    const order = await this.#ask(Order, "/v1/melt/quote/bolt11", { request: invoice, unit: "sat" });
    let target = order.amount + order.fee_reserve;
    for (let i = 0; i < 5; i++) target = order.amount + order.fee_reserve + inputFee(set, split(target).length);
    const have = await this.#free();
    const rest = sum(have) - inputFee(set, have.length) - target;
    if (rest < 0) throw new Refusal("not_ready", "The demo customer has no test coins left. Buy a coffee on the Pay page and it earns some.");
    const amounts = split(target);
    const made = blind(set, [...amounts, ...split(rest)]);
    const { signatures } = await this.#ask(Signatures, "/v1/swap", { inputs: have.map(proof), outputs: made.map((m) => m.out) }).catch(async (e: unknown) => {
      // A coin that was spent without our knowing would block every later swap.
      await this.#weed(have.map((c) => c.secret));
      throw e;
    });
    const fresh = unblind(set, made, signatures);
    const coins = fresh.slice(0, amounts.length);
    for (const c of coins) await this.#keep(c, hash);
    for (const c of fresh.slice(amounts.length)) await this.#keep(c, null);
    for (const c of have) await this.#drop(c.secret);
    return { set, quote: order.quote, reserve: order.fee_reserve, coins };
  }

  async #send(hash: string, { set, quote, reserve, coins }: Ready): Promise<void> {
    try {
      // Blank outputs, so that the mint can give back what the network did not cost.
      const blanks = blind(set, Array.from({ length: Math.max(1, Math.ceil(Math.log2(reserve + 1))) }, () => 1));
      const answer = await this.#ask(Paid, "/v1/melt/bolt11", { quote, inputs: coins.map(proof), outputs: blanks.map((b) => b.out) }, 400_000);
      if (answer.state !== "PAID") return;
      for (const c of unblind(set, blanks, answer.change ?? [])) await this.#keep(c, null);
      for (const c of coins) await this.#drop(c.secret);
      this.#log("the demo customer paid a code", { hash });
    } catch (e) {
      // The coins stay marked. The next look asks the mint whether they were spent.
      this.#log("the demo customer's payment has no answer yet", { hash, reason: reasonOf(e) });
    }
  }

  /** Coins of a payment that did not go through are ours again. */
  async #comeBack(): Promise<void> {
    const rows = await this.#db.all("SELECT secret, sent_for FROM provider_coins WHERE sent_for IS NOT NULL");
    const open = rows.filter((r) => !this.#paying.has(String(r.sent_for))).map((r) => String(r.secret));
    if (open.length === 0) return;
    await this.#weed(open);
  }

  /** Asks the mint about these coins: spent ones go, unspent ones are free to use. */
  async #weed(secrets: string[]): Promise<void> {
    const { states } = await this.#ask(States, "/v1/checkstate", { Ys: secrets.map((s) => hashToCurve(utf8ToBytes(s)).toHex(true)) });
    for (const [i, secret] of secrets.entries()) {
      const state = states[i]?.state;
      if (state === "SPENT") await this.#drop(secret);
      if (state === "UNSPENT") await this.#db.run("UPDATE provider_coins SET sent_for = NULL WHERE secret = $1", [secret]);
    }
  }

  /** Turns bills that visitors paid into coins, and forgets the ones nobody paid. */
  async #collect(): Promise<void> {
    // The newest and the oldest, so that a pile of unpaid bills can never hide a paid one.
    const [fresh, old] = await Promise.all([
      this.#db.all("SELECT quote, sats, created_at FROM provider_bills ORDER BY created_at DESC LIMIT 20"),
      this.#db.all("SELECT quote, sats, created_at FROM provider_bills ORDER BY created_at LIMIT 20"),
    ]);
    const bills = new Map([...fresh, ...old].map((b) => [String(b.quote), b]));
    for (const [quote, bill] of bills) {
      // One bill the mint cannot answer for must not stop the others.
      await this.#cash(quote, bill).catch((e: unknown) => {
        this.#log("a bill of the demo shop has to wait", { reason: reasonOf(e) });
      });
    }
  }

  async #cash(quote: string, b: Record<string, unknown>): Promise<void> {
      const { state } = await this.#ask(Bill, `/v1/mint/quote/bolt11/${quote}`);
      if (state === "PAID") {
        const set = await this.#keyset();
        const made = blind(set, split(Number(b.sats)));
        const { signatures } = await this.#ask(Signatures, "/v1/mint/bolt11", { quote, outputs: made.map((m) => m.out) });
        for (const c of unblind(set, made, signatures)) await this.#keep(c, null);
      }
      if (state === "PAID" || state === "ISSUED" || (state === "UNPAID" && this.#now() - Number(b.created_at) > 7200)) {
        await this.#db.run("DELETE FROM provider_bills WHERE quote = $1", [quote]);
      }
  }

  async #keyset(): Promise<Keyset> {
    const { keysets } = await this.#ask(Keysets, "/v1/keysets");
    const active = keysets.find((k) => k.active && k.unit === "sat");
    if (!active) throw new Error("the mint has no active keys");
    const full = (await this.#ask(Keys, `/v1/keys/${active.id}`)).keysets[0];
    if (!full) throw new Error("the mint shows no keys");
    return { id: active.id, fee: active.input_fee_ppk ?? 0, keys: full.keys };
  }

  async #free(): Promise<Coin[]> {
    const rows = await this.#db.all("SELECT secret, amount, keyset, c FROM provider_coins WHERE sent_for IS NULL");
    return rows.map((r) => ({ secret: String(r.secret), amount: Number(r.amount), id: String(r.keyset), C: String(r.c) }));
  }
  async #keep(c: Coin, sentFor: string | null): Promise<void> {
    await this.#db.run("INSERT INTO provider_coins (secret, amount, keyset, c, sent_for) VALUES ($1, $2, $3, $4, $5)", [c.secret, c.amount, c.id, c.C, sentFor]);
  }
  async #drop(secret: string): Promise<void> {
    await this.#db.run("DELETE FROM provider_coins WHERE secret = $1", [secret]);
  }

  #alone<T>(job: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(job, job);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #ask<T>(schema: z.ZodType<T>, path: string, body?: object, timeout = 15_000): Promise<T> {
    const r = await fetch(this.#config.mintUrl + path, {
      signal: AbortSignal.timeout(timeout),
      ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!r.ok) throw new Error(`the mint answered ${r.status} to ${path.split("/").slice(0, 3).join("/")}`);
    return schema.parse(await r.json());
  }

  #now(): number {
    return seconds(this.#clock.now());
  }
}

const proof = (c: Coin): object => ({ amount: c.amount, id: c.id, secret: c.secret, C: c.C });
