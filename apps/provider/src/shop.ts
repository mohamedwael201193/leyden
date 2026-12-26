// The demo shop: a wallet that has nothing to do with the provider makes the invoice.
import { decodeInvoice } from "@leyden/pay";
import type { ShopInvoice, ShopRequest } from "@leyden/pay";
import { z } from "zod";
import type { Config } from "./config.ts";
import { NodeDoor } from "./node.ts";
import { toSats } from "./price.ts";
import type { PriceDesk } from "./price.ts";
import type { Customer } from "./customer.ts";
import { reasonOf, Refusal } from "./tools.ts";
import type { Log } from "./tools.ts";

const MintQuote = z.object({ quote: z.string().regex(/^[\w-]{1,128}$/), request: z.string() });
const EXPIRY_SECONDS = 3600;
const MENU = { flat_whites: "Two flat whites", espresso: "An espresso" } as const;

export class Shop {
  readonly #config: Pick<Config, "shop" | "lightning" | "publicUrl" | "limits">;
  readonly #prices: Pick<PriceDesk, "current">;
  readonly #log: Log;
  /** Set only on a local regtest network, where no public wallet exists. */
  readonly #node: NodeDoor | null;
  readonly #customer: Pick<Customer, "addBill"> | null;

  constructor(config: Pick<Config, "shop" | "lightning" | "publicUrl" | "limits">, prices: Pick<PriceDesk, "current">, log: Log, customer: Pick<Customer, "addBill"> | null = null) {
    this.#customer = customer;
    this.#config = config;
    this.#prices = prices;
    this.#log = log;
    const { nodeUrl, nodeToken } = config.shop;
    this.#node = nodeUrl !== undefined && nodeToken !== undefined ? new NodeDoor(nodeUrl, nodeToken) : null;
  }

  async invoice(request: ShopRequest): Promise<ShopInvoice> {
    const { limits } = this.#config;
    const { usdPerBtc } = await this.#prices.current();
    const [least, most] = [toSats(BigInt(limits.minStroops), usdPerBtc), toSats(BigInt(limits.maxStroops), usdPerBtc)];
    const sats = "sats" in request ? BigInt(request.sats) : toSats(BigInt(request.stroops), usdPerBtc);
    if (sats < least || sats < 1n) throw new Refusal("too_small", "The amount is too small for a payment.");
    if (sats > most) throw new Refusal("too_large", "The amount is too large for a payment.");
    return this.bill(Number(sats), "item" in request && request.item ? MENU[request.item] : this.#config.shop.note);
  }

  /** An invoice of any size, for something with a price of its own. */
  async bill(sats: number, note: string): Promise<ShopInvoice> {
    let made: ShopInvoice;
    try {
      made = this.#node ? await this.#fromNode(this.#node, sats, note) : await this.#fromMint(sats, note);
      const read = decodeInvoice(made.invoice);
      if (read.msat !== BigInt(sats) * 1000n || read.network !== this.#config.lightning.invoiceNetwork) {
        throw new Error("the shop's wallet answered with a different invoice");
      }
    } catch (e) {
      this.#log("the shop's wallet made no invoice", { reason: reasonOf(e) });
      throw new Refusal("not_ready", "The shop's wallet does not answer right now.");
    }
    return made;
  }

  /** Passes on what the regtest shop's own node says, without the secret. */
  async check(hash: string): Promise<{ state: "PAID" | "UNPAID" }> {
    if (!this.#node) throw new Refusal("not_found", "The shop has its own address for this question.");
    const { status } = await this.#node.payment(hash);
    return { state: status === "succeeded" ? "PAID" : "UNPAID" };
  }

  async #fromMint(sats: number, note: string): Promise<ShopInvoice> {
    const url = `${this.#config.shop.mintUrl}/v1/mint/quote/bolt11`;
    const answer = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: sats, unit: "sat", description: note }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!answer.ok) throw new Error(`the mint answered ${answer.status}`);
    const { quote, request } = MintQuote.parse(await answer.json());
    await this.#customer?.addBill(quote, sats);
    return { invoice: request, check: `${url}/${quote}`, wallet: new URL(url).host };
  }

  async #fromNode(node: NodeDoor, sats: number, note: string): Promise<ShopInvoice> {
    const invoice = await node.invoice(sats * 1000, note, EXPIRY_SECONDS);
    const { hash } = decodeInvoice(invoice);
    return { invoice, check: `${this.#config.publicUrl}/api/shop/check/${hash}`, wallet: "local shop" };
  }
}
