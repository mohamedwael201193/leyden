// Finds locks that nobody told us about, for example because the browser closed right after signing.
// It also picks up open payments that another copy of this program left behind when it stopped.
import type { Seen } from "./chain.ts";
import type { Engine } from "./engine.ts";
import type { Keeper } from "./keeper.ts";
import type { QuoteRow, Store } from "./store.ts";
import { reasonOf, Refusal } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

export interface LockFeed {
  newLocks(cursor: string | null): Promise<{ locks: Seen[]; cursor: string; more: boolean }>;
}

const EVERY_MS = 5000;
const RESUME_MS = 60_000;
const CLEAN_MS = 3_600_000;
/** No lock can live longer than seven days, so older quotes are of no use. */
const QUOTE_DAYS = 8;
const CURSOR = "events_cursor";

/** After its quote ends the payer still has this long to sign. The engine uses the same margin. */
const LATE_SECONDS = 60;
/** A server of the ledger may show a new lock later than its event. After this long it is not late but gone. */
const LAG_SECONDS = 20;

/**
 * The newest quote that the lock can belong to: it is for the bill that the contract has read, it existed when the lock
 * closed, was still in time, and asks no more than the lock holds. A stranger's later quote for the same invoice, or for
 * a bill of their own with the same hash, cannot spoil it.
 */
export function quoteFor(all: readonly QuoteRow[], seen: Pick<Seen, "at" | "amount" | "node">): QuoteRow | undefined {
  const quotes = seen.node === undefined ? all : all.filter((q) => q.node === seen.node);
  const fits = (q: QuoteRow): boolean =>
    q.createdAt <= seen.at &&
    seen.at <= q.expiresAt + LATE_SECONDS &&
    (seen.amount === undefined || BigInt(q.stroops) <= seen.amount);
  return quotes.find(fits) ?? quotes.find((q) => q.createdAt <= seen.at) ?? quotes[0];
}

export interface ScannerParts {
  feed: LockFeed;
  store: Store;
  engine: Pick<Engine, "begin" | "resume">;
  /** Hears of every lock, also of those that we do not take. */
  keeper?: Pick<Keeper, "note">;
  clock: Clock;
  log: Log;
}

export class Scanner {
  readonly #parts: ScannerParts;
  readonly #stop = new AbortController();
  #loop: Promise<void> = Promise.resolve();

  constructor(parts: ScannerParts) {
    this.#parts = parts;
  }

  start(): void {
    this.#loop = this.#run();
  }

  async stop(): Promise<void> {
    this.#stop.abort();
    await this.#loop;
  }

  /** One page. The cursor moves only after every lock on the page is safely stored, or gone. */
  async look(): Promise<boolean> {
    const { feed, store, engine, clock, log } = this.#parts;
    // An empty cursor means: start again from recent ledgers.
    const before = (await store.note(CURSOR)) || null;
    const page = await feed.newLocks(before);
    let late = 0;
    for (const seen of page.locks) {
      await this.#parts.keeper?.note(seen);
      const quote = quoteFor(await store.quotesFor(seen.hash), seen);
      if (!quote) continue;
      try {
        if (await engine.begin(quote, seen.payer)) continue;
        // Not there yet, or gone already. The others on this page do not have to wait until we know.
        if (clock.now() / 1000 - seen.at < LAG_SECONDS) late++;
        else log("a lock was gone before we looked", { hash: seen.hash });
      } catch (e) {
        // One lock that is not ours must not stop the search for everybody else's.
        if (!(e instanceof Refusal)) throw e;
        log("a lock was skipped", { hash: seen.hash, reason: e.message });
      }
    }
    if (late > 0) throw new Error("the ledger does not show a new lock yet");
    if (page.cursor !== before) await store.setNote(CURSOR, page.cursor);
    return page.more;
  }

  async #run(): Promise<void> {
    const { store, engine, clock, log } = this.#parts;
    const { signal } = this.#stop;
    let cleanedAt = 0;
    let resumedAt = clock.now();
    while (!signal.aborted) {
      try {
        if (clock.now() - cleanedAt > CLEAN_MS) {
          cleanedAt = clock.now();
          await store.dropQuotes(Math.floor(cleanedAt / 1000) - QUOTE_DAYS * 86_400);
        }
        if (clock.now() - resumedAt > RESUME_MS) {
          resumedAt = clock.now();
          await engine.resume();
        }
        let more = true;
        while (more) more = await this.look();
      } catch (e) {
        log("the search for new locks has to wait", { reason: reasonOf(e) });
      }
      await clock.sleep(EVERY_MS, signal);
    }
  }
}
