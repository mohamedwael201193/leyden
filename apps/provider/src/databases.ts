import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import type { Database, Value } from "./store.ts";
import { reasonOf } from "./tools.ts";
import type { Log } from "./tools.ts";

export function sqlite(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  // FULL means a saved step survives a power cut, not only a crash of this program.
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;");
  const named = (values: Value[]): Record<string, Value> =>
    Object.fromEntries(values.map((v, i) => [`$${i + 1}`, v]));
  return {
    all: async (sql, values = []) => Promise.resolve(db.prepare(sql).all(named(values))),
    run: async (sql, values = []) => Promise.resolve(Number(db.prepare(sql).run(named(values)).changes)),
    close: async () => {
      db.close();
      return Promise.resolve();
    },
  };
}

export function postgres(connectionString: string, log: Log): Database {
  const pool = new pg.Pool({ connectionString, max: 8, connectionTimeoutMillis: 10_000 });
  // Without a listener a dropped idle connection would end the program.
  pool.on("error", (e) => {
    log("the database dropped a connection", { reason: reasonOf(e) });
  });
  return {
    all: async (sql, values = []) => (await pool.query<Record<string, unknown>>(sql, values)).rows,
    run: async (sql, values = []) => (await pool.query(sql, values)).rowCount ?? 0,
    close: () => pool.end(),
  };
}
