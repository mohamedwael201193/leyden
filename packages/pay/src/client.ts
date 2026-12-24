// The provider's HTTP interface, checked on arrival.
import type { z } from "zod";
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

export class ProviderError extends Error {
  readonly code: ErrorCode | "unreachable" | "bad_answer";
  readonly status: number;
  constructor(code: ErrorCode | "unreachable" | "bad_answer", message: string, status = 0) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = status;
  }
}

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

  /** Yields the payment each time it changes and ends when it is finished. Reconnects by itself. */
  async *follow(hash: string, signal?: AbortSignal): AsyncGenerator<Payment> {
    let last = "";
    for (let wait = 500; !signal?.aborted; wait = Math.min(wait * 2, 10_000)) {
      const answer = await fetch(`${this.#base}/api/payments/${hash}/stream`, {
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
            const payment = PaymentSchema.parse(JSON.parse(text));
            yield payment;
            if (isFinal(payment.state)) return;
          }
        } catch (e) {
          // A dropped line is normal. An unreadable payment is not.
          if (e instanceof SyntaxError || (e instanceof Error && e.name === "ZodError")) {
            throw new ProviderError("bad_answer", "The provider gave an answer that we cannot read.");
          }
        }
      }
      await new Promise((done) => setTimeout(done, wait));
    }
  }

  async #ask<T>(schema: z.ZodType<T>, path: string, body?: unknown): Promise<T> {
    const answer = await fetch(this.#base + path, {
      signal: AbortSignal.timeout(30_000),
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
