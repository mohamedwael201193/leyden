// Receiving. A Lightning wallet pays an invoice for the receiver's hash. The provider's node holds that
// payment, the provider puts dollars in the jar for the receiver under the same hash, and the receiver opens
// the jar with the secret. That makes the secret public, and only then can the provider take the payment.
//
// Why nobody can lose:
//  * Dollars go into the jar only after the Lightning payment is held, and only when the held payment lasts
//    well past the receiver's time to take them.
//  * The receiver shows the secret only in the transaction that pays them.
//  * The held payment goes back to its payer only after the jar has sent the dollars back on the ledger.
//    Before that the receiver could still open the jar, and the provider would be paid for nothing.
//  * Every step is saved before the outside world is touched, as in the engine.
import { checkReceipt, isReceiptFinal } from "@leyden/pay";
import type { Lock, Offer, Receipt, ReceiptStep, ReceiveRequest } from "@leyden/pay";
import { EventEmitter } from "node:events";
import type { ReceiveLedger } from "./chain.ts";
import type { HoldNode } from "./node.ts";
import { toSatsFor } from "./price.ts";
import type { PriceDesk } from "./price.ts";
import { StaleRow } from "./store.ts";
import type { ReceiptRow, Store } from "./store.ts";
import { reasonOf, Refusal, seconds } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

export interface ReceiverConfig {
  provider: string;
  contract: string;
  token: string;
  minStroops: number;
  maxStroops: number;
  maxOpenStroops: number;
  feeBps: number;
  windowSeconds: number;
  invoiceSeconds: number;
  finalBlocks: number;
  blockSeconds: number;
}

export interface ReceiverParts {
  store: Store;
  ledger: ReceiveLedger;
  node: HoldNode;
  prices: Pick<PriceDesk, "current">;
  clock: Clock;
  log: Log;
  config: ReceiverConfig;
}

const NOW = 0;
const DONE = null;
type Next = number | null;
const LONGEST_WAIT = 60_000;
/** A lock transaction lives 45 seconds. After this long without it on the ledger, it never will be. */
const LOCK_LANDS_SECONDS = 120;
/** Ten minutes on top of the receiver's time, for our own claim of the held payment. */
const MARGIN_SECONDS = 600;
/** Unpaid invoices are kept a little past their end, in case the last block is slow. */
const EXPIRY_GRACE = 120;

/** Blocks after the deadline before a payment that we tried to take counts as lost. */
const PAST_DEADLINE = 6;
const RAN_OUT = "The receiver has the dollars, but the Lightning payment ran out before the provider took it.";

class NotYet extends Error {}

const dollars = (stroops: bigint | string): string => `$${(Number(stroops) / 1e7).toFixed(2)}`;

export function receiptView(row: ReceiptRow): Receipt {
  const { hash, state, sats, stroops, payee, takeBy, createdAt, updatedAt, steps, error } = row;
  return { hash, state, sats, stroops, payee, takeBy, createdAt, updatedAt, steps, error };
}

export class Receiver {
  /** Emits the hash after each saved change. */
  readonly changes = new EventEmitter().setMaxListeners(0);
  readonly #p: ReceiverParts;
  readonly #running = new Map<string, Promise<void>>();
  readonly #stop = new AbortController();

  constructor(parts: ReceiverParts) {
    this.#p = parts;
  }

  async resume(): Promise<number> {
    const open = await this.#p.store.openReceipts();
    for (const hash of open) this.start(hash);
    return open.length;
  }

  start(hash: string): void {
    if (this.#stop.signal.aborted || this.#running.has(hash)) return;
    const run = this.#run(hash).finally(() => this.#running.delete(hash));
    this.#running.set(hash, run);
  }

  async stop(limitMs = 10_000): Promise<void> {
    this.#stop.abort();
    await Promise.race([Promise.allSettled(this.#running.values()), this.#p.clock.sleep(limitMs)]);
  }

  async settled(hash: string): Promise<void> {
    await this.#running.get(hash);
  }

  /** A Lightning invoice for the receiver's hash, priced so that the receiver gets exactly `stroops`. */
  async offer(request: ReceiveRequest): Promise<Offer> {
    const { store, ledger, node, prices, clock, config } = this.#p;
    const stroops = BigInt(request.stroops);
    if (stroops < BigInt(config.minStroops)) throw new Refusal("too_small", `The smallest amount is ${dollars(BigInt(config.minStroops))}.`);
    if (stroops > BigInt(config.maxStroops)) throw new Refusal("too_large", `The largest amount is ${dollars(BigInt(config.maxStroops))}.`);
    if (request.payee === config.provider) throw new Refusal("bad_request", "The provider cannot pay itself.");
    const used = new Refusal("already_used", "This secret was already used. Start again for a new one.");
    if ((await store.receipt(request.hash)) || (await store.payment(request.hash))) throw used;

    const info = await node.info().catch(() => null);
    if (!info?.running) throw new Refusal("not_ready", "The Lightning node is not running.");
    const price = await prices.current();
    const { sats, feeStroops } = toSatsFor(stroops, price.usdPerBtc, config.feeBps);
    const msat = sats * 1000n;
    const canReceive = info.channels.filter((c) => c.usable).reduce((sum, c) => sum + BigInt(c.can_receive_msat ?? 0), 0n);
    if (canReceive < msat) throw new Refusal("too_large", "The provider cannot receive this much over Lightning right now.");
    const [lock, known, balance, open] = await Promise.all([
      ledger.readLock(request.hash),
      node.incoming(request.hash),
      ledger.balance(),
      store.receiptStroops(),
    ]);
    if (lock || known.status !== "none") throw used;
    if (open + stroops > BigInt(config.maxOpenStroops)) {
      throw new Refusal("not_ready", "The provider has a lot on its way right now. Try again in a few minutes.");
    }
    if (balance < open + stroops) throw new Refusal("not_ready", "The provider does not hold enough dollars to receive this right now.");

    const now = seconds(clock.now());
    const row: ReceiptRow = {
      hash: request.hash,
      payee: request.payee,
      invoice: "",
      msat: msat.toString(),
      heldMsat: null,
      sats: Number(sats),
      stroops: stroops.toString(),
      feeStroops: feeStroops.toString(),
      usdPerBtc: price.usdPerBtc,
      invoiceExpiresAt: now + config.invoiceSeconds,
      windowSeconds: config.windowSeconds,
      state: "invoiced",
      claimDeadline: null,
      takeBy: null,
      sent: null,
      secret: null,
      steps: [],
      error: null,
      slot: request.payee,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    // The row comes first, so that a refused receiver never leaves a payable invoice behind.
    const added = await store.addReceipt(row);
    if (added === "known") throw used;
    if (added === "busy") throw new Refusal("busy_payer", "This account already waits for a payment. Finish it or let it run out first.");
    let invoice: string;
    try {
      invoice = await node.hold({
        hash: row.hash,
        msat: Number(msat),
        note: `${dollars(stroops)} to a Stellar account`,
        expiry: config.invoiceSeconds,
        final_blocks: config.finalBlocks,
      });
    } catch (e) {
      await this.#save(row, { state: "failed", error: "The Lightning node could not make the invoice." });
      throw new Refusal("not_ready", `The Lightning node could not make the invoice (${reasonOf(e)}).`);
    }
    const saved = await this.#save(row, { invoice });
    this.start(saved.hash);
    return {
      hash: saved.hash,
      invoice,
      sats: saved.sats,
      stroops: saved.stroops,
      feeStroops: saved.feeStroops,
      usdPerBtc: saved.usdPerBtc,
      expiresAt: saved.invoiceExpiresAt,
      windowSeconds: saved.windowSeconds,
      nodeId: info.node_id,
      contract: config.contract,
      provider: config.provider,
      token: config.token,
      payee: saved.payee,
    };
  }

  async #run(hash: string): Promise<void> {
    const { store, clock, log } = this.#p;
    let troubles = 0;
    while (!this.#stop.signal.aborted) {
      let next: Next;
      try {
        const row = await store.receipt(hash);
        if (!row || isReceiptFinal(row.state)) return;
        next = await this.#step(row);
        troubles = 0;
      } catch (e) {
        troubles++;
        next = Math.min(1000 * 2 ** (troubles - 1), LONGEST_WAIT);
        if (!(e instanceof StaleRow)) log("a receiving step has to wait", { hash, reason: reasonOf(e), tries: troubles });
      }
      if (next === DONE) return;
      if (next > 0) await clock.sleep(next, this.#stop.signal);
    }
  }

  #step(row: ReceiptRow): Promise<Next> {
    switch (row.state) {
      case "invoiced":
        return this.#invoiced(row);
      case "held":
        return this.#held(row);
      case "locked":
        return this.#locked(row);
      case "opened":
        return this.#opened(row);
      case "returning":
        return this.#returning(row);
      default:
        return Promise.resolve(DONE);
    }
  }

  /** Waiting for a Lightning wallet to pay. */
  async #invoiced(row: ReceiptRow): Promise<Next> {
    const { node, clock } = this.#p;
    if (row.invoice === "") return this.#end(row, "failed", "The invoice was never made.");
    const seen = await node.incoming(row.hash);
    if (seen.status === "held") {
      const msat = BigInt(seen.amount_msat ?? 0);
      if (msat < BigInt(row.msat)) return this.#refuse(row, "The Lightning payment was smaller than the invoice.");
      const step: NewStep = { name: "held", sats: Number(msat / 1000n) };
      await this.#save(row, { state: "held", heldMsat: msat.toString(), claimDeadline: seen.claim_deadline ?? null }, step);
      return NOW;
    }
    // The node turns away payments for an expired invoice, so after the end nothing can arrive any more.
    if (seconds(clock.now()) > row.invoiceExpiresAt + EXPIRY_GRACE) return this.#end(row, "expired", null);
    return seconds(clock.now()) - row.createdAt < 600 ? 1000 : 3000;
  }

  /** The Lightning payment waits for the secret. Put the dollars in the jar for the receiver. */
  async #held(row: ReceiptRow): Promise<Next> {
    const { ledger, node, clock, config } = this.#p;
    const lock = await ledger.readLock(row.hash);
    if (lock) {
      if (this.#ours(lock, row)) {
        const tx = row.sent?.call === "lock" && (await ledger.landed(row.sent.tx)) ? row.sent.tx : undefined;
        return this.#saveLocked(row, lock.acceptBy, tx);
      }
      // Somebody else used this hash. None of our dollars are in it, so the payment can safely go back.
      return this.#refuse(row, "Somebody else used this hash on the ledger.");
    }
    if (row.sent?.call === "lock" && seconds(clock.now()) < (this.#sentAt(row) ?? 0) + LOCK_LANDS_SECONDS) {
      // Our lock may still arrive. Locking again could only fail, and giving up now could lose the dollars.
      return 2000;
    }
    const height = (await node.info()).height;
    if (!this.#roomLeft(row, height)) {
      return this.#refuse(row, "The Lightning payment would run out before the receiver could take the dollars.");
    }
    if ((await ledger.balance()) < BigInt(row.stroops)) {
      return this.#refuse(row, "The provider does not hold enough dollars right now.");
    }
    const acceptBy = (await ledger.now()) + config.windowSeconds;
    const order = { payee: row.payee, hash: row.hash, stroops: row.stroops, acceptBy, refundAt: acceptBy + 60 };
    const tx = await ledger.lockFor(order, async (sent) => {
      await this.#save(row, { sent: { call: "lock", tx: sent, at: seconds(clock.now()) } });
    });
    return this.#saveLocked(await this.#fresh(row), acceptBy, tx);
  }

  async #saveLocked(row: ReceiptRow, takeBy: number, tx: string | undefined): Promise<Next> {
    await this.#save(row, { state: "locked", takeBy }, { name: "locked", ...(tx === undefined ? {} : { tx }) });
    return NOW;
  }

  /** The dollars are in the jar. The receiver opens it, or the time runs out. */
  async #locked(row: ReceiptRow): Promise<Next> {
    const { ledger, clock } = this.#p;
    const lock = await this.#lockOf(row);
    if (lock.state === "paid") {
      const seen = await ledger.secretOf(row.hash, row.payee, row.createdAt);
      if (!seen || !(await checkReceipt(seen.secret, row.hash))) throw new NotYet("the ledger does not show the secret yet");
      await this.#save(row, { state: "opened", secret: seen.secret }, { name: "opened", tx: seen.tx });
      return NOW;
    }
    if (lock.state === "returned" || (await ledger.now()) >= lock.acceptBy) {
      await this.#save(row, { state: "returning" });
      return NOW;
    }
    return seconds(clock.now()) - (row.takeBy ?? 0) < -60 ? 1000 : 500;
  }

  /** The receiver has the dollars and the secret is public. Take the Lightning payment. */
  async #opened(row: ReceiptRow): Promise<Next> {
    const { node, log } = this.#p;
    if (row.secret === null) throw new Error("an opened receipt has no secret");
    const answer = await node.take(row.secret);
    const seen = answer.status === "claiming" ? await node.incoming(row.hash) : answer;
    if (seen.status === "succeeded") {
      await this.#save(row, { state: "settled", error: null }, { name: "settled", sats: Number(BigInt(row.heldMsat ?? row.msat) / 1000n) });
      return DONE;
    }
    if (seen.status === "failed" || seen.status === "none") {
      // The honest worst case: our claim came after the held payment ran out. The loss is ours, not the receiver's.
      log("the receiver was paid but the Lightning payment ran out", { hash: row.hash });
      return this.#end(row, "failed", RAN_OUT);
    }
    // After its deadline the network has taken the payment back, even if the node still lists it.
    if (seen.status === "held" && row.claimDeadline !== null && (await node.info()).height > row.claimDeadline + PAST_DEADLINE) {
      log("the receiver was paid but the Lightning payment ran out", { hash: row.hash });
      return this.#end(row, "failed", RAN_OUT);
    }
    return 1000;
  }

  /** The receiver did not take the dollars in time. First the jar, then the Lightning payment, in that order. */
  async #returning(row: ReceiptRow): Promise<Next> {
    const { ledger, clock } = this.#p;
    const lock = await this.#lockOf(row);
    if (lock.state === "paid") {
      // The receiver made it at the last moment. Read the secret as usual.
      await this.#save(row, { state: "locked" });
      return NOW;
    }
    if (lock.state === "waiting" || lock.state === "accepted") {
      if ((await ledger.now()) < lock.acceptBy) {
        await this.#save(row, { state: "locked" });
        return NOW;
      }
      if (row.sent?.call === "refund" && seconds(clock.now()) < (this.#sentAt(row) ?? 0) + LOCK_LANDS_SECONDS) {
        if (!(await ledger.landed(row.sent.tx))) return 2000;
      }
      await ledger.refund(row.hash, async (sent) => {
        await this.#save(row, { sent: { call: "refund", tx: sent, at: seconds(clock.now()) } });
      });
      return NOW;
    }
    // The dollars are back with the provider on the ledger. Only now may the Lightning payment go back.
    await this.#release(row);
    const tx = row.sent?.call === "refund" ? row.sent.tx : undefined;
    await this.#save(row, { state: "returned" }, { name: "returned", ...(tx === undefined ? {} : { tx }) });
    return DONE;
  }

  /** Sends the held payment back while no dollars of ours are in the jar. */
  async #refuse(row: ReceiptRow, error: string): Promise<Next> {
    const lock = await this.#p.ledger.readLock(row.hash);
    if (lock && this.#ours(lock, row)) throw new NotYet("our lock is on the ledger after all");
    await this.#release(row);
    return this.#end(row, "failed", error);
  }

  /** Done only when the node says that nothing is held any more. Any other answer means asking again. */
  async #release(row: ReceiptRow): Promise<void> {
    const { status } = await this.#p.node.release(row.hash);
    if (status !== "failed" && status !== "none") throw new NotYet("the node still holds the payment");
  }

  async #end(row: ReceiptRow, state: "failed" | "expired", error: string | null): Promise<Next> {
    await this.#save(row, { state, error });
    return DONE;
  }

  #ours(lock: Lock, row: ReceiptRow): boolean {
    const { provider, token } = this.#p.config;
    return lock.payer === provider && lock.payee === row.payee && lock.token === token && lock.amount >= BigInt(row.stroops);
  }

  /** The held payment must outlast the receiver's time and our own claim. Blocks may come fast, so count half. */
  #roomLeft(row: ReceiptRow, height: number): boolean {
    const { windowSeconds, blockSeconds, finalBlocks } = this.#p.config;
    const heldAt = row.steps.find((s) => s.name === "held")?.at ?? row.createdAt;
    const secondsLeft =
      row.claimDeadline === null
        ? (finalBlocks * blockSeconds) / 2 - (seconds(this.#p.clock.now()) - heldAt)
        : ((row.claimDeadline - height) * blockSeconds) / 2;
    return secondsLeft >= windowSeconds + MARGIN_SECONDS;
  }

  #sentAt(row: ReceiptRow): number | null {
    return row.sent?.at ?? null;
  }

  async #lockOf(row: ReceiptRow): Promise<Lock> {
    const lock = await this.#p.ledger.readLock(row.hash);
    if (!lock) throw new NotYet("the ledger does not show the lock right now");
    return lock;
  }

  async #fresh(row: ReceiptRow): Promise<ReceiptRow> {
    const fresh = await this.#p.store.receipt(row.hash);
    if (fresh?.state !== row.state) throw new StaleRow("another worker moved this receipt");
    return fresh;
  }

  async #save(row: ReceiptRow, change: Partial<ReceiptRow>, step?: NewStep): Promise<ReceiptRow> {
    const { store, clock, log } = this.#p;
    const at = seconds(clock.now());
    const steps = step ? [...row.steps, { ...step, at }] : row.steps;
    const saved = await store.saveReceipt({ ...row, ...change, steps, updatedAt: at });
    if (saved.state !== row.state) log("receipt", { hash: saved.hash, state: saved.state, error: saved.error });
    this.changes.emit(saved.hash);
    return saved;
  }
}

type NewStep = Omit<ReceiptStep, "at">;
