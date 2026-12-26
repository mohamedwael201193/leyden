import { expect, test } from "vitest";
import { askMarket, ProviderError, worthAsking } from "../src/index.ts";
import type { Invoice, Listed, Quote } from "../src/index.ts";

const G = (c: string): string => `G${c.repeat(55)}`;
const listed = (c: string, more: Partial<Listed> = {}): Listed => ({
  address: G(c), url: `https://${c.toLowerCase()}.example`, bond: 50_000_000n, tied: 0n, broken: 0, ...more,
});
const now = Math.floor(Date.now() / 1000);
// 10,000 sats at $50,000 are five dollars.
const invoice = { text: "lntbs1", hash: "ab".repeat(32), msat: 10_000_000n, expiresAt: now + 3600 } as Invoice;
const quote = (c: string, stroops: number, more: Partial<Quote> = {}): Quote => ({
  id: "q", hash: invoice.hash, sats: 10_000, stroops: String(stroops), feeStroops: "0", usdPerBtc: "50000", expiresAt: now + 60,
  acceptSeconds: 120, refundSeconds: 172_800, contract: `C${"A".repeat(55)}`, provider: G(c), token: `C${"B".repeat(55)}`, memo: "", ...more,
});

test("the best honest price comes first, and every other provider has a reason", async () => {
  const answers: Record<string, () => Promise<Quote>> = {
    a: () => Promise.resolve(quote("A", 50_500_000)),
    b: () => Promise.resolve(quote("B", 50_200_000)),
    // Far above the market, for another account, more than its bond carries, silent, resting.
    c: () => Promise.resolve(quote("C", 60_000_000)),
    d: () => Promise.resolve(quote("A", 50_000_000)),
    e: () => Promise.resolve(quote("E", 50_100_000)),
    f: () => new Promise(() => undefined),
    h: () => Promise.reject(new ProviderError("not_ready", "The node rests.")),
  };
  const all = ["A", "B", "C", "D", "F", "H"].map((c) => listed(c)).concat(listed("E", { bond: 14_000_000n }));
  const { bids, others } = await askMarket(all, invoice, 50_000, {
    patience: 50,
    ask: (url) => answers[new URL(url).hostname[0] ?? ""]?.() ?? Promise.reject(new Error("nobody")),
  });
  expect(bids.map((b) => b.provider.address)).toEqual([G("B"), G("A")]);
  expect(Object.fromEntries(others.map((o) => [o.provider.address[1], o.reason]))).toEqual({
    C: "The quote is 20.0% above the market price.",
    D: "It quoted for another account.",
    E: "Its bond is too small for this payment.",
    F: "It did not answer in time.",
    H: "The node rests.",
  });
});

test("only providers with a web address and a free bond are asked, the ones that kept their word first", () => {
  const asked = worthAsking([
    listed("A", { broken: 1 }),
    listed("B", { url: "javascript:alert(1)" }),
    listed("C", { tied: 50_000_000n }),
    listed("D", { bond: 60_000_000n }),
    listed("E", { url: "http://e.example" }),
    listed("F"),
  ]);
  expect(asked.map((p) => p.address)).toEqual([G("D"), G("F"), G("A")]);
  expect(worthAsking(Array.from({ length: 100 }, () => listed("A")))).toHaveLength(12);
  // Nor one inside the payer's own network.
  expect(worthAsking(["https://localhost", "https://192.168.1.1", "https://a.example:8080", "http://127.0.0.1"].map((url) => listed("A", { url })))).toEqual([]);
});

test("twelve large bonds cannot hide everybody else", () => {
  const large = Array.from({ length: 12 }, (_, i) => listed("L", { address: `L${String(i)}`, bond: 900_000_000n }));
  const honest = listed("H");
  const seen = Array.from({ length: 40 }, () => worthAsking([...large, honest]).includes(honest)).filter(Boolean);
  expect(seen.length).toBeGreaterThan(5);
  const asked = worthAsking([...large, honest], () => 0.999);
  expect(new Set(asked).size).toBe(12);
  expect(asked).toContain(honest);
});
