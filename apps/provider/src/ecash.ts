// A purse of ecash from a Cashu mint: coins that the mint has signed without seeing them. The mint pays Lightning
// invoices for them, so whoever holds a few of these coins can pay a shop without running a Lightning node.
//
// The mint keeps the bitcoin, so a purse should never hold more than its owner can lose.
//
// Why no coin gets lost: every request that makes the mint sign something writes down first what we asked for. If the
// answer never arrives, the mint can be asked again (NUT-09) for exactly those signatures. The mint may also be slow and
// sign only later, so what it does not know yet is kept and asked for again.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Database } from "./store.ts";

const Point = secp256k1.Point;
type P = InstanceType<typeof Point>;
const ORDER = Point.Fn.ORDER;

const Keysets = z.object({ keysets: z.array(z.object({ id: z.string(), unit: z.string(), active: z.boolean(), input_fee_ppk: z.number().int().nonnegative().optional() })) });
const Keys = z.object({ keysets: z.array(z.object({ id: z.string(), keys: z.record(z.string(), z.string()) })) });
const Signature = z.object({ amount: z.number().int().positive(), id: z.string(), C_: z.string() });
type Signature = z.infer<typeof Signature>;
const Signatures = z.object({ signatures: z.array(Signature) });
const Restored = z.object({ outputs: z.array(z.object({ B_: z.string() })), signatures: z.array(Signature) });
const States = z.object({ states: z.array(z.object({ state: z.string() })) });
const Bill = z.object({ quote: z.string(), request: z.string() });
const BillState = z.object({ state: z.enum(["UNPAID", "PENDING", "PAID", "ISSUED"]) });
const Order = z.object({ quote: z.string(), amount: z.number().int().positive(), fee_reserve: z.number().int().nonnegative() });
const Melted = z.object({ state: z.string(), payment_preimage: z.string().nullish(), change: z.array(Signature).nullish() });
export type Order = z.infer<typeof Order>;
export type Melted = z.infer<typeof Melted>;

/** One coin of the purse. Only the purse itself looks inside. */
export interface Coin {
  secret: string;
  amount: number;
  id: string;
  C: string;
}
/** Something that we asked the mint to sign. */
interface Blank {
  secret: string;
  r: bigint;
  amount: number;
  id: string;
}
interface Keyset {
  id: string;
  fee: number;
  keys: Record<string, string>;
}

/** Not enough coins for a payment. */
export class PurseEmpty extends Error {}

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

/** A request that the mint has not signed after a week never reached it. */
const FORGET_MS = 7 * 86_400_000;
/** What a request is remembered under, with the moment in which it was made. */
const jobName = (what: string): string => `${what} ${String(Date.now())} ${randomBytes(8).toString("hex")}`;

const scalar = (): bigint => (BigInt(`0x${randomBytes(32).toString("hex")}`) % (ORDER - 1n)) + 1n;
const inputFee = (set: Keyset, coins: number): number => Math.ceil((coins * set.fee) / 1000);
const sum = (coins: { amount: number }[]): number => coins.reduce((total, c) => total + c.amount, 0);
const proof = (c: Coin): object => ({ amount: c.amount, id: c.id, secret: c.secret, C: c.C });
const blinded = (b: Blank): string => hashToCurve(utf8ToBytes(b.secret)).add(Point.BASE.multiply(b.r)).toHex(true);
const output = (b: Blank): { amount: number; id: string; B_: string } => ({ amount: b.amount, id: b.id, B_: blinded(b) });

export class Purse {
  readonly mint: string;
  readonly #db: Database;
  readonly #coins: string;
  readonly #blanks: string;
  /** One change of the coins at a time. */
  #queue: Promise<unknown> = Promise.resolve();

  private constructor(db: Database, mint: string, name: string) {
    this.#db = db;
    this.mint = mint;
    this.#coins = `${name}_coins`;
    this.#blanks = `${name}_blanks`;
  }

  /** `name` starts the names of its tables, so that two purses can share a database. */
  static async open(db: Database, mint: string, name: string): Promise<Purse> {
    await db.run(`CREATE TABLE IF NOT EXISTS ${name}_coins (
      secret TEXT PRIMARY KEY, amount BIGINT NOT NULL, keyset TEXT NOT NULL, c TEXT NOT NULL, sent_for TEXT)`);
    await db.run(`CREATE TABLE IF NOT EXISTS ${name}_blanks (
      secret TEXT PRIMARY KEY, r TEXT NOT NULL, amount BIGINT NOT NULL, keyset TEXT NOT NULL, job TEXT NOT NULL, place INTEGER NOT NULL, sent_for TEXT)`);
    return new Purse(db, mint, name);
  }

  /** Runs jobs that move coins one after the other. */
  alone<T>(job: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(job, job);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  /** What is free to spend, in satoshis. */
  async balance(): Promise<number> {
    const [row] = await this.#db.all(`SELECT COALESCE(SUM(amount), 0) AS total FROM ${this.#coins} WHERE sent_for IS NULL`);
    return Number(row?.total ?? 0);
  }

  /** Everything the coins were set aside for. */
  async tags(): Promise<string[]> {
    const rows = await this.#db.all(`SELECT DISTINCT sent_for FROM ${this.#coins} WHERE sent_for IS NOT NULL`);
    return rows.map((r) => String(r.sent_for));
  }

  /** An invoice of the mint. Whoever pays it fills this purse, once `collect` has turned it into coins. */
  async bill(sats: number): Promise<{ quote: string; invoice: string }> {
    const { quote, request } = await this.#ask(Bill, "/v1/mint/quote/bolt11", { amount: sats, unit: "sat" });
    return { quote, invoice: request };
  }

  async billState(quote: string): Promise<z.infer<typeof BillState>["state"]> {
    return (await this.#ask(BillState, `/v1/mint/quote/bolt11/${quote}`)).state;
  }

  /** Turns a paid bill into coins. */
  async collect(quote: string, sats: number): Promise<void> {
    const set = await this.#keyset();
    const blanks = await this.#prepare(jobName("bill"), set, split(sats), null);
    const { signatures } = await this.#ask(Signatures, "/v1/mint/bolt11", { quote, outputs: blanks.map(output) });
    await this.#sign(set, blanks, signatures);
  }

  /** The mint's price for paying an invoice. */
  price(invoice: string): Promise<Order> {
    return this.#ask(Order, "/v1/melt/quote/bolt11", { request: invoice, unit: "sat" });
  }

  /** Sets coins of exactly the needed amount aside under this tag, and returns them. All others stay free. */
  async setAside(order: Order, tag: string): Promise<Coin[]> {
    const set = await this.#keyset();
    let target = order.amount + order.fee_reserve;
    // The mint charges for each coin, and more to pay can mean more coins.
    for (let i = 0; i < 5; i++) target = order.amount + order.fee_reserve + inputFee(set, split(target).length);
    const have = await this.#read("sent_for IS NULL");
    const rest = sum(have) - inputFee(set, have.length) - target;
    if (rest < 0) throw new PurseEmpty("there are not enough coins in the purse");
    return this.#swap(set, have, split(target), tag, split(rest));
  }

  /**
   * Trades the coins of this tag for new, free ones. After that nobody can spend the old ones any more, so a payment
   * that was sent with them can never happen, however late the mint gets to it.
   *
   * Coins that are spent already are forgotten: perhaps an earlier try of this very trade went through and only its
   * answer got lost. Or the payment has happened, so whoever asks has to look at the payment again afterwards.
   * False means that the mint is still at work with the coins, and nothing was done.
   */
  async takeBack(tag: string): Promise<boolean> {
    const states = await this.#states(await this.#read("sent_for = $1", [tag]));
    if (states.some(([, state]) => state !== "SPENT" && state !== "UNSPENT")) return false;
    await this.#drop(states.filter(([, state]) => state === "SPENT").map(([c]) => c.secret));
    const have = states.filter(([, state]) => state === "UNSPENT").map(([c]) => c);
    if (have.length === 0) return true;
    const set = await this.#keyset();
    const rest = sum(have) - inputFee(set, have.length);
    if (rest <= 0) await this.#drop(have.map((c) => c.secret));
    else await this.#swap(set, have, [], null, split(rest));
    return true;
  }

  /** Coins of a payment that nobody waits for any more: the spent ones are gone, the others become free again. */
  async reclaim(tag: string): Promise<void> {
    if (await this.takeBack(tag)) await this.forget(tag);
  }

  /**
   * Pays an invoice with the coins that `setAside` returned for it. The answer comes when the payment has ended.
   * Exactly those: others with the same tag can turn up from an earlier try, and what is paid too much is lost.
   */
  async melt(order: Order, tag: string, coins: Coin[], timeout: number): Promise<Melted> {
    const set = await this.#keyset();
    // Empty outputs, so that the mint can give back what the network did not cost. It writes the amounts.
    const count = Math.max(1, Math.ceil(Math.log2(order.fee_reserve + 1)));
    const job = `melt ${tag}`;
    const before = await this.#blanksOf(job);
    const blanks = before.length > 0 ? before : await this.#prepare(job, set, Array.from({ length: count }, () => 1), null);
    return this.#ask(Melted, "/v1/melt/bolt11", { quote: order.quote, inputs: coins.map(proof), outputs: blanks.map(output) }, timeout);
  }

  /** What the mint says about a payment, without starting anything. */
  melted(quote: string): Promise<Melted> {
    return this.#ask(Melted, `/v1/melt/quote/bolt11/${quote}`);
  }

  /** The payment is done: its coins are gone, and the change is ours. Returns the change. */
  async settle(tag: string, answer: Melted): Promise<number> {
    const job = `melt ${tag}`;
    let change = sum(answer.change ?? []);
    if (answer.change) await this.#sign(await this.#keyset(), await this.#blanksOf(job), answer.change);
    // Some mints tell about the change only once. Then the signatures themselves are asked for.
    else change = await this.#restore(job);
    await this.reclaim(tag);
    return change;
  }

  /** Forgets the empty outputs of a payment that never happened. */
  async forget(tag: string): Promise<void> {
    await this.#db.run(`DELETE FROM ${this.#blanks} WHERE job = $1`, [`melt ${tag}`]);
  }

  /** Asks the mint for the signatures that never reached us. Safe to repeat, and costs nothing when none are missing. */
  async recover(): Promise<void> {
    const rows = await this.#db.all(`SELECT DISTINCT job FROM ${this.#blanks} WHERE job NOT LIKE 'melt %'`);
    if (rows.length === 0) return;
    for (const { job } of rows) {
      await this.#restore(String(job));
      // Whatever the mint does not know is kept: it may still be at work, for us or for another copy of this program.
      const madeAt = Number(String(job).split(" ")[1]);
      if (Date.now() - madeAt > FORGET_MS) await this.#db.run(`DELETE FROM ${this.#blanks} WHERE job = $1`, [String(job)]);
    }
    await this.weed();
  }

  /** Coins from the signatures that the mint has given for one request. Returns what they are worth. */
  async #restore(job: string): Promise<number> {
    const blanks = await this.#blanksOf(job);
    if (blanks.length === 0) return 0;
    const { outputs, signatures } = await this.#ask(Restored, "/v1/restore", { outputs: blanks.map(output) });
    const known = new Map(outputs.map((o, i) => [o.B_, signatures[i]]));
    const pairs = blanks.map((b) => [b, known.get(blinded(b))] as const).filter((p): p is readonly [Blank, Signature] => p[1] !== undefined);
    if (pairs.length === 0) return 0;
    await this.#sign(await this.#keyset(blanks[0]?.id), pairs.map((p) => p[0]), pairs.map((p) => p[1]));
    return sum(pairs.map((p) => p[1]));
  }

  /** Asks the mint about free coins, and forgets those that were spent. */
  async weed(): Promise<void> {
    const states = await this.#states(await this.#read("sent_for IS NULL"));
    await this.#drop(states.filter(([, state]) => state === "SPENT").map(([c]) => c.secret));
  }

  async #states(coins: Coin[]): Promise<[Coin, string][]> {
    if (coins.length === 0) return [];
    const { states } = await this.#ask(States, "/v1/checkstate", { Ys: coins.map((c) => hashToCurve(utf8ToBytes(c.secret)).toHex(true)) });
    return coins.map((c, i) => [c, states[i]?.state ?? "UNKNOWN"]);
  }

  /** Gives old coins to the mint and gets new ones: some for the tag, which are returned, and the others free. */
  async #swap(set: Keyset, old: Coin[], tagged: number[], tag: string | null, free: number[]): Promise<Coin[]> {
    const job = jobName("swap");
    const blanks = [...(await this.#prepare(job, set, tagged, tag)), ...(await this.#prepare(job, set, free, null))];
    const inputs = old.map(proof);
    let signatures: Signature[];
    try {
      ({ signatures } = await this.#ask(Signatures, "/v1/swap", { inputs, outputs: blanks.map(output) }));
    } catch (e) {
      // Perhaps the mint did it and only the answer got lost, or one of the coins was spent without our knowing. If it has
      // not done it yet, the next `recover` finds it.
      await this.recover().catch(() => undefined);
      throw e;
    }
    const coins = await this.#sign(set, blanks, signatures);
    await this.#drop(old.map((c) => c.secret));
    return coins.slice(0, tagged.length);
  }

  async #prepare(job: string, set: Keyset, amounts: number[], tag: string | null): Promise<Blank[]> {
    const blanks = amounts.map((amount) => ({ secret: randomBytes(32).toString("hex"), r: scalar(), amount, id: set.id }));
    for (const [place, b] of blanks.entries()) {
      const sql = `INSERT INTO ${this.#blanks} (secret, r, amount, keyset, job, place, sent_for) VALUES ($1, $2, $3, $4, $5, $6, $7)`;
      await this.#db.run(sql, [b.secret, b.r.toString(16), b.amount, b.id, job, place, tag]);
    }
    return blanks;
  }

  /** In the order in which the mint saw them, because it signs by place. */
  async #blanksOf(job: string): Promise<Blank[]> {
    const rows = await this.#db.all(`SELECT secret, r, amount, keyset FROM ${this.#blanks} WHERE job = $1 ORDER BY place`, [job]);
    return rows.map((r) => ({ secret: String(r.secret), r: BigInt(`0x${String(r.r)}`), amount: Number(r.amount), id: String(r.keyset) }));
  }

  /** Turns the mint's signatures into coins, and then forgets everything that was asked for with them. */
  async #sign(set: Keyset, asked: Blank[], signatures: Signature[]): Promise<Coin[]> {
    const coins: Coin[] = [];
    for (const [i, s] of signatures.entries()) {
      const key = set.keys[String(s.amount)];
      const blank = asked[i];
      if (key === undefined || !blank) throw new Error("the mint signed something that we did not ask for");
      const C = Point.fromHex(s.C_).subtract(Point.fromHex(key).multiply(blank.r)).toHex(true);
      await this.#db.run(
        `INSERT INTO ${this.#coins} (secret, amount, keyset, c, sent_for)
         SELECT CAST($1 AS TEXT), CAST($2 AS BIGINT), CAST($3 AS TEXT), CAST($4 AS TEXT), sent_for FROM ${this.#blanks} WHERE secret = $1
         ON CONFLICT DO NOTHING`,
        [blank.secret, s.amount, s.id, C],
      );
      coins.push({ secret: blank.secret, amount: s.amount, id: s.id, C });
    }
    for (const b of asked) await this.#db.run(`DELETE FROM ${this.#blanks} WHERE secret = $1`, [b.secret]);
    return coins;
  }

  async #read(where: string, values: string[] = []): Promise<Coin[]> {
    const rows = await this.#db.all(`SELECT secret, amount, keyset, c FROM ${this.#coins} WHERE ${where} ORDER BY amount`, values);
    return rows.map((r) => ({ secret: String(r.secret), amount: Number(r.amount), id: String(r.keyset), C: String(r.c) }));
  }

  async #drop(secrets: string[]): Promise<void> {
    for (const s of secrets) await this.#db.run(`DELETE FROM ${this.#coins} WHERE secret = $1`, [s]);
  }

  async #keyset(id?: string): Promise<Keyset> {
    const { keysets } = await this.#ask(Keysets, "/v1/keysets");
    const wanted = keysets.find((k) => (id === undefined ? k.active && k.unit === "sat" : k.id === id));
    if (!wanted) throw new Error("the mint has no active keys");
    const full = (await this.#ask(Keys, `/v1/keys/${wanted.id}`)).keysets[0];
    if (!full) throw new Error("the mint shows no keys");
    return { id: wanted.id, fee: wanted.input_fee_ppk ?? 0, keys: full.keys };
  }

  async #ask<T>(schema: z.ZodType<T>, path: string, body?: object, timeout = 15_000): Promise<T> {
    const r = await fetch(this.mint + path, {
      signal: AbortSignal.timeout(timeout),
      ...(body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!r.ok) throw new Error(`the mint answered ${r.status} to ${path.split("/").slice(0, 3).join("/")}`);
    return schema.parse(await r.json());
  }
}
