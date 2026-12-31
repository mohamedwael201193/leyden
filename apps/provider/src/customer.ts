// The demo customer. It pays a visitor's receive code from ecash that the demo shop earned: whenever somebody
// buys a coffee, the shop's wallet service (a public Cashu mint on the test network, which we do not run) owes
// the shop that amount, and this file collects it. So one visitor's coffee pays the next visitor's code.
//
// Only for test money.
import { Purse, PurseEmpty } from "./ecash.ts";
import type { Coin, Order } from "./ecash.ts";
import type { Database } from "./store.ts";
import { reasonOf, Refusal, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

const TABLE = `CREATE TABLE IF NOT EXISTS provider_bills (quote TEXT PRIMARY KEY, sats BIGINT NOT NULL, created_at BIGINT NOT NULL)`;

export interface CustomerConfig {
  mintUrl: string;
  /** The largest code the demo customer pays. */
  maxStroops: number;
  maxPerHour: number;
}

export class Customer {
  readonly maxStroops: number;
  readonly #db: Database;
  readonly #purse: Purse;
  readonly #config: CustomerConfig;
  readonly #clock: Clock;
  readonly #log: Log;
  readonly #paying = new Set<string>();
  readonly #recent: number[] = [];
  #collectedAt = 0;

  private constructor(db: Database, purse: Purse, config: CustomerConfig, clock: Clock, log: Log) {
    this.#db = db;
    this.#purse = purse;
    this.#config = config;
    this.#clock = clock;
    this.#log = log;
    this.maxStroops = config.maxStroops;
  }

  static async open(db: Database, config: CustomerConfig, clock: Clock, log: Log): Promise<Customer> {
    await db.run(TABLE);
    const purse = await Purse.open(db, config.mintUrl, "provider");
    // Coins whose signatures never reached us are fetched before anything else moves. Nobody has to wait for that.
    purse.alone(() => purse.recover()).catch((e: unknown) => {
      log("the demo customer's coins could not be checked", { reason: reasonOf(e) });
    });
    return new Customer(db, purse, config, clock, log);
  }

  /** The shop made a bill at its wallet service. Once a visitor pays it, its sats are ours to collect. */
  async addBill(quote: string, sats: number): Promise<void> {
    await this.#db.run("INSERT INTO provider_bills (quote, sats, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [quote, sats, this.#now()]);
  }

  async sats(): Promise<number> {
    // Looking at the balance is also the moment to collect, at most once a minute and without making anyone wait.
    if (this.#now() - this.#collectedAt >= 60) {
      this.#collectedAt = this.#now();
      this.#purse.alone(() => this.#collect()).catch((e: unknown) => {
        this.#log("the demo customer could not collect", { reason: reasonOf(e) });
      });
    }
    return this.#purse.balance();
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
    return this.give(invoice, hash);
  }

  /** The same without the hourly limit, which is there for visitors. */
  async give(invoice: string, hash: string): Promise<string> {
    if (this.#paying.has(hash)) throw new Refusal("already_used", "The demo customer is already paying this code.");
    this.#paying.add(hash);
    let order: Order;
    let coins: Coin[];
    try {
      [order, coins] = await this.#purse.alone(() => this.#prepare(invoice, hash));
    } catch (e) {
      this.#paying.delete(hash);
      if (e instanceof PurseEmpty) throw new Refusal("not_ready", "The demo customer has no test coins left. Buy a coffee on the Pay page and it earns some.");
      this.#log("the demo customer cannot pay", { hash, reason: reasonOf(e) });
      throw new Refusal("not_ready", "The demo customer's wallet does not answer right now.");
    }
    // The answer comes only when the payment is finished, and it waits for the receiver on purpose.
    void this.#send(hash, order, coins).finally(() => this.#paying.delete(hash));
    return `${this.#config.mintUrl}/v1/melt/quote/bolt11/${order.quote}`;
  }

  /** Asks the mint for its price and sets aside coins of exactly that amount. */
  async #prepare(invoice: string, hash: string): Promise<[Order, Coin[]]> {
    for (const tag of await this.#purse.tags()) {
      if (!this.#paying.has(tag)) await this.#purse.reclaim(tag);
    }
    await this.#collect();
    const order = await this.#purse.price(invoice);
    return [order, await this.#purse.setAside(order, hash)];
  }

  async #send(hash: string, order: Order, coins: Coin[]): Promise<void> {
    try {
      const answer = await this.#purse.melt(order, hash, coins, 400_000);
      if (answer.state !== "PAID") return;
      await this.#purse.alone(() => this.#purse.settle(hash, answer));
      this.#log("the demo customer paid a code", { hash });
    } catch (e) {
      // The coins stay set aside. The next payment asks the mint whether they were spent.
      this.#log("the demo customer's payment has no answer yet", { hash, reason: reasonOf(e) });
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
    const state = await this.#purse.billState(quote);
    if (state === "PAID") await this.#purse.collect(quote, Number(b.sats));
    if (state === "PAID" || state === "ISSUED" || (state === "UNPAID" && this.#now() - Number(b.created_at) > 7200)) {
      await this.#db.run("DELETE FROM provider_bills WHERE quote = $1", [quote]);
    }
  }

  #now(): number {
    return seconds(this.#clock.now());
  }
}
