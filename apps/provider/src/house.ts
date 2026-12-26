// Payments on the house: a visitor brings a Lightning invoice, and an account of ours puts the dollars into the jar for
// it. From there everything is the usual payment: the same contract, the same promise, the same secret. So somebody
// without any Stellar account can see real bitcoin arrive in a wallet of their own.
//
// What it can lose is small and known: `maxSats` for one invoice, `perDay` invoices a day, and what is in the account.
import { decodeInvoice, InvoiceError } from "@leyden/pay";
import type { Jar, Unsigned } from "@leyden/pay";
import type { Keypair } from "@stellar/stellar-sdk";
import type { Engine } from "./engine.ts";
import type { Database, PaymentRow, QuoteRow, Store } from "./store.ts";
import { reasonOf, Refusal, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

const TABLE = `CREATE TABLE IF NOT EXISTS house_payments (
  hash TEXT PRIMARY KEY, day BIGINT NOT NULL, created_at BIGINT NOT NULL, open BIGINT NOT NULL)`;
const DAY = 86_400;
/** The ledger may need a moment to show the lock that we just sent. */
const LOOKS = 8;
const LOOK_MS = 700;

export interface HouseConfig {
  key: Keypair;
  maxSats: number;
  perDay: number;
  /** After this long without a promise the dollars can come back. */
  acceptSeconds: number;
}

export interface HouseParts {
  config: HouseConfig;
  db: Database;
  store: Pick<Store, "quote">;
  engine: Pick<Engine, "begin">;
  jar: Pick<Jar, "buildLock" | "sendLock" | "readLock" | "refund" | "sendRefund">;
  /** The provider's own price for an invoice, with all of its checks. */
  quote: (invoice: string) => Promise<{ id: string }>;
  clock: Clock;
  log: Log;
}

export class House {
  readonly payer: string;
  readonly maxSats: number;
  readonly #p: HouseParts;
  /** One account sends one transaction at a time, or two of them would carry the same number. */
  #line: Promise<unknown> = Promise.resolve();

  private constructor(parts: HouseParts) {
    this.#p = parts;
    this.payer = parts.config.key.publicKey();
    this.maxSats = parts.config.maxSats;
  }

  static async open(parts: HouseParts): Promise<House> {
    await parts.db.run(TABLE);
    return new House(parts);
  }

  /** How many more payments there are today. */
  async left(): Promise<number> {
    const [row] = await this.#p.db.all("SELECT COUNT(*) AS n FROM house_payments WHERE day = $1", [this.#today()]);
    return Math.max(0, this.#p.config.perDay - Number(row?.n ?? 0));
  }

  async pay(text: string): Promise<PaymentRow> {
    const { config, db, clock, log } = this.#p;
    const hash = this.#read(text);
    const quote = await this.#p.quote(text);
    const now = seconds(clock.now());
    const taken = await db.run(
      `INSERT INTO house_payments (hash, day, created_at, open)
       SELECT $1, CAST($2 AS BIGINT), CAST($3 AS BIGINT), 1
       WHERE (SELECT COUNT(*) FROM house_payments WHERE day = CAST($2 AS BIGINT)) < CAST($4 AS BIGINT) ON CONFLICT DO NOTHING`,
      [hash, this.#today(), now, config.perDay],
    );
    if (taken === 0) throw (await this.left()) === 0 ? allGone() : new Refusal("already_used", "This invoice is on its way already.");
    const row = await this.#p.store.quote(quote.id);
    if (!row) throw new Refusal("unknown_quote", "The price ran out. Please try again.");
    try {
      await this.#alone(() => this.#lock(row, text));
    } catch (e) {
      // The place stays taken: a transaction without an answer may still arrive, and then its dollars are ours to fetch.
      log("a payment on the house could not start", { hash, reason: reasonOf(e) });
      throw new Refusal("not_ready", "Our account could not put the dollars into the jar just now. Please try again with a new invoice.");
    }
    for (let look = 1; look <= LOOKS; look++) {
      const begun = await this.#p.engine.begin(row, this.payer);
      if (begun) return begun;
      await clock.sleep(LOOK_MS);
    }
    // The dollars are in the jar, and the search for new locks finds them without this answer.
    throw new Refusal("not_ready", "The dollars are in the jar, but the ledger is slow to show them. Look again in a minute.");
  }

  /** Dollars that nobody promised for come back by themselves, so a bad moment costs us nothing. */
  async sweep(): Promise<void> {
    const { db, jar, clock, config, log } = this.#p;
    const before = seconds(clock.now()) - config.acceptSeconds - 30;
    for (const { hash } of await db.all("SELECT hash FROM house_payments WHERE open = 1 AND created_at < $1 LIMIT 20", [before])) {
      const name = String(hash);
      try {
        const lock = await jar.readLock(name, this.payer);
        if (lock?.state === "accepted") continue;
        if (lock?.state === "waiting" || lock?.state === "owed") {
          await this.#alone(async () => jar.sendRefund(this.#sign(await jar.refund(name, this.payer, this.payer))));
          log("dollars of the house came back", { hash: name });
        }
        await db.run("UPDATE house_payments SET open = 0 WHERE hash = $1", [name]);
      } catch (e) {
        log("a payment of the house has to wait", { hash: name, reason: reasonOf(e) });
      }
    }
  }

  #read(text: string): string {
    try {
      const invoice = decodeInvoice(text);
      if (invoice.msat === null) throw new Refusal("no_amount", `The invoice has no amount. Ask your wallet for one over ${String(this.maxSats)} sats or less.`);
      if (invoice.msat > BigInt(this.maxSats) * 1000n) throw new Refusal("too_large", `We pay up to ${String(this.maxSats)} sats. Ask your wallet for a smaller invoice.`);
      return invoice.hash;
    } catch (e) {
      if (e instanceof InvoiceError) throw new Refusal("bad_invoice", e.message);
      throw e;
    }
  }

  async #lock(row: QuoteRow, text: string): Promise<void> {
    const { jar } = this.#p;
    await jar.sendLock(this.#sign(await jar.buildLock(this.payer, { ...row, silent: false }, text)));
  }

  #sign(made: Unsigned): string {
    made.transaction.sign(this.#p.config.key);
    return made.transaction.toXdr();
  }

  #alone<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.#line.then(work);
    this.#line = mine.catch(() => undefined);
    return mine;
  }

  #today(): number {
    return Math.floor(seconds(this.#p.clock.now()) / DAY);
  }
}

const allGone = (): Refusal =>
  new Refusal("too_many_requests", "We have paid for everybody we can today. It starts again at midnight UTC, and the test network is open all day.");
