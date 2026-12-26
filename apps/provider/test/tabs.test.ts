// Tabs from both sides: the payer's wallet from the library buys through the provider's desk, and a ledger with the rules of
// the contract settles it.
import { checkVoucher, decodeInvoice, newTabSecret, NOTHING, ProviderError, tabId, TabWallet, voucherWords } from "@leyden/pay";
import type { Purchase, Tab, TabKey, Voucher } from "@leyden/pay";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Remember, TabLedger } from "../src/chain.ts";
import { sqlite } from "../src/databases.ts";
import type { LightningNode, NodeInfo, Outcome, PayOrder } from "../src/node.ts";
import { SqlStore } from "../src/store.ts";
import type { Database, QuoteRow } from "../src/store.ts";
import { Tabs } from "../src/tabs.ts";
import type { TabParts } from "../src/tabs.ts";
import { Refusal } from "../src/tools.ts";
import type { Clock } from "../src/tools.ts";
import { START, sha } from "./fakes.ts";
import { writeInvoice } from "./invoice.ts";

const TAB = "CAOQNMXES6T6AZJ7WZRT3IIPFR7QQDLBL2HRZVK22CKVE77NWKJRLN4E";
const DOLLAR = 10_000_000n;
const HOUR = 3600;
const PRICE = "50000.00";
const PAYER = Keypair.random().publicKey();

/** Starts now, because a payer looks at the age of a bill. Runs two hundred times as fast as a real clock, and can jump. */
class QuickClock implements Clock {
  readonly #start = Date.now();
  readonly #began = performance.now();
  #jumped = 0;
  now = (): number => this.#start + Math.floor((performance.now() - this.#began) * 200) + this.#jumped;
  jump = (seconds: number): void => void (this.#jumped += seconds * 1000);
  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((done) => {
      const t = setTimeout(done, ms / 200);
      signal?.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true });
    });
  }
}

/** The rules of `contracts/tab`, once more. */
class FakeTabs implements TabLedger {
  readonly tabs = new Map<string, Tab>();
  readonly got = new Map<string, bigint>();
  readonly sent: { call: string; voucher?: Voucher | null; secret?: string | null }[] = [];
  /** The ledger does the work, and its answer gets lost. */
  silent = false;
  down = false;
  readonly clock: QuickClock;
  constructor(clock: QuickClock) {
    this.clock = clock;
  }
  open(id: string, provider: string, amount = 2n * DOLLAR, lasts = 24 * HOUR): void {
    this.tabs.set(id, { payer: PAYER, provider, amount, until: Math.floor(this.clock.now() / 1000) + lasts, open: true, held: 0n, hash: NOTHING });
  }
  hurry(id: string): void {
    const t = this.#of(id);
    t.until = Math.min(t.until, Math.floor(this.clock.now() / 1000) + HOUR);
  }
  readTab = (id: string): Promise<Tab | null> => (this.down ? Promise.reject(new Error("the network is away")) : Promise.resolve(structuredClone(this.tabs.get(id) ?? null)));
  now = (): Promise<number> => Promise.resolve(Math.floor(this.clock.now() / 1000));
  async closeTab(id: string, voucher: Voucher | null, secret: string | null, remember: Remember): Promise<string> {
    const tx = randomBytes(32).toString("hex");
    await remember(tx);
    if (this.down) throw new Error("the network is away");
    const t = this.#of(id);
    if (!t.open) throw new Error("closed");
    if (voucher && !checkVoucher({ networkPassphrase: Networks.TESTNET, contract: TAB, id }, voucher)) throw new Error("wrong signature");
    if (voucher && secret !== null && sha(secret) !== voucher.hash) throw new Error("wrong secret");
    const spent = voucher ? BigInt(voucher.spent) + (secret === null ? 0n : BigInt(voucher.more)) : 0n;
    const held = voucher && secret === null ? BigInt(voucher.more) : 0n;
    if (spent + held > t.amount) throw new Error("too much");
    this.#pay(t.provider, spent);
    this.#pay(t.payer, t.amount - spent - held);
    Object.assign(t, { amount: held, held, open: false, hash: voucher?.hash ?? NOTHING });
    this.sent.push({ call: "close", voucher, secret });
    if (this.silent) throw new Error("no answer");
    return tx;
  }
  claimTab(id: string, secret: string): Promise<string> {
    const t = this.#of(id);
    if (t.held === 0n || sha(secret) !== t.hash) throw new Error("wrong secret");
    this.#pay(t.provider, t.held);
    Object.assign(t, { amount: 0n, held: 0n });
    this.sent.push({ call: "claim", secret });
    return Promise.resolve("cc".repeat(32));
  }
  giveBackTab(id: string): Promise<string> {
    const t = this.#of(id);
    this.#pay(t.payer, t.held);
    Object.assign(t, { amount: 0n, held: 0n });
    this.sent.push({ call: "give_back" });
    return Promise.resolve("dd".repeat(32));
  }
  #of(id: string): Tab {
    const t = this.tabs.get(id);
    if (!t) throw new Error("not found");
    return t;
  }
  #pay(to: string, n: bigint): void {
    this.got.set(to, (this.got.get(to) ?? 0n) + n);
  }
}

class QuickNode implements LightningNode {
  readonly secrets = new Map<string, string>();
  readonly sent = new Map<string, number>();
  readonly #known = new Map<string, { result: "succeeded" | "failed" | "pending"; readyAt: number }>();
  result: "succeeded" | "failed" | "pending" = "succeeded";
  down = false;
  readonly clock: QuickClock;
  constructor(clock: QuickClock) {
    this.clock = clock;
  }
  info = (): Promise<NodeInfo> => Promise.reject(new Error("not asked here"));
  pay(order: PayOrder): Promise<Outcome | "refused"> {
    if (this.down) return Promise.reject(new Error("connection refused"));
    const { hash } = decodeInvoice(order.invoice);
    if (!this.#known.has(hash)) {
      this.sent.set(hash, (this.sent.get(hash) ?? 0) + 1);
      this.#known.set(hash, { result: this.result, readyAt: this.clock.now() + 400 });
    }
    return this.payment(hash);
  }
  payment(hash: string): Promise<Outcome> {
    if (this.down) return Promise.reject(new Error("connection refused"));
    const p = this.#known.get(hash);
    if (!p) return Promise.resolve({ status: "none" });
    if (p.result === "pending" || this.clock.now() < p.readyAt) return Promise.resolve({ status: "pending" });
    if (p.result === "failed") return Promise.resolve({ status: "failed" });
    return Promise.resolve({ status: "succeeded", secret: this.secrets.get(hash) ?? null, fee_msat: 1001 });
  }
  finish(hash: string, result: "succeeded" | "failed"): void {
    this.#known.set(hash, { result, readyAt: 0 });
  }
}

const us = Keypair.random();
let clock: QuickClock;
let ledger: FakeTabs;
let node: QuickNode;
let db: Database;
let store: SqlStore;
let parts: TabParts;
let tabs: Tabs;
let health: { reason: string | null };
let secrets = 0;

beforeEach(async () => {
  clock = new QuickClock();
  ledger = new FakeTabs(clock);
  node = new QuickNode(clock);
  db = sqlite(":memory:");
  store = await SqlStore.open(db);
  health = { reason: null };
  parts = {
    config: {
      limits: { minStroops: 5_000_000, maxStroops: 250_000_000, maxOpenStroops: 2_500_000_000, feeBps: 100, quoteSeconds: 60, acceptSeconds: 120, refundSeconds: 172_800 },
      lightning: { name: "mutinynet", invoiceNetwork: "signet", nodeNetwork: "signet", ecash: null, wayBps: 50, url: "", token: "", maxBlocks: 288, paymentRoom: 1, blockSeconds: 30, binary: undefined },
      stellar: { network: "testnet", passphrase: Networks.TESTNET, rpcUrl: "", contract: TAB, tab: TAB, token: TAB, key: us, minXlm: 5, bondStroops: 0 },
      tab: { contract: TAB, minStroops: 5_000_000, maxStroops: 250_000_000 },
    },
    db, store, ledger, node, clock,
    health: { current: () => Promise.resolve({ reason: health.reason, canSendMsat: 1_000_000_000n, canReceiveMsat: 0n, height: 1, nodeId: "02".padEnd(66, "0") }) },
    prices: { current: () => Promise.resolve({ usdPerBtc: PRICE, sources: ["a", "b"], at: START }) },
    log: () => undefined,
  };
  tabs = await Tabs.open(parts);
});
afterEach(async () => {
  await tabs.stop();
});

/** The provider's web interface without the web. Its refusals arrive as they would over HTTP. */
const client = (of: () => Tabs = () => tabs) => {
  const say = async <T>(job: Promise<T>): Promise<T> => job.catch((e: unknown) => {
    throw e instanceof Refusal ? new ProviderError(e.code, e.message, 400) : e;
  });
  return {
    tabPrice: (r: { tab: string; invoice: string }) => say(of().price(r.tab, r.invoice)),
    tabBuy: (r: { tab: string; invoice: string; voucher: Voucher }) => say(of().buy(r.tab, r.invoice, r.voucher)),
    tabLook: (r: { tab: string }) => say(of().look(r.tab)),
    tabClose: (r: { tab: string; voucher: Voucher }) => say(of().close(r.tab, r.voucher)),
  };
};
function payer(amount = 2n * DOLLAR, lasts = 24 * HOUR): { key: TabKey; wallet: TabWallet; id: string } {
  const key = { contract: TAB, networkPassphrase: Networks.TESTNET, url: "", secret: newTabSecret() };
  const id = tabId(key.secret);
  ledger.open(id, us.publicKey(), amount, lasts);
  return { key, id, wallet: new TabWallet(key, client()) };
}
function shop(sats = 21, wish: object = {}): { text: string; hash: string; secret: string } {
  const secret = (++secrets).toString(16).padStart(64, "0");
  const hash = sha(secret);
  node.secrets.set(hash, secret);
  return { secret, hash, text: writeInvoice({ createdAt: Math.floor(clock.now() / 1000), hash, msat: BigInt(sats) * 1000n, ...wish }) };
}
const sign = (key: TabKey, v: Omit<Voucher, "signature">): Voucher => {
  const place = { networkPassphrase: key.networkPassphrase, contract: key.contract, id: tabId(key.secret) };
  return { ...v, signature: Buffer.from(Keypair.fromSecret(key.secret).sign(voucherWords(place, v))).toString("hex") };
};

test("twenty purchases, one closing transaction, and every cent is where it belongs", async () => {
  const { wallet } = payer();
  let spent = 0n;
  for (let i = 0; i < 20; i++) {
    const s = shop(21 + i);
    const got = await wallet.buy(s.text, DOLLAR, PRICE);
    expect(got.secret).toBe(s.secret);
    spent += got.stroops;
  }
  expect(wallet.state).toEqual({ spent, count: 20, amount: 2n * DOLLAR });
  expect(await tabs.totals()).toEqual({ purchases: 20, stroops: spent.toString(), open: 1, medianMs: expect.any(Number) as number });
  const end = await wallet.finish();
  expect(end.state).toBe("closed");
  expect(end.tx).toMatch(/^[0-9a-f]{64}$/);
  // The payer has said goodbye, so no shop's secret goes to the ledger.
  expect(ledger.sent).toHaveLength(1);
  expect(ledger.sent[0]).toMatchObject({ call: "close", secret: null, voucher: { count: 20, spent: spent.toString(), more: "0" } });
  expect(ledger.got.get(us.publicKey())).toBe(spent);
  expect(ledger.got.get(PAYER)).toBe(2n * DOLLAR - spent);
  expect([...node.sent.values()].every((n) => n === 1)).toBe(true);
  await expect(wallet.buy(shop().text, DOLLAR, PRICE)).rejects.toThrow(/closed/);
});

test("an old bill is not paid from a tab before somebody says that nobody has paid it", async () => {
  const { wallet } = payer();
  const old = shop(21, { createdAt: Math.floor(Date.now() / 1000) - 700 });
  await expect(wallet.buy(old.text, DOLLAR, PRICE)).rejects.toThrow(/11 minutes old.*Nothing was paid/);
  expect((await wallet.buy(old.text, DOLLAR, PRICE, { nobodyHasPaid: true })).secret).toBe(old.secret);
});

test("the price covers the way, and the payer checks it", async () => {
  const { wallet, id } = payer();
  // 21 sats and two for the way, at half a cent for ten sats.
  expect(await tabs.price(id, shop(21).text)).toMatchObject({ sats: 21, stroops: "115000", usdPerBtc: PRICE });
  // From two hundred sats on it is one percent.
  expect(await tabs.price(id, shop(1000).text)).toMatchObject({ stroops: "5050000" });
  await expect(wallet.buy(shop(1000).text, DOLLAR, "47000")).rejects.toThrow(/too far above the market/);
  await expect(wallet.buy(shop(1000).text, 5_000_000n, PRICE)).rejects.toThrow(/more than the \$0\.50/);
  await expect(wallet.buy(shop(5000).text, 10n * DOLLAR, PRICE)).rejects.toThrow(/left on the tab/);
  expect(node.sent.size).toBe(0);
});

test("a payment that fails costs nothing, and the next one goes on from the same place", async () => {
  const { wallet } = payer();
  const first = await wallet.buy(shop().text, DOLLAR, PRICE);
  node.result = "failed";
  await expect(wallet.buy(shop().text, DOLLAR, PRICE)).rejects.toThrow(/could not be reached/);
  expect(wallet.state).toMatchObject({ spent: first.stroops, count: 1 });
  node.result = "succeeded";
  await wallet.buy(shop().text, DOLLAR, PRICE);
  expect(wallet.state).toMatchObject({ spent: 2n * first.stroops, count: 2 });
  await wallet.finish();
  expect(ledger.got.get(us.publicKey())).toBe(2n * first.stroops);
});

test("a program that forgot everything goes on where it was", async () => {
  const { wallet, key } = payer();
  const { stroops } = await wallet.buy(shop().text, DOLLAR, PRICE);
  const again = new TabWallet(key, client());
  await again.buy(shop().text, DOLLAR, PRICE);
  expect(again.state).toMatchObject({ spent: 2n * stroops, count: 2 });
  // The first one does not know about it, and the provider says so before anything is paid.
  await expect(wallet.buy(shop().text, DOLLAR, PRICE)).rejects.toThrow(/does not count the purchases before it/);
  await wallet.look();
  await wallet.buy(shop().text, DOLLAR, PRICE);
  expect(wallet.state?.count).toBe(3);
});

test("an answer that gets lost does not make anybody pay twice", async () => {
  const { key, id } = payer();
  const real = client();
  let lose = true;
  const wallet = new TabWallet(key, { ...real, tabBuy: async (r) => {
    const answer = await real.tabBuy(r);
    if (!lose) return answer;
    lose = false;
    throw new ProviderError("unreachable", "The provider does not answer right now.");
  } });
  const s = shop();
  const got = await wallet.buy(s.text, DOLLAR, PRICE);
  expect(got.secret).toBe(s.secret);
  expect(node.sent.get(s.hash)).toBe(1);
  // The same voucher once more gives the same answer. Another voucher for the same invoice does not.
  const { best } = await tabs.look(id);
  if (!best) throw new Error("nothing was bought");
  expect(await tabs.buy(id, s.text, best.voucher)).toEqual(best);
  await expect(wallet.buy(s.text, DOLLAR, PRICE)).rejects.toThrow(/already paid/);
  expect(node.sent.get(s.hash)).toBe(1);
});

test("a gateway that fails after the shop was paid neither blocks the tab nor says that nothing was paid", async () => {
  const { key } = payer();
  const real = client();
  let gateway: "open" | "breaks" | "gone" = "breaks";
  const broken = (): never => {
    throw new ProviderError("bad_answer", "The provider gave an answer that we cannot read.", 502);
  };
  const wallet = new TabWallet(key, {
    ...real,
    tabBuy: async (r) => {
      const answer = await real.tabBuy(r);
      return gateway === "open" ? answer : broken();
    },
    tabLook: async (r) => (gateway === "gone" ? broken() : real.tabLook(r)),
  });
  const [a, b, c] = [shop(), shop(), shop()];
  expect((await wallet.buy(a.text, DOLLAR, PRICE)).secret).toBe(a.secret);
  // Now nobody can be asked. The payer hears that it is not known, and the next purchase finds it out.
  gateway = "gone";
  await expect(wallet.buy(b.text, DOLLAR, PRICE)).rejects.toThrow(/does not say whether the shop was paid/);
  gateway = "open";
  await wallet.buy(c.text, DOLLAR, PRICE);
  expect(wallet.state?.count).toBe(3);
  expect([a, b, c].map((s) => node.sent.get(s.hash))).toEqual([1, 1, 1]);
});

test("a provider that lies about the past gets no signature under it", async () => {
  const { key } = payer();
  const thief = Keypair.random().secret();
  const lie = async (change: (best: Purchase) => void): Promise<TabWallet> => {
    const real = client();
    const w = new TabWallet(key, real);
    await w.buy(shop().text, DOLLAR, PRICE);
    return new TabWallet(key, { ...real, tabLook: async (r) => {
      const v = structuredClone(await real.tabLook(r));
      if (v.best) change(v.best);
      return v;
    } });
  };
  for (const change of [
    (p: Purchase) => { p.voucher.spent = "5000000"; },
    (p: Purchase) => { p.voucher.count = 7; },
    (p: Purchase) => { p.voucher = sign({ ...key, secret: thief }, p.voucher); },
    (p: Purchase) => { p.secret = "ab".repeat(32); },
    (p: Purchase) => { p.secret = null; },
    (p: Purchase) => { p.hash = "ab".repeat(32); },
  ]) {
    const w = await lie(change);
    await expect(w.buy(shop().text, DOLLAR, PRICE)).rejects.toThrow(/has not made/);
  }
});

test("vouchers that are not good are refused before anything is paid", async () => {
  const { key, id } = payer();
  const s = shop();
  const { stroops } = await tabs.price(id, s.text);
  const good = { spent: "0", count: 0, more: stroops, hash: s.hash };
  const refuse = async (v: Voucher, why: RegExp, text = s.text): Promise<void> => {
    await expect(tabs.buy(id, text, v)).rejects.toThrow(why);
  };
  await refuse({ ...sign(key, good), more: String(2n * BigInt(stroops)) }, /has not signed/);
  await refuse(sign({ ...key, secret: newTabSecret() }, good), /has not signed/);
  await refuse(sign({ ...key, networkPassphrase: Networks.PUBLIC }, good), /has not signed/);
  await refuse(sign(key, { ...good, hash: "ab".repeat(32) }), /another invoice/);
  await refuse(sign(key, { ...good, spent: "1" }), /does not count/);
  await refuse(sign(key, { ...good, count: 1 }), /does not count/);
  await refuse(sign(key, { ...good, more: "100" }), /price has moved/);
  await refuse(sign(key, { ...good, more: String(3n * DOLLAR) }), /left on the tab/);
  const short = shop(21, { expiry: 20 });
  await refuse(sign(key, { ...good, hash: short.hash }), /expires too soon/, short.text);
  const other = shop(21, { prefix: "lnbc" });
  await refuse(sign(key, { ...good, hash: other.hash }), /real bitcoin/, other.text);
  health.reason = "The Lightning node is not running.";
  await refuse(sign(key, good), /not running/);
  health.reason = null;
  expect(node.sent.size).toBe(0);
  expect(await tabs.buy(id, s.text, sign(key, good))).toMatchObject({ state: "paid", secret: s.secret });
});

test("two purchases at the same time: one is paid, and the other one has to wait", async () => {
  const { key, id } = payer();
  const [a, b] = [shop(), shop()];
  const { stroops } = await tabs.price(id, a.text);
  const of = (hash: string): Voucher => sign(key, { spent: "0", count: 0, more: stroops, hash });
  const both = await Promise.allSettled([tabs.buy(id, a.text, of(a.hash)), tabs.buy(id, b.text, of(b.hash))]);
  expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(node.sent.size).toBe(1);
});

test("an invoice with a quote for the jar cannot be bought from a tab too", async () => {
  const { wallet } = payer();
  const s = shop();
  const quote = { id: "q_1", hash: s.hash, silent: false, createdAt: START } as QuoteRow;
  await store.addQuote(quote);
  await expect(wallet.buy(s.text, DOLLAR, PRICE)).rejects.toThrow(/tried this invoice before/);
  expect(node.sent.size).toBe(0);
  expect(await tabs.stateOf(s.hash)).toBe("failed");
  // A rehearsal has never touched Lightning.
  const t = shop();
  await store.addQuote({ ...quote, id: "q_2", hash: t.hash, silent: true });
  await wallet.buy(t.text, DOLLAR, PRICE);
});

test("only tabs that name us, that are large enough and that last long enough", async () => {
  const w = payer();
  ledger.open(w.id, Keypair.random().publicKey());
  await expect(w.wallet.buy(shop().text, DOLLAR, PRICE)).rejects.toThrow(/no tab with us/);
  await expect(payer(DOLLAR / 4n).wallet.buy(shop().text, DOLLAR, PRICE)).rejects.toThrow(/smallest tab is \$0\.50/);
  await expect(payer(DOLLAR, 1000).wallet.buy(shop().text, DOLLAR, PRICE)).rejects.toThrow(/ends soon/);
  expect(node.sent.size).toBe(0);
});

test("a payer in a hurry is served, and the provider brings the last secret", async () => {
  const { wallet, id } = payer();
  const s = shop();
  const { stroops } = await wallet.buy(s.text, DOLLAR, PRICE);
  await tabs.tend();
  expect(ledger.sent).toHaveLength(0);
  ledger.hurry(id);
  clock.jump(400);
  await tabs.tend();
  // Still an hour. It is closed when half of it is over.
  clock.jump(1500);
  await tabs.tend();
  expect(ledger.sent[0]).toMatchObject({ call: "close", secret: s.secret, voucher: { count: 0, spent: "0", more: stroops.toString() } });
  expect(ledger.got.get(us.publicKey())).toBe(stroops);
  expect((await tabs.look(id)).state).toBe("closed");
});

test("a tab that nobody has used is closed too, and everything goes back", async () => {
  const { id } = payer(DOLLAR, 2 * HOUR);
  await tabs.look(id);
  clock.jump(HOUR + 2000);
  await tabs.tend();
  expect(ledger.sent[0]).toMatchObject({ call: "close", voucher: null, secret: null });
  expect(ledger.got.get(PAYER)).toBe(DOLLAR);
});

/** The payer is the shop too: it holds the payment back, says "hurry" and hopes for both the dollars and the bitcoin. */
test.each(["succeeded", "failed"] as const)("a shop that holds the payment back until the tab is over gains nothing (%s)", async (result) => {
  const { key, id } = payer();
  node.result = "pending";
  const s = shop();
  const { stroops } = await tabs.price(id, s.text);
  const bought: Purchase = await tabs.buy(id, s.text, sign(key, { spent: "0", count: 0, more: stroops, hash: s.hash }));
  expect(bought).toMatchObject({ state: "pending", secret: null });
  ledger.hurry(id);
  await tabs.tend();
  clock.jump(HOUR - 600);
  await tabs.tend();
  // Closed in time, and the dollars of this purchase wait in the contract.
  expect(ledger.sent[0]).toMatchObject({ call: "close", secret: null, voucher: { more: stroops } });
  expect(ledger.got.get(PAYER)).toBe(2n * DOLLAR - BigInt(stroops));
  await tabs.tend();
  expect(ledger.sent).toHaveLength(1);
  node.finish(s.hash, result);
  await expect.poll(async () => (await tabs.look(id)).last?.state, { timeout: 5000 }).toBe(result === "succeeded" ? "paid" : "failed");
  await tabs.tend();
  expect(ledger.sent[1]?.call).toBe(result === "succeeded" ? "claim" : "give_back");
  expect(ledger.got.get(result === "succeeded" ? us.publicKey() : PAYER)).toBe(result === "succeeded" ? BigInt(stroops) : 2n * DOLLAR);
});

test("after a restart an open purchase goes on, and nothing is paid twice", async () => {
  const { key, id } = payer();
  node.result = "pending";
  const s = shop();
  const { stroops } = await tabs.price(id, s.text);
  await tabs.buy(id, s.text, sign(key, { spent: "0", count: 0, more: stroops, hash: s.hash }));
  await tabs.stop();
  node.finish(s.hash, "succeeded");
  tabs = await Tabs.open(parts);
  expect(await tabs.resume()).toBe(1);
  const wallet = new TabWallet(key, client());
  await wallet.look();
  expect(wallet.state).toMatchObject({ spent: BigInt(stroops), count: 1 });
  expect(node.sent.get(s.hash)).toBe(1);
});

test("a purchase that was written down and never begun goes on after a minute", async () => {
  const { key, id } = payer();
  const [s, late] = [shop(), shop()];
  const { stroops } = await tabs.price(id, s.text);
  await tabs.buy(id, s.text, sign(key, { spent: "0", count: 0, more: stroops, hash: s.hash }));
  await expect(tabs.buy(id, s.text, sign(key, { spent: stroops, count: 1, more: stroops, hash: s.hash }))).rejects.toThrow(/already paid/);
  const row = JSON.parse(String((await parts.db.all("SELECT body FROM provider_purchases"))[0]?.body)) as Record<string, unknown>;
  const body = JSON.stringify({ ...row, hash: late.hash, invoice: late.text, state: "pending", secret: null, place: 1e6, startedMs: clock.now() });
  await parts.db.run("INSERT INTO provider_purchases (hash, tab, slot, state, place, stroops, body) VALUES ($1, $2, $2, 'pending', 1000000, $3, $4)", [late.hash, id, stroops, body]);
  await tabs.tend();
  expect(await tabs.stateOf(late.hash)).toBe("pending");
  clock.jump(61);
  await tabs.tend();
  await expect.poll(() => tabs.stateOf(late.hash)).toBe("paid");
});

test("a tab in an earlier contract is still closed in time, and the two do not touch each other", async () => {
  const { id, wallet } = payer(DOLLAR, 2 * HOUR);
  const { stroops } = await wallet.buy(shop().text, DOLLAR, PRICE);
  // The provider moves to another contract. What it kept in the first one stays its business.
  const later = await Tabs.open({ ...parts, config: { ...parts.config, tab: { ...parts.config.tab, contract: `C${"B".repeat(55)}` } } });
  clock.jump(HOUR + 2000);
  await later.tend();
  expect(ledger.sent).toEqual([]);
  await tabs.tend();
  expect(ledger.sent[0]).toMatchObject({ call: "close", voucher: { more: stroops.toString() } });
  expect((await tabs.look(id)).state).toBe("closed");
  await later.stop();
});

test("a node or a ledger that is away only costs time", async () => {
  const { wallet, id } = payer();
  await wallet.buy(shop().text, DOLLAR, PRICE);
  ledger.down = true;
  // The provider knows this tab, so it goes on without the ledger for a while.
  await wallet.buy(shop().text, DOLLAR, PRICE);
  await tabs.tend();
  ledger.down = false;
  ledger.silent = true;
  await expect(wallet.finish()).rejects.toThrow(/no answer/);
  ledger.silent = false;
  // The ledger has done it all the same, and a second try finds that out instead of paying again.
  await tabs.tend();
  expect(await tabs.look(id)).toMatchObject({ state: "closed" });
  expect(ledger.sent).toHaveLength(1);
  expect((await tabs.look(id)).tx).toMatch(/^[0-9a-f]{64}$/);
});

test("nobody else can say goodbye for the payer", async () => {
  const { wallet, key, id } = payer();
  const { stroops } = await wallet.buy(shop().text, DOLLAR, PRICE);
  const goodbye = { spent: stroops.toString(), count: 1, more: "0", hash: NOTHING };
  const refused = async (v: Voucher): Promise<void> => {
    await expect(tabs.close(id, v)).rejects.toBeInstanceOf(Refusal);
  };
  await refused(sign({ ...key, secret: newTabSecret() }, goodbye));
  await refused(sign(key, { ...goodbye, more: "1" }));
  // Less than what was bought would cheat us, and more than there is cannot be paid.
  await refused(sign(key, { ...goodbye, spent: "0", count: 0 }));
  await refused(sign(key, { ...goodbye, spent: String(3n * DOLLAR) }));
  expect((await tabs.look(id)).state).toBe("open");
  await wallet.finish();
});
