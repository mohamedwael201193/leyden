// The demo shop has two wallets of other people, and one that is busy must not close the shop.
import { ShopInvoiceSchema } from "@leyden/pay";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Config } from "../src/config.ts";
import { Shop } from "../src/shop.ts";
import { writeInvoice } from "./invoice.ts";

const now = Math.floor(Date.now() / 1000);
let down: Set<string>;
let asked: string[];
/** What the address writes on its invoices. */
let times: number;

beforeEach(() => {
  [down, asked, times] = [new Set(), [], 1];
  vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    asked.push(url.host);
    if (down.has(url.host)) return Promise.resolve(Response.json({ detail: "Rate limit exceeded." }, { status: 429 }));
    if (url.host === "mint.example") {
      const { amount } = JSON.parse(init?.body as string) as { amount: number };
      return Promise.resolve(Response.json({ quote: "abcdefgh", request: writeInvoice({ createdAt: now, msat: BigInt(amount) * 1000n }) }));
    }
    if (url.pathname.startsWith("/.well-known")) {
      return Promise.resolve(Response.json({ tag: "payRequest", callback: "https://address.example/pay", minSendable: 1000, maxSendable: 1_000_000_000, metadata: '[["text/plain","a till"]]' }));
    }
    const msat = BigInt(url.searchParams.get("amount") ?? "0") * BigInt(times);
    return Promise.resolve(Response.json({ pr: writeInvoice({ createdAt: now, msat }), verify: "https://address.example/verify/1" }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const open = (address: string | null = "till@address.example"): Shop => {
  const config = { shop: { mintUrl: "https://mint.example", address, note: "Demo shop" }, lightning: { invoiceNetwork: "signet" }, limits: { minStroops: 100_000, maxStroops: 250_000_000 }, publicUrl: "" };
  return new Shop(config as unknown as Pick<Config, "shop" | "lightning" | "publicUrl" | "limits">, { current: () => Promise.resolve({ usdPerBtc: "50000.00", sources: [], at: now }) }, () => undefined);
};

test("the mint makes the invoice of a coffee, and the address the many small ones", async () => {
  const shop = open();
  expect(ShopInvoiceSchema.parse(await shop.invoice({ stroops: "15000000", item: "espresso" })).wallet).toBe("mint.example");
  expect((await shop.bill(20, "a line", true)).wallet).toBe("address.example");
  // Where the address is asks once, and then only for invoices.
  asked = [];
  await shop.bill(20, "a line", true);
  expect(asked).toEqual(["address.example"]);
});

test("each one steps in for the other, and only without both the shop is closed", async () => {
  const shop = open();
  down.add("mint.example");
  expect(await shop.bill(3000, "An espresso")).toMatchObject({ wallet: "address.example", check: "https://address.example/verify/1" });
  down = new Set(["address.example"]);
  expect((await shop.bill(20, "a line", true)).wallet).toBe("mint.example");
  down.add("mint.example");
  await expect(shop.bill(20, "a line", true)).rejects.toThrow(/does not answer right now/);
  await expect(open(null).bill(20, "a line", true)).rejects.toThrow(/does not answer right now/);
});

test("an invoice over another amount is not shown to anybody", async () => {
  times = 2;
  expect((await open().bill(20, "a line", true)).wallet).toBe("mint.example");
});
