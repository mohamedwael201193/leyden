// Tabs: somebody has put dollars into the tab contract with our name on them, and buys one small thing after the other. We
// pay each invoice and keep the voucher. At the end one transaction settles everything.
//
// Why money cannot get lost, on either side:
//  * A voucher is saved before the invoice is paid, and it counts only with the secret that the payment brings.
//  * One purchase at a time for each tab. The database allows no second one while the first is on its way.
//  * The node pays an invoice once, however often it is asked. An invoice that already has a quote for the jar is refused, and
//    the other way round, so nobody can ever be charged twice for the same one.
//  * We close long before the payer can take everything back. If a payment is still on its way then, the contract keeps its
//    dollars for two more days, and we bring the secret or say that it failed.
import { checkReceipt, checkVoucher, NOTHING, worth } from "@leyden/pay";
import type { Purchase, TabOffer, TabPlace, TabPrice, TabView, Voucher } from "@leyden/pay";
import type { TabLedger } from "./chain.ts";
import type { Config } from "./config.ts";
import { maxFeeMsat } from "./engine.ts";
import type { HealthDesk } from "./health.ts";
import type { LightningNode, Outcome } from "./node.ts";
import { toStroops } from "./price.ts";
import type { PriceDesk } from "./price.ts";
import { alreadyPaid, payable } from "./quotes.ts";
import type { Database, Store } from "./store.ts";
import { reasonOf, Refusal, remember, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

const TABLES = [
  `CREATE TABLE IF NOT EXISTS provider_tabs (
    id TEXT PRIMARY KEY, contract TEXT NOT NULL, state TEXT NOT NULL, looked_at BIGINT NOT NULL, body TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS provider_purchases (
    hash TEXT PRIMARY KEY, tab TEXT NOT NULL, slot TEXT UNIQUE, state TEXT NOT NULL, place BIGINT NOT NULL, stroops BIGINT NOT NULL, body TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS provider_purchases_tab ON provider_purchases (tab, state, place)`,
];

interface TabRow {
  id: string;
  payer: string;
  amount: string;
  until: number;
  /** "held": closed, and the dollars of the last purchase wait in the contract for its secret. */
  state: "open" | "closing" | "held" | "closed";
  /** The payer's last word: nothing more will be bought. */
  goodbye: Voucher | null;
  tx: string | null;
}

interface PurchaseRow extends Purchase {
  tab: string;
  invoice: string;
  msat: string;
  sats: number;
  /** Grows with every purchase of any tab. */
  place: number;
  startedMs: number;
}

/** Nothing new is bought when the tab ends sooner than this, and we close it. After `hurry` there is an hour. */
const LAST_SECONDS = 1800;
/** Closing without waiting for a payment that is still on its way. */
const NOW_SECONDS = 900;
/** The ledger's word on a tab is good for this long. A payer in a hurry leaves us an hour. */
const FRESH_MS = 300_000;
/** A small purchase costs about one sat on its way, and closing costs something too. */
const LEAST_FEE_MSAT = 2000n;
/** The price may move this much between our answer and the voucher, in hundredths of a percent. */
const MOVES = 50n;
const PRICE_SECONDS = 60;
/** How long one answer waits for a payment. Afterwards the payer asks again. */
const ANSWER_MS = 55_000;
const INVOICE_SECONDS = 45;

export interface TabParts {
  config: Pick<Config, "limits" | "lightning" | "stellar"> & { tab: { contract: string; minStroops: number; maxStroops: number } };
  db: Database;
  store: Pick<Store, "quotesFor">;
  ledger: TabLedger;
  node: Pick<LightningNode, "pay" | "payment">;
  health: Pick<HealthDesk, "current">;
  prices: Pick<PriceDesk, "current">;
  clock: Clock;
  log: Log;
}

const view = (p: PurchaseRow | null): Purchase | null =>
  p && { hash: p.hash, state: p.state, voucher: p.voucher, secret: p.secret, error: p.error, routingFeeMsat: p.routingFeeMsat, tookMs: p.tookMs };

export class Tabs {
  readonly offer: TabOffer;
  readonly #p: TabParts;
  readonly #running = new Map<string, Promise<void>>();
  readonly #closing = new Map<string, Promise<void>>();
  readonly #seen = new Map<string, number>();
  readonly #stop = new AbortController();
  #place = 0;

  private constructor(parts: TabParts) {
    this.#p = parts;
    const { tab, limits } = parts.config;
    this.offer = { contract: tab.contract, minStroops: String(tab.minStroops), maxStroops: String(tab.maxStroops), purchaseStroops: String(Math.min(limits.maxStroops, tab.maxStroops)) };
  }

  static async open(parts: TabParts): Promise<Tabs> {
    for (const sql of TABLES) await parts.db.run(sql);
    return new Tabs(parts);
  }

  /** Continues every payment that an earlier run left open. With an age, only those that began so long ago. */
  async resume(olderThanMs = 0): Promise<number> {
    const rows = await this.#p.db.all("SELECT p.body AS body FROM provider_purchases p JOIN provider_tabs t ON t.id = p.tab WHERE p.state = 'pending' AND t.contract = $1", [this.offer.contract]);
    const old = rows.map((r) => JSON.parse(String(r.body)) as PurchaseRow).filter((p) => p.startedMs <= this.#p.clock.now() - olderThanMs);
    for (const p of old) this.#start(p.hash);
    return old.length;
  }

  async stop(limitMs = 10_000): Promise<void> {
    this.#stop.abort();
    await Promise.race([Promise.allSettled([...this.#running.values(), ...this.#closing.values()]), this.#p.clock.sleep(limitMs)]);
  }

  /** What became of this invoice, if somebody buys it from a tab. */
  async stateOf(hash: string): Promise<Purchase["state"] | null> {
    return (await this.#purchase(hash))?.state ?? null;
  }

  /** Counted from paid purchases only. The time is the middle one of the last hundred. */
  readonly totals = remember(5000, { now: () => this.#p.clock.now(), sleep: () => Promise.resolve() }, () => this.#totals());

  async #totals(): Promise<{ purchases: number; stroops: string; open: number; medianMs: number | null }> {
    const last = await this.#p.db.all("SELECT body FROM provider_purchases WHERE state = 'paid' ORDER BY place DESC LIMIT 100");
    const times = last.map((r) => (JSON.parse(String(r.body)) as PurchaseRow).tookMs ?? 0).sort((a, b) => a - b);
    const [bought] = await this.#p.db.all("SELECT COUNT(*) AS n, COALESCE(SUM(stroops), 0) AS total FROM provider_purchases WHERE state = 'paid'");
    const [open] = await this.#p.db.all("SELECT COUNT(*) AS n FROM provider_tabs WHERE state = 'open'");
    return { purchases: Number(bought?.n ?? 0), stroops: String(Number(bought?.total ?? 0)), open: Number(open?.n ?? 0), medianMs: times[Math.floor(times.length / 2)] ?? null };
  }

  async price(id: string, text: string): Promise<TabPrice> {
    const { clock, prices, config } = this.#p;
    await this.#openTab(id);
    const now = seconds(clock.now());
    const bill = payable(text, config.lightning, now, INVOICE_SECONDS);
    const { usdPerBtc } = await prices.current();
    const stroops = this.#cost(bill.msat, usdPerBtc);
    if (stroops > BigInt(this.offer.purchaseStroops)) throw new Refusal("too_large", `The largest purchase from a tab is $${(Number(this.offer.purchaseStroops) / 1e7).toFixed(2)}.`);
    return { hash: bill.hash, sats: Number((bill.msat + 999n) / 1000n), stroops: stroops.toString(), usdPerBtc, expiresAt: now + PRICE_SECONDS };
  }

  #cost(msat: bigint, usdPerBtc: string): bigint {
    const { feeBps } = this.#p.config.limits;
    const share = (msat * BigInt(feeBps) + 9999n) / 10_000n;
    return toStroops(msat + (share > LEAST_FEE_MSAT ? share : LEAST_FEE_MSAT), usdPerBtc, 0).stroops;
  }

  /** Pays an invoice for a voucher. Asking again with the same one is safe and gives the same answer. */
  async buy(id: string, text: string, voucher: Voucher): Promise<Purchase> {
    const { clock, config, db, health, node, prices, store } = this.#p;
    const same = await this.#purchase(voucher.hash);
    if (same) {
      if (same.tab !== id || JSON.stringify(same.voucher) !== JSON.stringify(voucher)) throw same.state === "paid" ? alreadyPaid() : used();
      return this.#answer(same.hash);
    }
    const tab = await this.#openTab(id);
    if (!checkVoucher(this.#where(id), voucher)) throw new Refusal("bad_request", "The key of this tab has not signed the voucher.");
    const now = seconds(clock.now());
    const bill = payable(text, config.lightning, now, INVOICE_SECONDS);
    if (bill.hash !== voucher.hash) throw new Refusal("bad_request", "The voucher is for another invoice.");
    if ((await this.#last(id))?.state === "pending") throw busy();
    const before = worth(await this.#best(id));
    if (BigInt(voucher.spent) !== before.spent || voucher.count !== before.count) throw new Refusal("bad_request", "The voucher does not count the purchases before it. Look at the tab again.");
    const more = BigInt(voucher.more);
    const { usdPerBtc } = await prices.current();
    if (more * 10_000n < this.#cost(bill.msat, usdPerBtc) * (10_000n - MOVES)) throw new Refusal("price_disagrees", "The price has moved. Ask for it again.");
    if (more > BigInt(this.offer.purchaseStroops) || before.spent + more > BigInt(tab.amount)) throw new Refusal("too_large", "This is more than what is left on the tab.");
    const able = await health.current();
    if (able.reason !== null) throw new Refusal("not_ready", able.reason);
    if (able.nodeId === bill.payee) throw new Refusal("not_ready", "This shop and this provider have the same wallet service, which shows no receipt for payments inside it. Choose another provider.");
    const need = bill.msat + BigInt(maxFeeMsat(bill.msat, config.lightning.wayBps));
    if (able.canSendMsat < need) throw new Refusal("not_ready", "The provider cannot send this much over Lightning right now.");
    const known = (await node.payment(bill.hash)).status;
    if (known !== "none") throw known === "succeeded" ? alreadyPaid() : used();

    const row: PurchaseRow = {
      hash: bill.hash, tab: id, state: "pending", voucher, secret: null, error: null, routingFeeMsat: null, tookMs: null,
      invoice: bill.text, msat: bill.msat.toString(), sats: Number((bill.msat + 999n) / 1000n), place: this.#next(), startedMs: clock.now(),
    };
    const added = await db.run("INSERT INTO provider_purchases (hash, tab, slot, state, place, stroops, body) VALUES ($1, $2, $2, 'pending', $3, $4, $5) ON CONFLICT DO NOTHING", [row.hash, id, row.place, voucher.more, JSON.stringify(row)]);
    if (added !== 1) {
      const was = await this.stateOf(row.hash);
      throw was === "paid" ? alreadyPaid() : was ? used() : busy();
    }
    // Nobody has asked the node yet, so these two can still say no.
    if ((await store.quotesFor(row.hash)).some((q) => !q.silent)) {
      await this.#save({ ...row, state: "failed", error: "This invoice already has a quote for a payment of its own." });
      throw used();
    }
    if ((await this.#row(id))?.state !== "open") {
      await this.#save({ ...row, state: "failed", error: "The tab is closed." });
      throw new Refusal("not_ready", "This tab is closed.");
    }
    this.#start(row.hash);
    return this.#answer(row.hash);
  }

  async look(id: string): Promise<TabView> {
    await this.#known(id);
    return this.#view(id);
  }

  /** The payer has finished. Everything is settled in one transaction, and the answer waits for it. */
  async close(id: string, voucher: Voucher): Promise<TabView> {
    const tab = await this.#known(id);
    if (!checkVoucher(this.#where(id), voucher) || voucher.hash !== NOTHING || voucher.more !== "0") throw new Refusal("bad_request", "The key of this tab has not signed this.");
    if (tab.state === "open") {
      const before = worth(await this.#best(id));
      if (BigInt(voucher.spent) < before.spent) throw new Refusal("bad_request", "The voucher does not count every purchase. Look at the tab again.");
      if (BigInt(voucher.spent) > BigInt(tab.amount)) throw new Refusal("bad_request", "The voucher is for more than what is on the tab.");
      await this.#keep({ ...tab, state: "closing", goodbye: voucher });
    }
    await Promise.race([this.#settle(id), this.#p.clock.sleep(ANSWER_MS)]);
    return this.#view(id);
  }

  /** Looks at every tab from time to time: whether its payer is in a hurry, its time is nearly over or something waits. */
  async tend(): Promise<void> {
    const { db, clock, log } = this.#p;
    // A purchase that was written down and never begun, because the database failed right after it.
    await this.resume(60_000);
    const rows = await db.all("SELECT id FROM provider_tabs WHERE state <> 'closed' AND contract = $1 ORDER BY looked_at LIMIT 25", [this.offer.contract]);
    for (const id of rows.map((r) => String(r.id))) {
      if (this.#stop.signal.aborted) return;
      await db.run("UPDATE provider_tabs SET looked_at = $2 WHERE id = $1", [id, clock.now()]);
      try {
        const tab = await this.#fresh(id);
        if (tab && (tab.state !== "open" || tab.until - seconds(clock.now()) < LAST_SECONDS)) await this.#settle(id);
      } catch (e) {
        log("a tab has to wait", { tab: id, reason: reasonOf(e) });
      }
    }
  }

  // --- paying

  #start(hash: string): void {
    if (this.#stop.signal.aborted || this.#running.has(hash)) return;
    this.#running.set(hash, this.#run(hash).finally(() => this.#running.delete(hash)));
  }

  async #run(hash: string): Promise<void> {
    const { clock, config, log, node } = this.#p;
    let troubles = 0;
    while (!this.#stop.signal.aborted) {
      const row = await this.#purchase(hash).catch(() => undefined);
      if (row === null || (row && row.state !== "pending")) return;
      let next = 2000;
      if (row) {
        try {
          let known: Outcome | "refused" = await node.payment(hash);
          // Asking again never pays twice. An invoice that has run out gets a clear "failed" from the node.
          if (known.status === "none") {
            known = await node.pay({ invoice: row.invoice, max_fee_msat: maxFeeMsat(BigInt(row.msat), config.lightning.wayBps), max_blocks: config.lightning.maxBlocks });
          }
          if (known === "refused") {
            known = await node.payment(hash);
            if (known.status === "none") known = { status: "failed" };
          }
          const tookMs = clock.now() - row.startedMs;
          if (known.status === "failed") {
            await this.#save({ ...row, state: "failed", tookMs, error: "The shop could not be reached over Lightning." });
            return;
          }
          if (known.status === "succeeded" && (await checkReceipt(known.secret ?? "", hash))) {
            await this.#save({ ...row, state: "paid", tookMs, secret: known.secret ?? null, routingFeeMsat: known.fee_msat ?? null });
            return;
          }
          troubles = 0;
          next = tookMs < 10_000 ? 120 : tookMs < 120_000 ? 1000 : 15_000;
        } catch (e) {
          troubles++;
          next = Math.min(500 * 2 ** troubles, 60_000);
          log("a purchase has to wait", { hash, reason: reasonOf(e), tries: troubles });
        }
      }
      await clock.sleep(next, this.#stop.signal);
    }
  }

  /** Waits for a purchase to end, but not for ever. */
  async #answer(hash: string): Promise<Purchase> {
    this.#start(hash);
    await Promise.race([this.#running.get(hash), this.#p.clock.sleep(ANSWER_MS)]);
    const now = view(await this.#purchase(hash));
    if (!now) throw new Refusal("not_found", "We do not know this purchase.");
    return now;
  }

  // --- closing

  /** One at a time for each tab. */
  #settle(id: string): Promise<void> {
    const running = this.#closing.get(id) ?? this.#close(id).finally(() => this.#closing.delete(id));
    this.#closing.set(id, running);
    return running;
  }

  async #close(id: string): Promise<void> {
    const { clock, ledger, log } = this.#p;
    for (;;) {
      const tab = await this.#row(id);
      if (!tab || tab.state === "closed" || this.#stop.signal.aborted) return;
      const last = await this.#last(id);
      const remember = async (tx: string): Promise<void> => this.#keep({ ...((await this.#row(id)) ?? tab), tx });
      if (tab.state === "held") {
        if (last?.state === "pending") return;
        const tx = last?.state === "paid" && last.secret !== null ? await ledger.claimTab(id, last.secret, () => Promise.resolve()) : await ledger.giveBackTab(id, () => Promise.resolve());
        await this.#keep({ ...tab, state: "closed" });
        log("the last purchase of a tab is settled", { tab: id, tx });
        return;
      }
      // From here on nothing new is bought. A purchase that came in at the last moment is seen in the next round.
      if (tab.state === "open") {
        await this.#keep({ ...tab, state: "closing" });
        continue;
      }
      if (last?.state === "pending" && tab.until - seconds(clock.now()) > NOW_SECONDS) {
        await Promise.race([this.#running.get(last.hash) ?? this.#p.clock.sleep(1000), this.#p.clock.sleep(5000)]);
        continue;
      }
      const best = await this.#best(id);
      const done = worth(best);
      const [voucher, secret] =
        last?.state === "pending" ? [last.voucher, null]
        // The payer's last word shows no secret to anybody. It is good if it counts everything.
        : tab.goodbye && BigInt(tab.goodbye.spent) >= done.spent ? [tab.goodbye, null]
        : [best?.voucher ?? null, best?.secret ?? null];
      const tx = await ledger.closeTab(id, voucher, secret, remember);
      const held = last?.state === "pending";
      await this.#keep({ ...((await this.#row(id)) ?? tab), state: held ? "held" : "closed", tx });
      log("a tab is closed", { tab: id, purchases: done.count, stroops: done.spent.toString(), tx });
      return;
    }
  }

  // --- the ledger and the memory

  /** A tab that can be bought from right now. */
  async #openTab(id: string): Promise<TabRow> {
    const { clock } = this.#p;
    let tab = await this.#row(id);
    if (!tab || clock.now() - (this.#seen.get(id) ?? 0) > FRESH_MS) tab = await this.#fresh(id);
    if (!tab) throw new Refusal("not_found", "There is no tab with us for this key.");
    if (tab.state !== "open") throw new Refusal("not_ready", "This tab is closed.");
    if (tab.until - seconds(clock.now()) < LAST_SECONDS) throw new Refusal("not_ready", "This tab ends soon, so nothing more can be bought. The rest goes back to its owner.");
    return tab;
  }

  async #known(id: string): Promise<TabRow> {
    const tab = (await this.#row(id)) ?? (await this.#fresh(id));
    if (!tab) throw new Refusal("not_found", "There is no tab with us for this key.");
    return tab;
  }

  /** Reads the tab on the ledger and remembers it. Null when it is not ours or not there. */
  async #fresh(id: string): Promise<TabRow | null> {
    const { ledger, config, clock, db } = this.#p;
    const [seen, row] = [await ledger.readTab(id), await this.#row(id)];
    if (!seen) return row;
    if (seen.provider !== config.stellar.key.publicKey()) return null;
    this.#seen.set(id, clock.now());
    if (!row) {
      if (!seen.open) return null;
      if (seen.amount < BigInt(this.offer.minStroops)) throw new Refusal("too_small", `The smallest tab is $${(Number(this.offer.minStroops) / 1e7).toFixed(2)}. Take your dollars back when its time is over, or sooner with "hurry".`);
      const fresh: TabRow = { id, payer: seen.payer, amount: seen.amount.toString(), until: seen.until, state: "open", goodbye: null, tx: null };
      await db.run("INSERT INTO provider_tabs (id, contract, state, looked_at, body) VALUES ($1, $2, 'open', $3, $4) ON CONFLICT DO NOTHING", [id, this.offer.contract, clock.now(), JSON.stringify(fresh)]);
      return this.#row(id);
    }
    // Our own answer from the ledger got lost, or the payer has taken everything back.
    const state = seen.open ? row.state : seen.held > 0n ? "held" : "closed";
    if (state !== row.state || (seen.open && seen.until !== row.until)) {
      await this.#keep({ ...row, state, until: seen.open ? seen.until : row.until });
    }
    return this.#row(id);
  }

  async #view(id: string): Promise<TabView> {
    const tab = await this.#known(id);
    const [best, last] = [await this.#best(id), await this.#last(id)];
    return { id, state: tab.state === "open" || tab.state === "closing" ? tab.state : "closed", amount: tab.amount, until: tab.until, best: view(best), last: view(last), tx: tab.state === "open" || tab.state === "closing" ? null : tab.tx };
  }

  #where(id: string): TabPlace {
    return { networkPassphrase: this.#p.config.stellar.passphrase, contract: this.offer.contract, id };
  }

  #next(): number {
    return (this.#place = Math.max(this.#place + 1, this.#p.clock.now()));
  }

  async #row(id: string): Promise<TabRow | null> {
    const [r] = await this.#p.db.all("SELECT body FROM provider_tabs WHERE id = $1 AND contract = $2", [id, this.offer.contract]);
    return r ? (JSON.parse(String(r.body)) as TabRow) : null;
  }
  async #keep(tab: TabRow): Promise<void> {
    // A tab only goes forward, whoever writes last.
    const sql = "UPDATE provider_tabs SET state = $2, body = $3 WHERE id = $1 AND (CASE state WHEN 'open' THEN 0 WHEN 'closing' THEN 1 WHEN 'held' THEN 2 ELSE 3 END) <= $4";
    await this.#p.db.run(sql, [tab.id, tab.state, JSON.stringify(tab), ["open", "closing", "held", "closed"].indexOf(tab.state)]);
  }

  async #purchase(hash: string): Promise<PurchaseRow | null> {
    return this.#one("SELECT body FROM provider_purchases WHERE hash = $1", hash);
  }
  #best(id: string): Promise<PurchaseRow | null> {
    return this.#one("SELECT body FROM provider_purchases WHERE tab = $1 AND state = 'paid' ORDER BY place DESC LIMIT 1", id);
  }
  #last(id: string): Promise<PurchaseRow | null> {
    return this.#one("SELECT body FROM provider_purchases WHERE tab = $1 ORDER BY place DESC LIMIT 1", id);
  }
  async #one(sql: string, value: string): Promise<PurchaseRow | null> {
    const [r] = await this.#p.db.all(sql, [value]);
    return r ? (JSON.parse(String(r.body)) as PurchaseRow) : null;
  }
  async #save(p: PurchaseRow): Promise<void> {
    await this.#p.db.run("UPDATE provider_purchases SET state = $2, slot = CASE WHEN $2 = 'pending' THEN slot ELSE NULL END, body = $3 WHERE hash = $1 AND state = 'pending'", [p.hash, p.state, JSON.stringify(p)]);
    this.#p.log("purchase", { hash: p.hash, tab: p.tab, state: p.state, sats: p.sats, ms: p.tookMs });
  }
}

const used = (): Refusal => new Refusal("already_used", "This provider has tried this invoice before. Ask the shop for a new one.");
const busy = (): Refusal => new Refusal("not_ready", "The last purchase of this tab is still on its way. Try again in a moment.");
