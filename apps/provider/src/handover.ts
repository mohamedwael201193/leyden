// When the host swaps versions, it starts the new copy and stops the old one minutes later. Only one of them can
// run the Lightning node, so the new copy says that it is here and the old one hands the node over at once.
// The new copy keeps saying it. If it falls silent, the old one leaves too, and the host starts a fresh copy.
import { randomUUID } from "node:crypto";
import type { Store } from "./store.ts";
import type { Clock } from "./tools.ts";

const NOTE = "running_copy";
const LOOK_MS = 2000;
const SIGN_MS = 10_000;
/** After this long without a sign of life the newer copy counts as gone. */
const SILENT_MS = 60_000;

export interface Turns {
  /** A newer copy is here: stop the workers and the node. Called once. */
  step(): Promise<void>;
  /** The newer copy fell silent. */
  alone(): void;
}

/** Marks this copy as the one in charge and watches for the next one until `stop` fires. */
export async function takeOver(store: Pick<Store, "note" | "setNote">, clock: Clock, stop: AbortSignal, turns: Turns): Promise<void> {
  const me = randomUUID();
  const sign = async (): Promise<number> => {
    await store.setNote(NOTE, `${me} ${String(clock.now())}`);
    return clock.now();
  };
  let signedAt = await sign();
  let aside = false;
  for (;;) {
    await clock.sleep(LOOK_MS, stop);
    // A database that does not answer says nothing about who is in charge.
    const seen = await store.note(NOTE).catch(() => null);
    if (stop.aborted) return;
    if (seen === null) continue;
    const [who, at] = seen.split(" ");
    if (who === me) {
      if (clock.now() - signedAt >= SIGN_MS) signedAt = await sign().catch(() => signedAt);
    } else if (!aside) {
      aside = true;
      await turns.step();
    } else if (clock.now() - Number(at) > SILENT_MS) {
      turns.alone();
      return;
    }
  }
}
