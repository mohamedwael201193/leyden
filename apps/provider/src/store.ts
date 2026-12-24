// Everything the provider must remember. One implementation speaks to SQLite and to Postgres.
import type { PaymentState, Quote, Step } from "@leyden/pay";
import { isFinal } from "@leyden/pay";

export interface QuoteRow extends Quote {
  silent: boolean;
  invoice: string;
  msat: string;
  invoiceExpiresAt: number;
  createdAt: number;
}

export type Call = "accept" | "claim" | "give_back";

export interface PaymentRow {
  hash: string;
  invoice: string;
  msat: string;
  sats: number;
  memo: string;
  silent: boolean;
  invoiceExpiresAt: number;
  /** After this moment the quote's price is too old for a new promise. */
  quoteExpiresAt: number;
  /** What the quote asked for, and what the lock really holds. */
  quoteStroops: string;
  stroops: string;
  payer: string;
  acceptBy: number;
  refundAt: number;
  state: PaymentState;
  /** Written before we ask the node to pay for the first time. Never cleared. */
  askedAt: number | null;
  /** Our last transaction, written before it is sent. */
  sent: { call: Call; tx: string } | null;
  secret: string | null;
  steps: Step[];
  error: string | null;
  /** The payer while this payment is open. The database allows each payer once. */
  slot: string | null;
  createdAt: number;
  updatedAt: number;
  /** Milliseconds, to measure how long real payments take. */
  seenMs: number;
  tookMs: number | null;
  version: number;
}

export interface Totals {
  paid: number;
  returned: number;
  stroops: string;
  medianMs: number | null;
}

/** Another writer changed the payment first. Read it again. */
export class StaleRow extends Error {}

export interface Store {
  /** False when this invoice already has quotes of the other kind (real or silent). */
  addQuote(quote: QuoteRow): Promise<boolean>;
  quote(id: string): Promise<QuoteRow | null>;
  /** All quotes for a payment hash, newest first. */
  quotesFor(hash: string): Promise<QuoteRow[]>;
  dropQuotes(createdBefore: number): Promise<void>;
  addPayment(row: PaymentRow): Promise<"added" | "known" | "busy">;
  payment(hash: string): Promise<PaymentRow | null>;
  /** Saves only if nobody saved in between, otherwise throws a StaleRow. */
  savePayment(row: PaymentRow): Promise<PaymentRow>;
  /** Open payments to work on. Rehearsals untouched since `quietBefore` are left alone until somebody asks. */
  unfinished(quietBefore?: number): Promise<string[]>;
  /** Stroops of every real payment that is promised and not settled yet. */
  openStroops(): Promise<bigint>;
  latest(limit: number): Promise<PaymentRow[]>;
  totals(): Promise<Totals>;
  note(name: string): Promise<string | null>;
  setNote(name: string, value: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Open payments belong to the contract that held them. With another contract they could never be claimed,
 * so a change waits until they are finished. The search for new locks starts again on the new contract.
 */
export async function checkContract(store: Store, contract: string): Promise<void> {
  const before = await store.note("jar_contract");
  if (before === contract) return;
  if (before !== null) {
    const open = await store.unfinished();
    if (open.length > 0) {
      throw new Error(`Wrong settings. ${open.length} payments of the contract ${before} are still open. Finish them first, or use a new database.`);
    }
    await store.setNote("events_cursor", "");
  }
  await store.setNote("jar_contract", contract);
}

export type Value = string | number | null;
export interface Database {
  all(sql: string, values?: Value[]): Promise<Record<string, unknown>[]>;
  /** Returns how many rows changed. */
  run(sql: string, values?: Value[]): Promise<number>;
  close(): Promise<void>;
}

const TABLES = [
  `CREATE TABLE IF NOT EXISTS provider_quotes (
    id TEXT PRIMARY KEY, hash TEXT NOT NULL, silent INTEGER NOT NULL, created_at BIGINT NOT NULL, body TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS provider_quotes_hash ON provider_quotes (hash)`,
  `CREATE TABLE IF NOT EXISTS provider_payments (
    hash TEXT PRIMARY KEY, slot TEXT UNIQUE, state TEXT NOT NULL, silent INTEGER NOT NULL, stroops BIGINT NOT NULL,
    took_ms BIGINT, updated_at BIGINT NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS provider_payments_state ON provider_payments (state, updated_at)`,
  `CREATE TABLE IF NOT EXISTS provider_notes (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

const text = (v: unknown): string => (typeof v === "string" ? v : String(v));
/** Null for a missing row. Only this file writes the bodies, so their shape is known. */
const body = (row: Record<string, unknown> | undefined): unknown => (row ? JSON.parse(text(row.body)) : null);

export class SqlStore implements Store {
  readonly #db: Database;
  private constructor(db: Database) {
    this.#db = db;
  }

  static async open(db: Database): Promise<SqlStore> {
    for (const sql of TABLES) await db.run(sql);
    return new SqlStore(db);
  }

  async addQuote(q: QuoteRow): Promise<boolean> {
    const silent = Number(q.silent);
    const added = await this.#db.run(
      `INSERT INTO provider_quotes (id, hash, silent, created_at, body)
       SELECT CAST($1 AS TEXT), CAST($2 AS TEXT), CAST($3 AS INTEGER), CAST($4 AS BIGINT), CAST($5 AS TEXT)
       WHERE CAST($3 AS INTEGER) = 0 OR NOT EXISTS (SELECT 1 FROM provider_quotes WHERE hash = $2 AND silent = 0)`,
      [q.id, q.hash, silent, q.createdAt, JSON.stringify(q)],
    );
    return added === 1;
  }

  async quote(id: string): Promise<QuoteRow | null> {
    const [row] = await this.#db.all("SELECT body FROM provider_quotes WHERE id = $1", [id]);
    return body(row) as QuoteRow | null;
  }

  async quotesFor(hash: string): Promise<QuoteRow[]> {
    const sql = "SELECT body FROM provider_quotes WHERE hash = $1 ORDER BY created_at DESC LIMIT 50";
    return (await this.#db.all(sql, [hash])).map((r) => body(r) as QuoteRow);
  }

  async dropQuotes(createdBefore: number): Promise<void> {
    await this.#db.run("DELETE FROM provider_quotes WHERE created_at < $1", [createdBefore]);
  }

  async addPayment(p: PaymentRow): Promise<"added" | "known" | "busy"> {
    const added = await this.#db.run(
      `INSERT INTO provider_payments (hash, slot, state, silent, stroops, took_ms, updated_at, version, body)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING`,
      [p.hash, p.slot, p.state, Number(p.silent), p.stroops, p.tookMs, p.updatedAt, p.version, JSON.stringify(p)],
    );
    if (added === 1) return "added";
    return (await this.payment(p.hash)) ? "known" : "busy";
  }

  async payment(hash: string): Promise<PaymentRow | null> {
    const [row] = await this.#db.all("SELECT body FROM provider_payments WHERE hash = $1", [hash]);
    return body(row) as PaymentRow | null;
  }

  async savePayment(p: PaymentRow): Promise<PaymentRow> {
    const next: PaymentRow = { ...p, version: p.version + 1, slot: isFinal(p.state) ? null : p.slot };
    const saved = await this.#db.run(
      `UPDATE provider_payments SET slot = $2, state = $3, stroops = $4, took_ms = $5, updated_at = $6, version = $7,
       body = $8 WHERE hash = $1 AND version = $9`,
      [next.hash, next.slot, next.state, next.stroops, next.tookMs, next.updatedAt, next.version, JSON.stringify(next), p.version],
    );
    if (saved !== 1) throw new StaleRow("another writer changed this payment");
    return next;
  }

  async unfinished(quietBefore = 0): Promise<string[]> {
    const sql = `SELECT hash FROM provider_payments WHERE state NOT IN ('claimed', 'returned', 'failed')
      AND NOT (silent = 1 AND updated_at < $1) ORDER BY updated_at`;
    return (await this.#db.all(sql, [quietBefore])).map((r) => text(r.hash));
  }

  async openStroops(): Promise<bigint> {
    const [row] = await this.#db.all(
      "SELECT COALESCE(SUM(stroops), 0) AS open FROM provider_payments WHERE silent = 0 AND state IN ('accepted', 'shop_paid')",
    );
    return BigInt(text(row?.open ?? 0));
  }

  async latest(limit: number): Promise<PaymentRow[]> {
    const rows = await this.#db.all(
      `SELECT body FROM provider_payments WHERE silent = 0 AND state IN ('claimed', 'returned')
       ORDER BY updated_at DESC LIMIT $1`,
      [limit],
    );
    return rows.map((r) => body(r) as PaymentRow);
  }

  /** Counted from finished, real payments only. Rehearsals never count. */
  async totals(): Promise<Totals> {
    const paidOnly = "FROM provider_payments WHERE silent = 0 AND state = 'claimed'";
    const [paid] = await this.#db.all(`SELECT COUNT(*) AS n, COALESCE(SUM(stroops), 0) AS total ${paidOnly}`);
    const [back] = await this.#db.all(
      "SELECT COUNT(*) AS n FROM provider_payments WHERE silent = 0 AND state = 'returned'",
    );
    const [middle] = await this.#db.all(
      `SELECT took_ms ${paidOnly} AND took_ms IS NOT NULL ORDER BY took_ms
       LIMIT 1 OFFSET (SELECT COUNT(took_ms) / 2 ${paidOnly})`,
    );
    return {
      paid: Number(paid?.n ?? 0),
      returned: Number(back?.n ?? 0),
      stroops: text(paid?.total ?? 0),
      medianMs: middle ? Number(middle.took_ms) : null,
    };
  }

  async note(name: string): Promise<string | null> {
    const [row] = await this.#db.all("SELECT value FROM provider_notes WHERE name = $1", [name]);
    return row ? text(row.value) : null;
  }

  async setNote(name: string, value: string): Promise<void> {
    const sql = "INSERT INTO provider_notes (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = $2";
    await this.#db.run(sql, [name, value]);
  }

  close(): Promise<void> {
    return this.#db.close();
  }
}
