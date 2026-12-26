// Sends dollars home that nobody has promised to pay for. The contract lets anyone do that once the time for a promise is
// over, and the dollars can only go to their payer. The payer's own app does it first. This is for whoever has closed the
// browser, and for programs that have stopped: nobody has to come back for the money.
import type { Lock } from "@leyden/pay";
import type { Remember, Seen } from "./chain.ts";
import type { Database } from "./store.ts";
import { reasonOf, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

const TABLE = "CREATE TABLE IF NOT EXISTS provider_unpromised (hash TEXT NOT NULL, payer TEXT NOT NULL, since BIGINT NOT NULL, look_at BIGINT NOT NULL, PRIMARY KEY (hash, payer))";
/** The payer's own app gets this long to do it by itself. */
const GRACE_SECONDS = 30;
/** The first pause after an error. Each one after it is longer: a quarter of the time that has passed since the lock. */
const AGAIN_SECONDS = 60;
/** Whoever cannot take the dollars for so long has to ask for them. Anyone can send them home at any time. */
const OLD_SECONDS = 8 * 86_400;
const AT_ONCE = 10;

export interface KeeperParts {
  db: Database;
  ledger: { readLock(hash: string, payer: string): Promise<Lock | null>; sendHome(hash: string, payer: string, remember: Remember): Promise<string> };
  /** How long a payer usually waits for our promise. */
  acceptSeconds: number;
  clock: Clock;
  log: Log;
}

export class Keeper {
  readonly #p: KeeperParts;
  #busy: Promise<void> | null = null;

  private constructor(parts: KeeperParts) {
    this.#p = parts;
  }

  static async open(parts: KeeperParts): Promise<Keeper> {
    await parts.db.run(TABLE);
    return new Keeper(parts);
  }

  /** Remembers a lock that the ledger has shown. It is looked at when its time for a promise is over. */
  async note(seen: Pick<Seen, "hash" | "payer" | "at">): Promise<void> {
    await this.#p.db.run("INSERT INTO provider_unpromised (hash, payer, since, look_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING", [seen.hash, seen.payer, seen.at, seen.at + this.#p.acceptSeconds + GRACE_SECONDS]);
  }

  /** One round at a time. */
  tend(): Promise<void> {
    return (this.#busy ??= this.#tend().finally(() => (this.#busy = null)));
  }

  async #tend(): Promise<void> {
    const { db, clock, log } = this.#p;
    const now = seconds(clock.now());
    await db.run("DELETE FROM provider_unpromised WHERE since < $1", [now - OLD_SECONDS]);
    const rows = await db.all("SELECT hash, payer, since FROM provider_unpromised WHERE look_at <= $1 ORDER BY look_at LIMIT $2", [now, AT_ONCE]);
    for (const row of rows) {
      const [hash, payer] = [String(row.hash), String(row.payer)];
      let again: number | null;
      try {
        again = await this.#look(hash, payer, now);
      } catch (e) {
        log("dollars that nobody promised to pay for have to wait", { hash, reason: reasonOf(e) });
        again = now + Math.max(AGAIN_SECONDS, Math.floor((now - Number(row.since)) / 4));
      }
      if (again === null) await db.run("DELETE FROM provider_unpromised WHERE hash = $1 AND payer = $2", [hash, payer]);
      else await db.run("UPDATE provider_unpromised SET look_at = $3 WHERE hash = $1 AND payer = $2", [hash, payer, again]);
    }
  }

  /** When to look again, or null when there is nothing left to do. */
  async #look(hash: string, payer: string, now: number): Promise<number | null> {
    const { ledger, log } = this.#p;
    const lock = await ledger.readLock(hash, payer);
    // Promised, paid or back already. A promise of ours is the engine's business.
    if (lock?.state !== "waiting") return null;
    if (now < lock.acceptBy + GRACE_SECONDS) return lock.acceptBy + GRACE_SECONDS;
    const tx = await ledger.sendHome(hash, payer, () => Promise.resolve());
    log("nobody had promised, so the dollars went home", { hash, tx });
    return null;
  }
}
