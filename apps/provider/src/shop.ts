// The demo shop: a wallet that has nothing to do with the provider makes the invoice. There are two such wallets, and each one
// steps in when the other does not answer: a public mint, and the Lightning address of the test network's own faucet.
import { decodeInvoice, invoiceFrom, openAddress, readCode } from "@leyden/pay";
import type { PayTarget, ShopInvoice, ShopRequest } from "@leyden/pay";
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

  /** An invoice of any size. For many small ones, `quick` asks the address first: the mint only makes about twenty a minute. */
  async bill(sats: number, note: string, quick = false): Promise<ShopInvoice> {
    const node = this.#node;
    const mint = (): Promise<ShopInvoice> => this.#fromMint(sats, note);
    const address = (): Promise<ShopInvoice> => this.#fromAddress(sats);
    for (const ask of node ? [() => this.#fromNode(node, sats, note)] : quick ? [address, mint] : [mint, address]) {
      try {
        const made = await ask();
        const read = decodeInvoice(made.invoice);
        if (read.msat === BigInt(sats) * 1000n && read.network === this.#config.lightning.invoiceNetwork) return made;
        throw new Error("the shop's wallet answered with a different invoice");
      } catch (e) {
        this.#log("a wallet of the shop made no invoice", { reason: reasonOf(e) });
      }
    }
    throw new Refusal("not_ready", "The shop's wallet does not answer right now.");
  }

  /** Passes on what the regtest shop's own node says, without the secret. */
  async check(hash: string): Promise<{ state: "PAID" | "UNPAID" }> {
    if (!this.#node) throw new Refusal("not_found", "The shop has its own address for this question.");
    const { status } = await this.#node.payment(hash);
    return { state: status === "succeeded" ? "PAID" : "UNPAID" };
  }

  #place: PayTarget | null = null;
  async #fromAddress(sats: number): Promise<ShopInvoice> {
    const { address } = this.#config.shop;
    const code = address === null ? null : readCode(address);
    if (!code || code.kind === "invoice") throw new Error("there is no address");
    try {
      this.#place ??= await openAddress(code);
      const { invoice, verify } = await invoiceFrom(this.#place, BigInt(sats) * 1000n);
      if (verify === null) throw new Error("this address does not say whether an invoice is paid");
      return { invoice: invoice.text, check: verify, wallet: new URL(verify).host };
    } catch (e) {
      this.#place = null;
      throw e;
    }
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
