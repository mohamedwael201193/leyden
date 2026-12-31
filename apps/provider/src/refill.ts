// Test sats go round. The demo shop earns what visitors pay, and the demo customer holds it as ecash. When the
// provider's own channel runs low, the demo customer pays an ordinary invoice of the provider, and the sats are back
// where the next visitor needs them. It is one owner's test money moving between two of their purses, so it is not
// counted as a payment anywhere.
//
// Only for test money: without a demo customer there is no refill.
import { decodeInvoice } from "@leyden/pay";
import type { Customer } from "./customer.ts";
import type { HealthDesk } from "./health.ts";
import type { NodeDoor } from "./node.ts";
import { reasonOf } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

/** Below this the provider asks for more. It is about four of the largest payments that the demo offers. */
export const LOW_SATS = 60_000;
/** What the demo customer always keeps, so that it can still pay visitors' codes. */
export const KEEP_SATS = 30_000;
/** Smaller refills are not worth their fees. */
const LEAST_SATS = 5_000;
/** One Lightning payment of this size finds its way easily. */
const MOST_SATS = 50_000;
/** A refill that has not arrived by now has failed, and its coins are free again. */
const PATIENCE_MS = 10 * 60_000;

export function refillSats(canSend: number, canReceive: number, purse: number): number {
  if (canSend >= LOW_SATS) return 0;
  // The mint asks for a reserve on top of the amount, and the channel keeps a little for itself.
  const spare = Math.floor((purse - KEEP_SATS) * 0.97);
  const sats = Math.min(MOST_SATS, spare, Math.floor(canReceive * 0.95));
  return sats >= LEAST_SATS ? sats : 0;
}

export class Refill {
  readonly #health: Pick<HealthDesk, "current">;
  readonly #node: Pick<NodeDoor, "invoice">;
  readonly #customer: Pick<Customer, "sats" | "give">;
  readonly #clock: Clock;
  readonly #log: Log;
  #next = 0;

  constructor(health: Pick<HealthDesk, "current">, node: Pick<NodeDoor, "invoice">, customer: Pick<Customer, "sats" | "give">, clock: Clock, log: Log) {
    this.#health = health;
    this.#node = node;
    this.#customer = customer;
    this.#clock = clock;
    this.#log = log;
  }

  async tend(): Promise<void> {
    if (this.#clock.now() < this.#next) return;
    const [now, purse] = await Promise.all([this.#health.current(), this.#customer.sats()]);
    // A node that is not running also says zero. That is no reason to send it money.
    if (now.height === null || now.canReceiveMsat === 0n) return;
    const sats = refillSats(Number(now.canSendMsat / 1000n), Number(now.canReceiveMsat / 1000n), purse);
    if (sats === 0) return;
    this.#next = this.#clock.now() + PATIENCE_MS;
    try {
      const invoice = await this.#node.invoice(sats * 1000, "Refill of the provider", PATIENCE_MS / 1000);
      await this.#customer.give(invoice, decodeInvoice(invoice).hash);
      this.#log("the demo customer refills the provider", { sats });
    } catch (e) {
      this.#log("the provider could not be refilled", { sats, reason: reasonOf(e) });
    }
  }
}
