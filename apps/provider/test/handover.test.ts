import { expect, test } from "vitest";
import { takeOver } from "../src/handover.ts";
import { realClock } from "../src/tools.ts";

const clock = { ...realClock, sleep: (): Promise<void> => new Promise((done) => setTimeout(done, 1)) };
const memory = () => {
  let value: string | null = null;
  return { note: () => Promise.resolve(value), setNote: (_: string, v: string) => Promise.resolve(void (value = v)) };
};

test("the older copy steps aside once, and the newer one stays", async () => {
  const store = memory();
  const [stopOld, stopNew] = [new AbortController(), new AbortController()];
  const said: string[] = [];
  const older = takeOver(store, clock, stopOld.signal, () => Promise.resolve(void said.push("old")));
  await clock.sleep();
  const newer = takeOver(store, clock, stopNew.signal, () => Promise.resolve(void said.push("new")));
  await older;
  expect(said).toEqual(["old"]);
  stopNew.abort();
  await newer;
  expect(said).toEqual(["old"]);
});

test("a silent database does not make a copy step aside", async () => {
  const stop = new AbortController();
  let [looks, stepped] = [0, false];
  const store = {
    setNote: () => Promise.resolve(),
    note: () => {
      if (++looks === 5) stop.abort();
      return Promise.reject(new Error("no answer"));
    },
  };
  await takeOver(store, clock, stop.signal, () => Promise.resolve(void (stepped = true)));
  expect(stepped).toBe(false);
});
