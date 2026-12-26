// The provider's HTTP interface, checked on arrival.
import { z } from "zod";
import {
  ErrorSchema,
  isFinal,
  PaymentSchema,
  QuoteSchema,
  ShopCheckSchema,
  ShopInvoiceSchema,
  StatusSchema,
} from "./schemas.ts";
import type { ErrorCode, Payment, Quote, ShopInvoice, ShopRequest, Status } from "./schemas.ts";
import { isReceiptFinal, OfferSchema, ReceiptSchema } from "./receive.ts";
import type { Offer, Receipt, ReceiveRequest } from "./receive.ts";
import { PurchaseSchema, TabPriceSchema, TabViewSchema } from "./tab-wire.ts";
import type { Purchase, TabPrice, TabView, Voucher } from "./tab-wire.ts";

export class ProviderError extends Error {
  readonly code: ErrorCode | "unreachable" | "bad_answer" | "old_bill";
  readonly status: number;
  constructor(code: ErrorCode | "unreachable" | "bad_answer" | "old_bill", message: string, status = 0) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Whether the provider itself has said no. It does that before it pays anything. Every other error, also one from a gateway
 * in front of it, says nothing about what has happened behind it.
 */
export const isRefusal = (e: unknown): e is ProviderError => e instanceof ProviderError && e.status > 0 && e.code !== "server_error" && e.code !== "bad_answer";

async function readError(answer: Response): Promise<ProviderError> {
  const parsed = ErrorSchema.safeParse(await answer.json().catch(() => null));
  if (parsed.success) return new ProviderError(parsed.data.error, parsed.data.message, answer.status);
  return new ProviderError("bad_answer", "The provider gave an answer that we cannot read.", answer.status);
}

const unreachable = (): ProviderError => new ProviderError("unreachable", "The provider does not answer right now.");

/** Splits a stream of server-sent events into the text of their data fields. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let held = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      held += decoder.decode(value, { stream: true });
      const blocks = held.split(/\r?\n\r?\n/);
      held = blocks.pop() ?? "";
      for (const block of blocks) {
        const data = block
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trimStart());
        if (data.length > 0) yield data.join("\n");
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

export class ProviderClient {
  readonly #base: string;
  constructor(baseUrl: string) {
    this.#base = baseUrl.replace(/\/+$/, "");
  }

  status(): Promise<Status> {
    return this.#ask(StatusSchema, "/api/status");
  }
  quote(invoice: string): Promise<Quote> {
    return this.#ask(QuoteSchema, "/api/quote", { invoice });
  }
  /** A quote that the provider ignores on purpose, to try the refund. */
  rehearsal(invoice: string): Promise<Quote> {
    return this.#ask(QuoteSchema, "/api/rehearsal", { invoice });
  }
  /** Tells the provider that the lock is on the ledger. Safe to repeat. */
  pay(quote: string, payer: string): Promise<Payment> {
    return this.#ask(PaymentSchema, "/api/pay", { quote, payer });
  }
  payment(hash: string): Promise<Payment> {
    return this.#ask(PaymentSchema, `/api/payments/${hash}`);
  }
  latest(limit = 20): Promise<Payment[]> {
    return this.#ask(PaymentSchema.array(), `/api/payments?limit=${limit}`);
  }
  shopInvoice(request: ShopRequest): Promise<ShopInvoice> {
    return this.#ask(ShopInvoiceSchema, "/api/shop/invoice", request);
  }
  /** Asks the shop's own wallet, not the provider, whether the money arrived. */
  async shopIsPaid(check: string): Promise<boolean> {
    const answer = await fetch(check, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
    if (!answer?.ok) throw new ProviderError("unreachable", "The shop's wallet does not answer right now.");
    return ShopCheckSchema.parse(await answer.json()).state !== "UNPAID";
  }

  /** Asks for a Lightning invoice that pays the receiver in dollars. Only the secret's hash is sent. */
  receive(request: ReceiveRequest): Promise<Offer> {
    return this.#ask(OfferSchema, "/api/receive", request);
  }
  /** Asks the provider to pay a small invoice for a visitor, with dollars of its own that go through the same jar. */
  onTheHouse(invoice: string): Promise<Payment> {
    return this.#ask(PaymentSchema, "/api/house", { invoice });
  }
  /** On a test network: asks the demo customer to pay this code. Returns where its own wallet service tells how it went. */
  async demoPay(hash: string): Promise<string> {
    return (await this.#ask(z.object({ check: z.url() }), "/api/demo/pay", { hash })).check;
  }
  /** What an invoice costs on a tab. */
  tabPrice(request: { tab: string; invoice: string }): Promise<TabPrice> {
    return this.#ask(TabPriceSchema, "/api/tab/price", request);
  }
  /** Hands over a voucher. The provider pays the invoice and answers with the shop's secret. */
  tabBuy(request: { tab: string; invoice: string; voucher: Voucher }): Promise<Purchase> {
    return this.#ask(PurchaseSchema, "/api/tab/buy", request, 75_000);
  }
  tabLook(request: { tab: string; at: number; signature: string }): Promise<TabView> {
    return this.#ask(TabViewSchema, "/api/tab/look", request);
  }
  tabClose(request: { tab: string; voucher: Voucher }): Promise<TabView> {
    return this.#ask(TabViewSchema, "/api/tab/close", request, 75_000);
  }
  receipt(hash: string): Promise<Receipt> {
    return this.#ask(ReceiptSchema, `/api/receive/${hash}`);
  }

  /** Yields the payment each time it changes and ends when it is finished. Reconnects by itself. */
  follow(hash: string, signal?: AbortSignal): AsyncGenerator<Payment> {
    return this.#follow(`/api/payments/${hash}/stream`, PaymentSchema, (p) => isFinal(p.state), signal);
  }

  /** The same for a receipt. */
  followReceipt(hash: string, signal?: AbortSignal): AsyncGenerator<Receipt> {
    return this.#follow(`/api/receive/${hash}/stream`, ReceiptSchema, (r) => isReceiptFinal(r.state), signal);
  }

  async *#follow<T>(path: string, schema: z.ZodType<T>, done: (value: T) => boolean, signal?: AbortSignal): AsyncGenerator<T> {
    let last = "";
    for (let wait = 500; !signal?.aborted; wait = Math.min(wait * 2, 10_000)) {
      const answer = await fetch(this.#base + path, {
        headers: { accept: "text/event-stream" },
        ...(signal ? { signal } : {}),
      }).catch(() => null);
      if (answer?.status === 404) throw await readError(answer);
      if (answer?.ok && answer.body) {
        try {
          for await (const text of readEvents(answer.body)) {
            wait = 500;
            if (text === last) continue;
            last = text;
            const value = schema.parse(JSON.parse(text));
            yield value;
            if (done(value)) return;
          }
        } catch (e) {
          // A dropped line is normal. An unreadable answer is not.
          if (e instanceof SyntaxError || (e instanceof Error && e.name === "ZodError")) {
            throw new ProviderError("bad_answer", "The provider gave an answer that we cannot read.");
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  async #ask<T>(schema: z.ZodType<T>, path: string, body?: unknown, patience = 30_000): Promise<T> {
    const answer = await fetch(this.#base + path, {
      signal: AbortSignal.timeout(patience),
      ...(body === undefined
        ? {}
        : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    }).catch(() => null);
    if (!answer) throw unreachable();
    if (!answer.ok) throw await readError(answer);
    const parsed = schema.safeParse(await answer.json().catch(() => null));
    if (!parsed.success) {
      throw new ProviderError("bad_answer", "The provider gave an answer that we cannot read.", answer.status);
    }
    return parsed.data;
  }
}
