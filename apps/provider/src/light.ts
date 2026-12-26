// Pays shops from a purse of ecash instead of an own Lightning node. With this anybody can be a provider: no channel, no
// server that has to stay up, only a few coins. It can pay and cannot receive.
//
// The engine asks this door the same questions as a real node, and the same promises have to hold:
//  * Asking twice never pays twice: each hash has one row here and one order at the mint, and the mint pays an order once.
//  * "failed" is final. Before we say it, the coins of that payment are traded for new ones, so that even a request that
//    is still on its way somewhere can no longer pay the shop.
import { checkReceipt, decodeInvoice } from "@leyden/pay";
import { Purse, PurseEmpty } from "./ecash.ts";
import type { Coin } from "./ecash.ts";
import type { HoldNode, Incoming, LightningNode, NodeInfo, Outcome, PayOrder } from "./node.ts";
import type { Database } from "./store.ts";
import { reasonOf, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

const TABLES = [
  `CREATE TABLE IF NOT EXISTS light_payments (
    hash TEXT PRIMARY KEY, quote TEXT NOT NULL, sats BIGINT NOT NULL, reserve BIGINT NOT NULL, state TEXT NOT NULL,
    secret TEXT, fee_sats BIGINT, created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS light_bills (quote TEXT PRIMARY KEY, sats BIGINT NOT NULL, created_at BIGINT NOT NULL)`,
];
/** The mint answers when the payment has ended. After this long we look for ourselves. */
const PATIENCE_MS = 120_000;
/** What a mint may set aside for the way, and what the fee of a provider with a purse has to cover. It gives back the rest. */
export const RESERVE = { sats: 10, percent: 1 };
/** Setting coins aside takes a few seconds. After this long, whoever began has stopped. */
const BEGIN_SECONDS = 90;
/** Bills for filling the purse are watched for a day. */
const BILL_SECONDS = 86_400;

interface Row {
  hash: string;
  quote: string;
  sats: number;
  reserve: number;
  /** "new" until its coins are set aside. Nothing has left before it is "ready". */
  state: "new" | "ready" | "paid" | "failed";
  secret: string | null;
  fee: number | null;
  createdAt: number;
}

export class LightNode implements LightningNode, HoldNode {
  readonly #db: Database;
  readonly #purse: Purse;
  readonly #clock: Clock;
  readonly #log: Log;
  /** Payments that this very process is waiting for. */
  readonly #running = new Map<string, Promise<void>>();
  #id: string | null = null;
  #lookedAt = 0;

  private constructor(db: Database, purse: Purse, clock: Clock, log: Log) {
    this.#db = db;
    this.#purse = purse;
    this.#clock = clock;
    this.#log = log;
  }

  static async open(db: Database, mint: string, clock: Clock, log: Log): Promise<LightNode> {
    for (const sql of TABLES) await db.run(sql);
    const node = new LightNode(db, await Purse.open(db, mint, "light"), clock, log);
    await node.#purse.alone(() => node.#tidy()).catch((e: unknown) => {
      log("the purse could not be checked", { reason: reasonOf(e) });
    });
    return node;
  }

  /** The mint's own Lightning node, learned from one of its invoices. We cannot prove payments that stay inside it. */
  async #mintNode(): Promise<string> {
    this.#id ??= decodeInvoice((await this.#purse.bill(100)).invoice).payee;
    return this.#id;
  }

  async info(): Promise<NodeInfo> {
    const id = await this.#mintNode();
    const now = this.#clock.now();
    if (now - this.#lookedAt > 60_000) {
      this.#lookedAt = now;
      this.#purse.alone(() => this.#fill()).catch((e: unknown) => {
        this.#log("the purse could not be filled", { reason: reasonOf(e) });
      });
    }
    // What the mint may keep for itself is not ours to promise.
    const free = Math.max(0, (await this.#purse.balance()) - RESERVE.sats - 5);
    const sats = Math.floor((free * 100) / (100 + RESERVE.percent));
    return { node_id: id, running: true, height: 0, synced_at: seconds(now), can_send_msat: sats * 1000, channels: [{ usable: true, can_receive_msat: 0 }] };
  }

  async pay(order: PayOrder): Promise<Outcome | "refused"> {
    const invoice = decodeInvoice(order.invoice);
    if (invoice.msat === null || invoice.payee === (await this.#mintNode())) return "refused";
    const { hash, msat } = invoice;
    if (!(await this.#row(hash))) {
      const ready = await this.#purse.alone(async () => {
        // Somebody else asked in the meantime, and the payment is theirs to send.
        if (await this.#row(hash)) return "known";
        const price = await this.#purse.price(order.invoice);
        const sats = Number((msat + 999n) / 1000n);
        // What the way may cost is what the engine allows, or a payer with a node on that way could earn from us.
        if (price.amount !== sats || price.fee_reserve * 1000 > order.max_fee_msat) return "refused";
        // The row comes first. Another copy of this program may be at the same invoice, and only one of them gets it.
        const mine = await this.#db.run(
          "INSERT INTO light_payments (hash, quote, sats, reserve, state, created_at) VALUES ($1, $2, $3, $4, 'new', $5) ON CONFLICT DO NOTHING",
          [hash, price.quote, price.amount, price.fee_reserve, seconds(this.#clock.now())],
        );
        if (mine === 0) return "known";
        let coins: Coin[];
        try {
          coins = await this.#purse.setAside(price, hash);
        } catch (e) {
          await this.#db.run("DELETE FROM light_payments WHERE hash = $1 AND state = 'new'", [hash]);
          if (e instanceof PurseEmpty) return "refused";
          throw e;
        }
        const go = await this.#db.run("UPDATE light_payments SET state = 'ready' WHERE hash = $1 AND state = 'new'", [hash]);
        // It took so long that a look at this payment has given it up. Then it stays given up.
        if (go === 0) {
          await this.#purse.reclaim(hash);
          return "known";
        }
        // Before anybody else gets a turn, or a look at this payment could take its coins back.
        this.#send(hash, coins);
        return "sent";
      });
      if (ready === "refused") return "refused";
    }
    return this.payment(hash);
  }

  async payment(hash: string): Promise<Outcome> {
    const row = await this.#row(hash);
    if (!row) return { status: "none" };
    if (row.state === "paid" || row.state === "failed") return outcome(row);
    if (this.#running.has(hash)) return { status: "pending" };
    return this.#purse.alone(() => this.#look(hash));
  }

  /** Receiving needs a node that can hold a payment until the secret is known. A mint cannot do that. */
  hold(): Promise<string> {
    return Promise.reject(new Error("this provider cannot receive"));
  }
  incoming(): Promise<Incoming> {
    return Promise.resolve({ status: "none" });
  }
  take(): Promise<Incoming> {
    return this.incoming();
  }
  release(): Promise<Incoming> {
    return this.incoming();
  }

  /** Invoice for filling the purse. The coins appear by themselves once somebody has paid it. */
  async bill(sats: number): Promise<string> {
    const { quote, invoice } = await this.#purse.bill(sats);
    await this.#db.run("INSERT INTO light_bills (quote, sats, created_at) VALUES ($1, $2, $3)", [quote, sats, seconds(this.#clock.now())]);
    return invoice;
  }

  /** Looks at once whether a bill was paid, instead of at the next question about the balance. */
  collect(): Promise<void> {
    return this.#purse.alone(() => this.#fill());
  }

  async stop(): Promise<void> {
    await Promise.race([Promise.allSettled(this.#running.values()), this.#clock.sleep(5000)]);
  }

  /** Starts the payment. Its coins are set aside and written down already. */
  #send(hash: string, coins: Coin[]): void {
    const run = async (): Promise<void> => {
      const row = await this.#row(hash);
      if (row?.state !== "ready") return;
      const answer = await this.#purse.melt({ quote: row.quote, amount: row.sats, fee_reserve: row.reserve }, hash, coins, PATIENCE_MS);
      if (answer.state === "PAID") await this.#purse.alone(() => this.#paid(row, answer));
    };
    const running = run()
      .catch((e: unknown) => {
        // The next look asks the mint what became of it.
        this.#log("the mint has not finished a payment yet", { hash, reason: reasonOf(e) });
      })
      .finally(() => this.#running.delete(hash));
    this.#running.set(hash, running);
  }

  /** Nobody waits for this payment any more. The mint knows how it ended. */
  async #look(hash: string): Promise<Outcome> {
    const row = await this.#row(hash);
    if (!row) return { status: "none" };
    if (row.state === "new") {
      if (seconds(this.#clock.now()) - row.createdAt < BEGIN_SECONDS) return { status: "pending" };
      const gone = await this.#db.run("UPDATE light_payments SET state = 'failed' WHERE hash = $1 AND state = 'new'", [hash]);
      return { status: gone === 1 ? "failed" : "pending" };
    }
    if (row.state !== "ready") return outcome(row);
    const answer = await this.#purse.melted(row.quote);
    if (answer.state === "PAID") return outcome(await this.#paid(row, answer));
    if (answer.state !== "UNPAID") return { status: "pending" };
    if (!(await this.#purse.takeBack(hash))) return { status: "pending" };
    // Its coins are gone now, so the mint can never pay it later. What it says from here on is final.
    const last = await this.#purse.melted(row.quote);
    if (last.state === "PAID") return outcome(await this.#paid(row, last));
    if (last.state !== "UNPAID") return { status: "pending" };
    await this.#purse.forget(hash);
    await this.#db.run("UPDATE light_payments SET state = 'failed' WHERE hash = $1 AND state = 'ready'", [hash]);
    return { status: "failed" };
  }

  async #paid(row: Row, answer: { payment_preimage?: string | null | undefined; change?: { amount: number; id: string; C_: string }[] | null | undefined; state: string }): Promise<Row> {
    const before = await this.#row(row.hash);
    if (before?.state === "paid") return before;
    const secret = (answer.payment_preimage ?? "").toLowerCase();
    if (!(await checkReceipt(secret, row.hash))) throw new Error("the mint paid but shows no matching secret");
    // The secret comes first, because it is worth the whole payment. The change is only a few coins.
    await this.#db.run("UPDATE light_payments SET state = 'paid', secret = $2 WHERE hash = $1", [row.hash, secret]);
    const change = await this.#purse.settle(row.hash, answer);
    const fee = Math.max(0, row.reserve - change);
    await this.#db.run("UPDATE light_payments SET fee_sats = $2 WHERE hash = $1", [row.hash, fee]);
    return { ...row, state: "paid", secret, fee };
  }

  /** Fetches coins that never reached us, and frees those that no payment is waiting for any more. */
  async #tidy(): Promise<void> {
    await this.#purse.recover();
    for (const tag of await this.#purse.tags()) {
      const state = (await this.#row(tag))?.state;
      if (state !== "new" && state !== "ready") await this.#purse.reclaim(tag);
    }
  }

  async #fill(): Promise<void> {
    await this.#tidy();
    const now = seconds(this.#clock.now());
    for (const b of await this.#db.all("SELECT quote, sats, created_at FROM light_bills ORDER BY created_at DESC LIMIT 20")) {
      const quote = String(b.quote);
      const state = await this.#purse.billState(quote);
      if (state === "PAID") await this.#purse.collect(quote, Number(b.sats));
      if (state === "PAID" || state === "ISSUED" || now - Number(b.created_at) > BILL_SECONDS) {
        await this.#db.run("DELETE FROM light_bills WHERE quote = $1", [quote]);
      }
    }
  }

  async #row(hash: string): Promise<Row | null> {
    const [r] = await this.#db.all("SELECT * FROM light_payments WHERE hash = $1", [hash]);
    if (!r) return null;
    return {
      hash,
      quote: String(r.quote),
      sats: Number(r.sats),
      reserve: Number(r.reserve),
      state: r.state as Row["state"],
      secret: typeof r.secret === "string" ? r.secret : null,
      fee: r.fee_sats === null ? null : Number(r.fee_sats),
      createdAt: Number(r.created_at),
    };
  }
}

const outcome = (row: Row): Outcome =>
  row.state === "paid"
    ? { status: "succeeded", secret: row.secret, fee_msat: row.fee === null ? null : row.fee * 1000 }
    : { status: row.state === "failed" ? "failed" : "pending" };
