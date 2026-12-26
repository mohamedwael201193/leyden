// One worker per payment. Each worker is a small state machine that can stop at any line and
// continue later from the database, the ledger and the Lightning node.
//
// Why money cannot get lost:
//  * Every step is saved before the outside world is touched. `savePayment` succeeds only for the
//    writer who saw the latest version, so two workers can never take two different ways.
//  * From "accepted" there are two ways out. "We ask the node" writes askedAt, "we return the
//    dollars" writes the state "returning". Only one of the two writes can win.
//  * Once askedAt is set, the dollars go back only after the node itself says "failed" (or refuses to
//    read the invoice at all). No answer, "pending" and "none" all mean: keep asking.
//  * The node uses the payment hash as its payment id, so asking it twice never pays twice.
//  * accept, claim and give_back each move the lock forward once. After a crash or a lost answer we
//    read the lock first, and it tells us whether our transaction arrived.
//  * A payer whose account takes no dollars cannot hold us to a promise: `release` ends it without sending anything.
import { checkReceipt, isFinal, LedgerError } from "@leyden/pay";
import type { Lock, Step } from "@leyden/pay";
import { EventEmitter } from "node:events";
import type { JarEvent, Ledger } from "./chain.ts";
import type { LightningNode, Outcome } from "./node.ts";
import { StaleRow } from "./store.ts";
import type { Call, PaymentRow, QuoteRow, Store } from "./store.ts";
import { reasonOf, Refusal, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

export interface EngineConfig {
  provider: string;
  maxBlocks: number;
  /** Seconds that a new Lightning payment needs before the payer's refund opens. */
  paymentRoom: number;
  /** The most that all promised and unsettled payments may hold together. */
  maxOpenStroops: number;
  /** The most that the way to the shop may cost, in hundredths of a percent. Small payments may cost ten sats. */
  wayBps: number;
  /** Our own account that pays for visitors, and so may have several payments open. */
  house?: string;
}

export interface EngineParts {
  store: Store;
  ledger: Ledger;
  node: LightningNode;
  clock: Clock;
  log: Log;
  config: EngineConfig;
}

/** After the quote ends the payer still needs time to sign, and the ledger to close. */
const LATE_SECONDS = 60;
/** An accept that starts later than this could miss the ledger's deadline. */
const ACCEPT_MARGIN = 15;
const LONGEST_WAIT = 60_000;
/** A rehearsal that nobody takes back for a day is no longer watched, until somebody opens it again. */
const QUIET_REHEARSAL_MS = 86_400_000;

const NOW = 0;
const DONE = null;
/** Milliseconds until the next look, or null when nothing is left to do. */
type Next = number | null;

/** Trouble that solves itself. The worker waits and tries again. */
class NotYet extends Error {}

export function maxFeeMsat(msat: bigint, bps: number): number {
  const share = (msat * BigInt(bps)) / 10_000n;
  // In whole sats, because that is how a mint counts.
  return Math.max(10_000, Math.ceil(Number(share) / 1000) * 1000);
}

export class Engine {
  /** Emits the payment hash after each saved change. */
  readonly changes = new EventEmitter().setMaxListeners(0);
  readonly #p: EngineParts;
  readonly #running = new Map<string, Promise<void>>();
  readonly #stop = new AbortController();

  constructor(parts: EngineParts) {
    this.#p = parts;
  }

  /** Continues everything that an earlier run left open. */
  async resume(): Promise<number> {
    const quietBefore = seconds(this.#p.clock.now() - QUIET_REHEARSAL_MS);
    const open = await this.#p.store.unfinished(quietBefore);
    for (const hash of open) this.start(hash);
    return open.length;
  }

  start(hash: string): void {
    if (this.#stop.signal.aborted || this.#running.has(hash)) return;
    const run = this.#run(hash).finally(() => this.#running.delete(hash));
    this.#running.set(hash, run);
  }

  /** Lets each worker finish its current step, up to a limit. Anything open continues after the restart. */
  async stop(limitMs = 10_000): Promise<void> {
    this.#stop.abort();
    await Promise.race([Promise.allSettled(this.#running.values()), this.#p.clock.sleep(limitMs)]);
  }

  /** Resolves when the worker for this payment has ended. */
  async settled(hash: string): Promise<void> {
    await this.#running.get(hash);
  }

  /**
   * Looks for the lock on the ledger and opens the payment. Safe to repeat.
   * Null means that no open lock is on the ledger, because it is not there yet or its dollars have left already.
   */
  async begin(quote: QuoteRow, payer: string): Promise<PaymentRow | null> {
    const { store, ledger, clock } = this.#p;
    let row = await store.payment(quote.hash);
    if (!row) {
      const lock = await ledger.readLock(quote.hash, payer);
      if (!lock) return null;
      // Dollars for another provider are never stored or touched.
      if (lock.payee !== this.#p.config.provider || lock.bill === null) throw foreign();
      // One payment for each bill is remembered here. Only dollars that we would promise for may take that place, or a
      // stranger could take it from the real payer with a crumb, or with dollars that leave again at once.
      if (isOver(lock)) return null;
      const problem = lock.amount < BigInt(quote.stroops) ? "They are less than the quote asked for." : this.#whyNot({ ...quote, quoteExpiresAt: quote.expiresAt }, lock);
      if (lock.state === "waiting" && problem !== null) throw notTaken(problem);
      const seen = await ledger.findEvent("locked", quote.hash, payer, quote.createdAt).catch(() => null);
      const now = clock.now();
      const fresh: PaymentRow = {
        hash: quote.hash,
        invoice: quote.invoice,
        node: quote.node,
        msat: quote.msat,
        sats: quote.sats,
        memo: quote.memo,
        silent: quote.silent,
        invoiceExpiresAt: quote.invoiceExpiresAt,
        quoteExpiresAt: quote.expiresAt,
        quoteStroops: quote.stroops,
        stroops: lock.amount.toString(),
        payer: lock.payer,
        acceptBy: lock.acceptBy,
        refundAt: lock.refundAt,
        state: "locked",
        askedAt: null,
        sent: null,
        secret: null,
        steps: [{ name: "locked", at: seen?.at ?? seconds(now), ...(seen ? { tx: seen.tx } : {}) }],
        error: null,
        // A rehearsal promises nothing, so it does not count as an open payment.
        // Everybody may have one open payment. The house pays for many visitors, and has a limit of its own.
        slot: quote.silent ? null : lock.payer === this.#p.config.house ? `${lock.payer} ${quote.hash}` : lock.payer,
        createdAt: quote.createdAt,
        updatedAt: seconds(now),
        seenMs: now,
        tookMs: null,
        version: 1,
      };
      const added = await store.addPayment(fresh);
      if (added === "busy") {
        // The dollars are already in the jar, so send them back at once instead of after the wait.
        await store.addPayment({
          ...fresh,
          slot: null,
          state: "returning",
          error: "You already have an open payment. This one goes straight back to you.",
        });
      }
      row = await store.payment(quote.hash);
      if (!row) throw new Error("the payment was not saved");
      this.changes.emit(row.hash);
    }
    if (row.payer !== payer) throw wrongPayer();
    if (!isFinal(row.state)) this.start(row.hash);
    return row;
  }

  async #run(hash: string): Promise<void> {
    const { store, clock, log } = this.#p;
    let troubles = 0;
    while (!this.#stop.signal.aborted) {
      let next: Next;
      try {
        const row = await store.payment(hash);
        if (!row || isFinal(row.state)) return;
        next = await this.#step(row);
        troubles = 0;
      } catch (e) {
        troubles++;
        next = Math.min(1000 * 2 ** (troubles - 1), LONGEST_WAIT);
        if (!(e instanceof StaleRow)) log("a step has to wait", { hash, reason: reasonOf(e), tries: troubles });
      }
      if (next === DONE) return;
      if (next > 0) await clock.sleep(next, this.#stop.signal);
    }
  }

  #step(row: PaymentRow): Promise<Next> {
    switch (row.state) {
      case "locked":
        return this.#locked(row);
      case "accepted":
        return row.askedAt === null ? this.#accepted(row) : this.#asked(row, row.askedAt);
      case "shop_paid":
        return this.#shopPaid(row);
      case "returning":
        return this.#returning(row);
      default:
        return Promise.resolve(DONE);
    }
  }

  /** The lock is on the ledger. Nothing is promised yet. */
  async #locked(row: PaymentRow): Promise<Next> {
    const { node, config, store, ledger } = this.#p;
    const lock = await this.#lockOf(row);
    if (isOver(lock)) return this.#closedBy(row, lock);
    if (row.silent) return this.#rehearsal(row);
    // A crash between our accept and saving it. The promise stands, so continue from there.
    if (lock.state === "accepted") return this.#promised(row, await this.#txOf(row, "accept", "accepted"));

    const problem = this.#whyNot(row, lock);
    if (problem !== null) return this.#sendBack(row, problem);

    // Everything promised at once is capped, so one person with many accounts cannot tie up the whole channel.
    const open = await store.openStroops();
    if (open + BigInt(row.stroops) > BigInt(config.maxOpenStroops)) throw new NotYet("too much is on its way already");
    // A promise needs a tenth of the payment as a bond, and other promises may hold it right now.
    if ((await ledger.room()) < BigInt(row.stroops)) throw new NotYet("the bond is tied to other promises");
    // Promise only what the node can do right now. Its trouble throws, and we ask again until it is too late.
    const info = await node.info();
    const need = BigInt(row.msat) + BigInt(maxFeeMsat(BigInt(row.msat), config.wayBps));
    if (!info.running || BigInt(info.can_send_msat) < need) throw new NotYet("the node cannot send this amount now");
    // A hash that the node already knows would never be paid again.
    if ((await node.payment(row.hash)).status !== "none") {
      return this.#sendBack(row, "This invoice was already tried before. Ask the shop for a new one.");
    }
    return this.#promised(row, await this.#call(row, "accept"));
  }

  async #promised(row: PaymentRow, tx: string | undefined): Promise<Next> {
    const fresh = await this.#fresh(row);
    await this.#save(fresh, { state: "accepted" }, { name: "accepted", ...(tx === undefined ? {} : { tx }) });
    return NOW;
  }

  /** What is wrong with the lock, in one sentence for the payer. Null means it is good. */
  #whyNot(row: Pick<PaymentRow, "msat" | "node" | "quoteExpiresAt" | "invoiceExpiresAt">, lock: Lock): string | null {
    const now = seconds(this.#p.clock.now());
    // The contract has read the bill that the payer signed for. It has to be the one that we would pay. Anybody can sign
    // another one with the same hash, so the shop's node has to be the same as well.
    if (lock.bill?.msat !== BigInt(row.msat) || lock.bill.node !== row.node) return "The lock is for another bill with the same hash.";
    if (now > row.quoteExpiresAt + LATE_SECONDS) return "The lock came too late for its quote.";
    if (lock.acceptBy - now < ACCEPT_MARGIN) return "There was not enough time left to accept the lock.";
    return this.#tooLateToPay(row, lock.refundAt);
  }

  #tooLateToPay(row: Pick<PaymentRow, "invoiceExpiresAt">, refundAt: number): string | null {
    const now = seconds(this.#p.clock.now());
    if (now >= row.invoiceExpiresAt) return "The invoice expired before the shop could be paid.";
    return this.#hasRoom(refundAt) ? null : "The refund opens too early for a safe Lightning payment.";
  }

  /** A Lightning payment can stay open for a while. It has to be over before the payer's refund opens. */
  #hasRoom(refundAt: number): boolean {
    return refundAt - seconds(this.#p.clock.now()) >= this.#p.config.paymentRoom;
  }

  /** The provider stays silent on purpose and only watches how the payer takes the dollars back. */
  #rehearsal(row: PaymentRow): Next {
    const age = this.#p.clock.now() - row.updatedAt * 1000;
    return age < 600_000 ? 3000 : age < QUIET_REHEARSAL_MS ? 60_000 : DONE;
  }

  /** We promised, and we have not asked the node yet. This is the only place that decides to ask. */
  async #accepted(row: PaymentRow): Promise<Next> {
    const known = await this.#p.node.payment(row.hash);
    // "none" plus an empty askedAt is certain: this payment never left. Then the dollars may go back.
    const late = this.#tooLateToPay(row, row.refundAt);
    if (known.status === "none" && late !== null) return this.#sendBack(row, late);
    const asked = await this.#save(row, { askedAt: seconds(this.#p.clock.now()) });
    return known.status === "none" ? this.#ask(asked) : this.#learn(asked, known);
  }

  async #ask(row: PaymentRow): Promise<Next> {
    const { node, config } = this.#p;
    const answer = await node.pay({
      invoice: row.invoice,
      max_fee_msat: maxFeeMsat(BigInt(row.msat), config.wayBps),
      max_blocks: config.maxBlocks,
    });
    if (answer !== "refused") return this.#learn(row, answer);
    // The node cannot read this invoice, so no request with this same text was ever paid.
    // Its own record has to agree before the dollars go back.
    const known = await node.payment(row.hash);
    if (known.status !== "none") return this.#learn(row, known);
    return this.#sendBack(row, "The Lightning node cannot read this invoice.");
  }

  /** We asked at least once. From here only the node's word counts. */
  async #asked(row: PaymentRow, askedAt: number): Promise<Next> {
    const known = await this.#p.node.payment(row.hash);
    if (known.status !== "none") return this.#learn(row, known);
    // The request got lost on the way, or the node has not written it down yet. Asking again is safe,
    // but a payment that starts now must still end before the payer's refund opens. An expired invoice
    // is asked again too: the node then says "failed", and that is the certainty we need.
    if (this.#hasRoom(row.refundAt)) return this.#ask(row);
    if (seconds(this.#p.clock.now()) >= row.refundAt) {
      const lock = await this.#lockOf(row);
      if (isOver(lock)) return this.#closedBy(row, lock);
    }
    this.#p.log("the node does not know a payment that we asked for", { hash: row.hash, askedAt });
    return LONGEST_WAIT;
  }

  async #learn(row: PaymentRow, known: Outcome): Promise<Next> {
    const { clock } = this.#p;
    if (known.status === "failed") return this.#sendBack(row, "The shop could not be reached over Lightning.");
    if (known.status === "succeeded") {
      const secret = known.secret ?? "";
      if (!(await checkReceipt(secret, row.hash))) throw new NotYet("the node has no matching secret yet");
      const fee = known.fee_msat ?? null;
      const step: NewStep = { name: "shop_paid", secret, ...(fee === null ? {} : { routingFeeMsat: fee }) };
      await this.#save(row, { state: "shop_paid", secret, tookMs: clock.now() - lockedMs(row) }, step);
      return NOW;
    }
    const waited = clock.now() - (row.askedAt ?? 0) * 1000;
    return waited < 20_000 ? 400 : waited < 120_000 ? 2000 : 15_000;
  }

  /** The shop has its money and we have the secret. Only our repayment is left. */
  async #shopPaid(row: PaymentRow): Promise<Next> {
    const lock = await this.#lockOf(row);
    if (isOver(lock)) return this.#closedBy(row, lock);
    return this.#claimed(row, await this.#call(row, "claim"));
  }

  async #claimed(row: PaymentRow, tx: string | undefined): Promise<Next> {
    const fresh = await this.#fresh(row);
    const step: NewStep = { name: "claimed", ...(tx === undefined ? {} : { tx }) };
    await this.#save(fresh, { state: "claimed", error: null }, step);
    return DONE;
  }

  async #sendBack(row: PaymentRow, error: string): Promise<Next> {
    await this.#save(row, { state: "returning", error });
    return NOW;
  }

  async #returning(row: PaymentRow): Promise<Next> {
    const lock = await this.#lockOf(row);
    if (isOver(lock)) return this.#closedBy(row, lock);
    let tx: string;
    try {
      tx = await this.#call(row, "give_back");
    } catch (e) {
      // No answer says nothing. But when the ledger itself refuses, the payer's account does not take the dollars: it has
      // closed its line for them, or somebody has frozen it. Then they wait in the jar, and our promise ends all the same.
      if (!(e instanceof LedgerError) || e.code === "expired" || e.code === "unknown") throw e;
      const fresh = await this.#fresh(row);
      return this.#returned(fresh, await this.#call(fresh, "release"), NOT_TAKEN);
    }
    return this.#returned(row, tx);
  }

  async #returned(row: PaymentRow, tx: string | undefined, error = row.error): Promise<Next> {
    const fresh = await this.#fresh(row);
    await this.#save(fresh, { state: "returned", error }, { name: "returned", ...(tx === undefined ? {} : { tx }) });
    return DONE;
  }

  /** The jar is already empty: by our own earlier transaction, or by somebody else's. */
  async #closedBy(row: PaymentRow, lock: Lock): Promise<Next> {
    if (lock.state === "paid") return this.#claimed(row, await this.#txOf(row, "claim", "claimed"));
    const owed = lock.state === "owed";
    const tx = owed ? await this.#txOf(row, "release", "released") : await this.#txOf(row, "give_back", "returned");
    if (row.secret === null) return this.#returned(row, tx, owed ? NOT_TAKEN : row.error);
    // The honest worst case: we paid the shop and stayed away for two days. The loss is ours, not the payer's.
    this.#p.log("the shop was paid but the claim came too late", { hash: row.hash });
    const error = "The shop was paid, but the provider was too late to collect. The dollars went back to the payer.";
    await this.#save(row, { state: "failed", error }, { name: "returned", ...(tx === undefined ? {} : { tx }) });
    return DONE;
  }

  /** Signs, saves the transaction's hash, sends. */
  #call(row: PaymentRow, call: Call): Promise<string> {
    return this.#p.ledger.call(call, row, row.secret, async (tx) => {
      await this.#save(row, { sent: { call, tx } });
    });
  }

  /** The transaction behind a change that we find already done. It is only for display. */
  async #txOf(row: PaymentRow, call: Call, event: JarEvent): Promise<string | undefined> {
    const { ledger } = this.#p;
    if (row.sent?.call === call && (await ledger.landed(row.sent.tx))) return row.sent.tx;
    return (await ledger.findEvent(event, row.hash, row.payer, row.createdAt).catch(() => null))?.tx;
  }

  async #lockOf(row: PaymentRow): Promise<Lock> {
    const { ledger, config } = this.#p;
    const lock = await ledger.readLock(row.hash, row.payer);
    if (!lock) throw new NotYet("the ledger does not show the lock right now");
    // After the dollars came back, the payer can put in others for the same bill, here or with another provider.
    // Other dollars there mean that the ones of this payment are gone.
    const same = lock.payee === config.provider && lock.amount === BigInt(row.stroops) && lock.refundAt === row.refundAt;
    return same ? lock : { ...lock, state: "returned" };
  }

  /** `#call` saved the transaction's hash, so the row in hand is one version behind. */
  async #fresh(row: PaymentRow): Promise<PaymentRow> {
    const fresh = await this.#p.store.payment(row.hash);
    if (fresh?.state !== row.state) throw new StaleRow("another worker moved this payment");
    return fresh;
  }

  async #save(row: PaymentRow, change: Partial<PaymentRow>, step?: NewStep): Promise<PaymentRow> {
    const { store, clock, log } = this.#p;
    const at = seconds(clock.now());
    const steps = step ? [...row.steps, { ...step, at }] : row.steps;
    const saved = await store.savePayment({ ...row, ...change, steps, updatedAt: at });
    if (saved.state !== row.state) log("payment", { hash: saved.hash, state: saved.state, error: saved.error });
    this.changes.emit(saved.hash);
    return saved;
  }
}

const NOT_TAKEN = "Your account does not take USDC right now. The dollars wait for you in the jar, and you can send them home as soon as it does.";

/** Nothing of the lock's dollars is ours to move any more. */
const isOver = (lock: Lock): boolean => lock.state === "paid" || lock.state === "returned" || lock.state === "owed";

/** A lock that came while the same payer had another payment open. It never held the payer's slot. */
export const turnedAway = (row: PaymentRow): boolean => row.state === "returning" && row.slot === null;

type NewStep = Omit<Step, "at">;

const foreign = (): Refusal =>
  new Refusal("bad_request", "These dollars are for another provider. The payer can take them back after the wait.");

const notTaken = (why: string): Refusal =>
  new Refusal("bad_request", `The provider does not take these dollars. ${why} The payer can take them back after the wait.`);

/** When the lock reached the ledger, or else when we first saw it. */
const lockedMs = (row: PaymentRow): number => {
  const at = row.steps.find((s) => s.name === "locked")?.at;
  return at ? at * 1000 : row.seenMs;
};

const wrongPayer = (): Refusal =>
  new Refusal("wrong_payer", "Somebody else is paying this invoice already. Your dollars stay yours, and you can take them back after the wait.");
