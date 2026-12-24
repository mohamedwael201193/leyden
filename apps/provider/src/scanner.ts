// Finds locks that nobody told us about, for example because the browser closed right after signing.
// It also picks up open payments that another copy of this program left behind when it stopped.
import type { Seen } from "./chain.ts";
import type { Engine } from "./engine.ts";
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

/** The newest quote that was already there when the lock closed. */
export function quoteFor(quotes: readonly QuoteRow[], lockedAt: number): QuoteRow | undefined {
  return quotes.find((q) => q.createdAt <= lockedAt) ?? quotes[0];
}

export class Scanner {
  readonly #parts: { feed: LockFeed; store: Store; engine: Pick<Engine, "begin" | "resume">; clock: Clock; log: Log };
  readonly #stop = new AbortController();
  #loop: Promise<void> = Promise.resolve();

  constructor(parts: { feed: LockFeed; store: Store; engine: Pick<Engine, "begin" | "resume">; clock: Clock; log: Log }) {
    this.#parts = parts;
  }

  start(): void {
    this.#loop = this.#run();
  }

  async stop(): Promise<void> {
    this.#stop.abort();
    await this.#loop;
  }

  /** One page. The cursor moves only after every lock on the page is safely stored. */
  async look(): Promise<boolean> {
    const { feed, store, engine, log } = this.#parts;
    const before = await store.note(CURSOR);
    const page = await feed.newLocks(before);
    for (const seen of page.locks) {
      const quote = quoteFor(await store.quotesFor(seen.hash), seen.at);
      if (!quote) continue;
      try {
        if (!(await engine.begin(quote))) throw new Error("the ledger does not show a new lock yet");
      } catch (e) {
        // One lock that is not ours must not stop the search for everybody else's.
        if (!(e instanceof Refusal)) throw e;
        log("a lock was skipped", { hash: seen.hash, reason: e.message });
      }
    }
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
