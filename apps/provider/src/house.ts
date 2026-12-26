// Payments on the house: a visitor brings a Lightning invoice, and an account of ours puts the dollars into the jar for
// it. From there everything is the usual payment: the same contract, the same promise, the same secret. So somebody
// without any Stellar account can see real bitcoin arrive in a wallet of their own.
//
// What it can lose is small and known: `maxSats` for one invoice, `perDay` invoices a day, and what is in the account.
// Only payments that arrive count against `perDay`. Tries have a limit of their own, so that nobody can close the house for
// everybody else with invoices that cannot be paid.
import { decodeInvoice, InvoiceError, LedgerError } from "@leyden/pay";
import type { Jar, Unsigned } from "@leyden/pay";
import type { Keypair } from "@stellar/stellar-sdk";
import type { Engine } from "./engine.ts";
import type { Database, PaymentRow, QuoteRow, Store } from "./store.ts";
import { reasonOf, Refusal, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

const TABLE = `CREATE TABLE IF NOT EXISTS house_payments (
  hash TEXT PRIMARY KEY, day BIGINT NOT NULL, created_at BIGINT NOT NULL, open BIGINT NOT NULL, gave BIGINT NOT NULL, looked_at BIGINT NOT NULL)`;
const DAY = 86_400;
/** For every payment of a day this many may be tried. A failed one costs only network fees. */
const TRIES = 10;
/** More than this at the same time, and the next visitor waits for a moment. */
const AT_ONCE = 5;
/** The ledger's clock moves in steps, and its servers may be a little behind. */
const LAG_SECONDS = 30;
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

  /** How many more payments there are today. Those on their way count, until it is known that they did not arrive. */
  async left(): Promise<number> {
    const { gave, tries } = await this.#counts();
    return tries >= this.#p.config.perDay * TRIES ? 0 : Math.max(0, this.#p.config.perDay - gave);
  }

  async #counts(): Promise<{ gave: number; tries: number; open: number }> {
    const [row] = await this.#p.db.all("SELECT COUNT(*) AS tries, COALESCE(SUM(gave), 0) AS gave, COALESCE(SUM(open), 0) AS open FROM house_payments WHERE day = $1", [this.#today()]);
    return { tries: Number(row?.tries ?? 0), gave: Number(row?.gave ?? 0), open: Number(row?.open ?? 0) };
  }

  async pay(text: string): Promise<PaymentRow> {
    const { db, clock, log } = this.#p;
    const { hash, invoice } = this.#read(text);
    const quote = await this.#p.quote(invoice);
    const row = await this.#p.store.quote(quote.id);
    if (!row) throw new Refusal("unknown_quote", "The price ran out. Please try again.");
    if ((await this.#counts()).open >= AT_ONCE) await this.sweep();
    // One after the other, so that two visitors can never both get the last place.
    const place = await this.#alone(async () => {
      const [known] = await db.all("SELECT hash FROM house_payments WHERE hash = $1", [hash]);
      if (known) return "known";
      if ((await this.left()) === 0) return "none";
      if ((await this.#counts()).open >= AT_ONCE) return "busy";
      const now = seconds(clock.now());
      const sql = "INSERT INTO house_payments (hash, day, created_at, open, gave, looked_at) VALUES ($1, $2, $3, 1, 1, $3) ON CONFLICT DO NOTHING";
      return (await db.run(sql, [hash, this.#today(), now])) === 1 ? "mine" : "known";
    });
    if (place === "none") throw allGone();
    if (place === "busy") throw new Refusal("not_ready", "We are paying for a few others right now. Try again in a minute.");
    if (place === "known") throw new Refusal("already_used", "This invoice is on its way already.");
    try {
      await this.#alone(() => this.#lock(row));
    } catch (e) {
      log("a payment on the house could not start", { hash, reason: reasonOf(e) });
      // A lost answer does not mean lost dollars. Only when the ledger has nothing may the visitor try another invoice.
      const lock = await this.#p.jar.readLock(hash, this.payer).catch(() => undefined);
      if (lock === undefined || (e instanceof LedgerError && e.code === "unknown" && lock === null)) {
        throw new Refusal("not_ready", "The network does not say whether our dollars are in the jar. Look at your wallet in a few minutes before you try again.");
      }
      if (lock === null) {
        await this.#close(hash, false);
        throw new Refusal("not_ready", "Our account could not put the dollars into the jar just now. Please try again with a new invoice.");
      }
    }
    for (let look = 1; look <= LOOKS; look++) {
      const begun = await this.#p.engine.begin(row, this.payer);
      if (begun) return begun;
      await clock.sleep(LOOK_MS);
    }
    // The dollars are in the jar, and the search for new locks finds them without this answer.
    throw new Refusal("not_ready", "The dollars are in the jar, but the ledger is slow to show them. Look again in a minute.");
  }

  /**
   * Looks how our payments have ended. Dollars that nobody promised for come back, and so do those of a broken promise,
   * with what the provider has lost on top. The ones that nobody has looked at for the longest time come first.
   */
  async sweep(): Promise<void> {
    const { db, jar, clock, config, log } = this.#p;
    const now = seconds(clock.now());
    const rows = await db.all("SELECT hash, created_at FROM house_payments WHERE open = 1 ORDER BY looked_at LIMIT 20");
    for (const [name, madeAt] of rows.map((r) => [String(r.hash), Number(r.created_at)] as const)) {
      await db.run("UPDATE house_payments SET looked_at = $2 WHERE hash = $1", [name, now]);
      try {
        const lock = await jar.readLock(name, this.payer);
        // Still on its way, or not on the ledger yet.
        if (lock ? (lock.state === "accepted" && now < lock.refundAt) || (lock.state === "waiting" && now < lock.acceptBy + LAG_SECONDS) : now < madeAt + config.acceptSeconds + LAG_SECONDS) continue;
        if (lock?.state === "waiting" || lock?.state === "owed" || lock?.state === "accepted") {
          await this.#alone(async () => jar.sendRefund(this.#sign(await jar.refund(name, this.payer, this.payer))));
          log("dollars of the house came back", { hash: name });
        }
        await this.#close(name, lock?.state === "paid");
      } catch (e) {
        log("a payment of the house has to wait", { hash: name, reason: reasonOf(e) });
      }
    }
  }

  /** What did not arrive is free for the next visitor. */
  async #close(hash: string, arrived: boolean): Promise<void> {
    await this.#p.db.run("UPDATE house_payments SET open = 0, gave = $2 WHERE hash = $1", [hash, arrived ? 1 : 0]);
  }

  #read(text: string): { hash: string; invoice: string } {
    try {
      const invoice = decodeInvoice(text);
      if (invoice.msat === null) throw new Refusal("no_amount", `The invoice has no amount. Ask your wallet for one over ${String(this.maxSats)} sats or less.`);
      if (invoice.msat > BigInt(this.maxSats) * 1000n) throw new Refusal("too_large", `We pay up to ${String(this.maxSats)} sats. Ask your wallet for a smaller invoice.`);
      return { hash: invoice.hash, invoice: invoice.text };
    } catch (e) {
      if (e instanceof InvoiceError) throw new Refusal("bad_invoice", e.message);
      throw e;
    }
  }

  async #lock(row: QuoteRow): Promise<void> {
    const { jar } = this.#p;
    await jar.sendLock(this.#sign(await jar.buildLock(this.payer, { ...row, silent: false }, row.invoice)));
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
