// When the host swaps versions, it starts the new copy and stops the old one minutes later. Only one of them can
// run the Lightning node, so the new copy says that it is here and the old one hands the node over at once.
import { randomUUID } from "node:crypto";
import type { Store } from "./store.ts";
import type { Clock } from "./tools.ts";

const NOTE = "running_copy";
const LOOK_MS = 2000;

/** Marks this copy as the one in charge and calls `step` once, when a newer copy has taken over. */
export async function takeOver(store: Pick<Store, "note" | "setNote">, clock: Clock, stop: AbortSignal, step: () => Promise<void>): Promise<void> {
  const me = randomUUID();
  await store.setNote(NOTE, me);
  for (;;) {
    await clock.sleep(LOOK_MS, stop);
    // A database that does not answer says nothing about who is in charge.
    const now = await store.note(NOTE).catch(() => me);
    if (stop.aborted) return;
    if (now !== me) return step();
  }
}
