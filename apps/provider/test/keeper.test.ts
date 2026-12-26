// Dollars that nobody has promised to pay for go home, also when their payer never comes back.
import type { Lock } from "@leyden/pay";
import { beforeEach, expect, test } from "vitest";
import { sqlite } from "../src/databases.ts";
import { Keeper } from "../src/keeper.ts";
import { Scanner } from "../src/scanner.ts";
import type { Database } from "../src/store.ts";
import { FakeClock, makeWorld, PAYER, sha } from "./fakes.ts";

const HASH = sha("11".repeat(32));
let clock: FakeClock;
let db: Database;
let lock: Lock | null;
let sent: [string, string][];
let broken: boolean;
const ledger = {
  readLock: (): Promise<Lock | null> => Promise.resolve(lock && { ...lock }),
  sendHome: (hash: string, payer: string): Promise<string> => {
    if (broken) return Promise.reject(new Error("the network is away"));
    sent.push([hash, payer]);
    if (lock) lock.state = "returned";
    return Promise.resolve("ab".repeat(32));
  },
};
const open = (): Promise<Keeper> => Keeper.open({ db, ledger, acceptSeconds: 120, clock, log: () => undefined });
const pass = (seconds: number): void => void (clock.ms += seconds * 1000);

beforeEach(() => {
  clock = new FakeClock();
  db = sqlite(":memory:");
  [sent, broken] = [[], false];
  lock = { state: "waiting", acceptBy: clock.seconds() + 120 } as Lock;
});

test("the payer's app has the first chance, then the dollars go home once", async () => {
  const keeper = await open();
  await keeper.note({ hash: HASH, payer: PAYER, at: clock.seconds() });
  await keeper.note({ hash: HASH, payer: PAYER, at: clock.seconds() });
  pass(140);
  await keeper.tend();
  expect(sent).toEqual([]);
  pass(15);
  await Promise.all([keeper.tend(), keeper.tend()]);
  pass(3600);
  await keeper.tend();
  expect(sent).toEqual([[HASH, PAYER]]);
});

test.each(["accepted", "paid", "returned", "owed"] as const)("a lock that is %s is left alone", async (state) => {
  const keeper = await open();
  await keeper.note({ hash: HASH, payer: PAYER, at: clock.seconds() });
  lock = { ...lock, state } as Lock;
  pass(200);
  await keeper.tend();
  expect(sent).toEqual([]);
  expect(await db.all("SELECT hash FROM provider_unpromised")).toEqual([]);
});

test("a payer who has given more time gets it", async () => {
  const keeper = await open();
  await keeper.note({ hash: HASH, payer: PAYER, at: clock.seconds() });
  lock = { ...lock, acceptBy: clock.seconds() + 600 } as Lock;
  pass(200);
  await keeper.tend();
  expect(sent).toEqual([]);
  pass(431);
  await keeper.tend();
  expect(sent).toHaveLength(1);
});

test("an error and a restart only cost time", async () => {
  await (await open()).note({ hash: HASH, payer: PAYER, at: clock.seconds() });
  pass(200);
  broken = true;
  const later = await open();
  await later.tend();
  broken = false;
  await later.tend();
  expect(sent).toEqual([]);
  pass(61);
  await later.tend();
  expect(sent).toHaveLength(1);
});

test("a payer whose account never takes the dollars costs a few tries, and not one a minute for ever", async () => {
  const keeper = await open();
  await keeper.note({ hash: HASH, payer: PAYER, at: clock.seconds() });
  broken = true;
  let tries = 0;
  const { readLock } = ledger;
  ledger.readLock = () => {
    tries++;
    return readLock();
  };
  for (let minute = 0; minute < 9 * 1440; minute++) {
    pass(60);
    await keeper.tend();
  }
  ledger.readLock = readLock;
  expect(tries).toBeGreaterThan(10);
  expect(tries).toBeLessThan(60);
  expect(await db.all("SELECT hash FROM provider_unpromised")).toEqual([]);
});

test("the search for new locks tells it of every lock, also of those without a price from us", async () => {
  const w = await makeWorld();
  const noted: string[] = [];
  const feed = { newLocks: () => Promise.resolve({ locks: [{ hash: HASH, payer: PAYER, tx: "aa", at: w.clock.seconds() }], cursor: "1", more: false }) };
  const keeper = { note: (seen: { hash: string }): Promise<void> => Promise.resolve(void noted.push(seen.hash)) };
  await new Scanner({ feed, store: w.store, engine: w.engine, keeper, clock: w.clock, log: () => undefined }).look();
  expect(noted).toEqual([HASH]);
});
