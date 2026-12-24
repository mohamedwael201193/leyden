import { checkOffer, newSecret } from "@leyden/pay";
import { beforeEach, describe, expect, test } from "vitest";
import { Receiver } from "../src/inbound.ts";
import type { Incoming } from "../src/node.ts";
import { toSatsFor } from "../src/price.ts";
import type { ReceiptRow } from "../src/store.ts";
import { Refusal } from "../src/tools.ts";
import { makeWorld } from "./fakes.ts";
import type { World } from "./fakes.ts";
import { makeReceiving } from "./receiving.ts";

const RECEIVER = `G${"R".repeat(55)}`;
let w: World;
let r: ReturnType<typeof makeReceiving>;
beforeEach(async () => {
  w = await makeWorld();
  r = makeReceiving(w.store, w.clock);
});

async function ask(stroops = "100000000", payee = RECEIVER) {
  const { secret, hash } = await newSecret();
  const offer = await r.receiver.offer({ hash, stroops, payee });
  return { secret, hash, offer };
}
async function row(hash: string): Promise<ReceiptRow> {
  const found = await w.store.receipt(hash);
  if (!found) throw new Error("no receipt");
  return found;
}
const steps = (receipt: ReceiptRow): string[] => receipt.steps.map((s) => s.name);

test("the receiver gets exactly the dollars asked for, and the sats carry the fee", () => {
  // $10 at $48,400 with 1%: (100,000,000 + 1,000,000) * 1000 / 4,840,000, rounded up
  expect(toSatsFor(100_000_000n, "48400.00", 100)).toEqual({ sats: 20_868n, feeStroops: 1_000_000n });
});

test("an offer passes the receiver's own checks", async () => {
  const { hash, offer } = await ask();
  const check = checkOffer(offer, { hash, stroops: "100000000", payee: RECEIVER }, "48400", { contract: offer.contract, token: offer.token }, w.clock.seconds());
  expect(check).toMatchObject({ ok: true });
  expect(check.percent).toBeCloseTo(-0.99, 1);
  const cheated = checkOffer({ ...offer, stroops: "90000000" }, { hash, stroops: "100000000", payee: RECEIVER }, "48400", offer, w.clock.seconds());
  expect(cheated.ok).toBe(false);
});

describe("a Lightning payment becomes dollars", () => {
  test("the receiver opens the jar first, and only then the provider takes the Lightning payment", async () => {
    const { secret, hash } = await ask();
    r.ledger.onLock = (h) => r.ledger.receiverClaims(secret) && h === hash;
    r.node.pay(hash);
    await r.receiver.settled(hash);
    const done = await row(hash);
    expect(done).toMatchObject({ state: "settled", error: null, slot: null, secret });
    expect(steps(done)).toEqual(["held", "locked", "opened", "settled"]);
    expect(r.timeline).toEqual(["lock", "receiver claims", "node takes"]);
    expect(r.ledger.purse).toBe(900_000_000n);
    expect(await w.store.totals()).toMatchObject({ received: 1, receivedStroops: "100000000" });
  });

  test("the receiver never comes: the jar sends the dollars back first, then the Lightning payment goes back", async () => {
    const { hash } = await ask();
    r.node.pay(hash);
    await r.receiver.settled(hash);
    const done = await row(hash);
    expect(done.state).toBe("returned");
    expect(steps(done)).toEqual(["held", "locked", "returned"]);
    expect(r.timeline).toEqual(["lock", "refund", "node releases"]);
    expect(r.ledger.purse).toBe(1_000_000_000n);
  });

  test("the receiver's claim landed just before the end, but the provider reads it only after deciding to take the dollars back", async () => {
    const { secret, hash } = await ask();
    const now = r.ledger.now;
    r.ledger.now = async () => {
      const t = await now();
      const lock = r.ledger.locks.get(hash);
      if (lock?.state === "waiting" && t >= lock.acceptBy) {
        // The claim is already in the previous ledger; the provider's last read missed it.
        lock.state = "paid";
        r.ledger.claims.set(hash, { secret, tx: "ab".repeat(32) });
        r.timeline.push("receiver claims");
      }
      return t;
    };
    r.node.pay(hash);
    await r.receiver.settled(hash);
    expect((await row(hash)).state).toBe("settled");
    expect(r.timeline).toEqual(["lock", "receiver claims", "node takes"]);
  });
});

describe("nothing moves when it should not", () => {
  test("nobody pays: the invoice runs out and the receiver can ask again", async () => {
    const { hash } = await ask();
    await r.receiver.settled(hash);
    expect((await row(hash)).state).toBe("expired");
    expect(r.ledger.locks.size).toBe(0);
    await expect(ask()).resolves.toBeTruthy();
  });

  test("a held payment that runs out too soon goes back without any dollars in the jar", async () => {
    const { hash } = await ask();
    r.node.pay(hash, { claim_deadline: r.node.height + 20 });
    await r.receiver.settled(hash);
    expect(await row(hash)).toMatchObject({ state: "failed" });
    expect(r.ledger.locks.size).toBe(0);
    expect(r.timeline).toEqual(["node releases"]);
  });

  test("a smaller payment than the invoice is sent back", async () => {
    const { hash, offer } = await ask();
    r.node.pay(hash, { amount_msat: offer.sats * 1000 - 1000 });
    await r.receiver.settled(hash);
    expect(await row(hash)).toMatchObject({ state: "failed", error: "The Lightning payment was smaller than the invoice." });
    expect(r.ledger.locks.size).toBe(0);
  });

  test("somebody else used the hash on the ledger: the payment goes back, nothing of ours is locked", async () => {
    const { hash } = await ask();
    r.ledger.locks.set(hash, { payer: RECEIVER, payee: RECEIVER, token: `C${"F".repeat(55)}`, amount: 1n, acceptBy: 0, refundAt: 1, state: "waiting" });
    r.node.pay(hash);
    await r.receiver.settled(hash);
    expect(await row(hash)).toMatchObject({ state: "failed", error: "Somebody else used this hash on the ledger." });
    expect(r.ledger.purse).toBe(1_000_000_000n);
  });

  test("one open receipt for each receiver, and a refused one leaves no invoice behind", async () => {
    await ask();
    await expect(ask()).rejects.toThrow(Refusal);
    expect(r.node.invoices.size).toBe(1);
  });

  test("the provider never offers more than it holds", async () => {
    r.ledger.purse = 50_000_000n;
    await expect(ask("100000000")).rejects.toThrow(/enough dollars/);
    expect(r.node.invoices.size).toBe(0);
  });

  test("the provider cannot pay itself, and the limits hold", async () => {
    await expect(ask("100000000", r.parts.config.provider)).rejects.toThrow(/itself/);
    await expect(ask("1000")).rejects.toThrow(/smallest/);
    await expect(ask("999999999999")).rejects.toThrow(/largest/);
  });
});

test("a crash right after the lock: the next run finds it, locks nothing twice and releases nothing", async () => {
  const { secret, hash } = await ask();
  r.ledger.dieAfterLock = true;
  r.node.pay(hash);
  while (r.ledger.locks.size === 0) await w.clock.sleep(100);
  await r.receiver.stop(0);
  expect((await row(hash)).state).toBe("held");

  r.ledger.dieAfterLock = false;
  r.ledger.receiverClaims(secret);
  const next = new Receiver(r.parts);
  expect(await next.resume()).toBe(1);
  await next.settled(hash);
  expect((await row(hash)).state).toBe("settled");
  expect(r.timeline).toEqual(["lock", "receiver claims", "node takes"]);
});

test("a node that forgot the payment in a restart never makes the provider call it returned", async () => {
  const { hash } = await ask();
  r.node.pay(hash);
  const release = r.node.release.bind(r.node);
  const answers: Incoming["status"][] = ["pending", "held", "claiming"];
  r.node.release = async (h) => {
    const wrong = answers.shift();
    if (wrong) expect((await row(hash)).state).toBe("returning");
    return wrong ? { status: wrong } : release(h);
  };
  await r.receiver.settled(hash);
  expect((await row(hash)).state).toBe("returned");
  expect(answers).toEqual([]);
  expect(r.timeline).toEqual(["lock", "refund", "node releases"]);
});

test("a payment that the network took back before the provider's claim ends as an honest loss, not as a wait forever", async () => {
  const { secret, hash } = await ask();
  r.ledger.onLock = () => r.ledger.receiverClaims(secret);
  r.node.take = () => {
    r.node.height += 50;
    return Promise.resolve({ status: "claiming" });
  };
  r.node.pay(hash);
  await r.receiver.settled(hash);
  const done = await row(hash);
  expect(done.state).toBe("failed");
  expect(done.error).toMatch(/ran out before the provider took it/);
});
