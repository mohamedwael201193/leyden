import { expect, test } from "vitest";
import { takeOver } from "../src/handover.ts";
import type { Clock } from "../src/tools.ts";

/** One shared time for all copies. Sleeping moves it forward and lets the others run. */
function world() {
  let ms = 1_000_000;
  let value: string | null = null;
  const clock: Clock = {
    now: () => ms,
    sleep: async (wait) => {
      await new Promise((done) => setTimeout(done, 1));
      ms += wait / 2;
    },
  };
  const store = { note: () => Promise.resolve(value), setNote: (_: string, v: string) => Promise.resolve(void (value = v)) };
  return { clock, store };
}
const turns = (said: string[], name: string) => ({ step: () => Promise.resolve(void said.push(`${name} steps aside`)), alone: () => void said.push(`${name} is alone`) });

test("the older copy steps aside once, and leaves when the newer one falls silent", async () => {
  const { clock, store } = world();
  const [stopOld, stopNew] = [new AbortController(), new AbortController()];
  const said: string[] = [];
  const older = takeOver(store, clock, stopOld.signal, turns(said, "old"));
  await clock.sleep(0);
  const newer = takeOver(store, clock, stopNew.signal, turns(said, "new"));
  // Far longer than the silence limit, with the newer copy alive all the time.
  for (let i = 0; i < 60; i++) await clock.sleep(5000);
  expect(said).toEqual(["old steps aside"]);
  stopNew.abort();
  await newer;
  await older;
  expect(said).toEqual(["old steps aside", "old is alone"]);
});

test("a silent database does not make a copy step aside", async () => {
  const { clock } = world();
  const stop = new AbortController();
  const said: string[] = [];
  let looks = 0;
  const store = {
    setNote: () => Promise.resolve(),
    note: () => {
      if (++looks === 40) stop.abort();
      return Promise.reject(new Error("no answer"));
    },
  };
  await takeOver(store, clock, stop.signal, turns(said, "only"));
  expect(said).toEqual([]);
});
