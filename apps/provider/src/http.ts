import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import {
  checkLook,
  isFinal,
  isReceiptFinal,
  PayRequestSchema,
  QuoteRequestSchema,
  ReceiveRequestSchema,
  ShopRequestSchema,
  TabBuyRequestSchema,
  TabCloseRequestSchema,
  TabLookRequestSchema,
  TabPriceRequestSchema,
} from "@leyden/pay";
import type { ErrorCode, Payment } from "@leyden/pay";
import Fastify from "fastify";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { once } from "node:events";
import { Readable } from "node:stream";
import { z } from "zod";
import type { Config } from "./config.ts";
import { turnedAway } from "./engine.ts";
import type { Engine } from "./engine.ts";
import { receiptView } from "./inbound.ts";
import type { Receiver } from "./inbound.ts";
import { readStatus } from "./health.ts";
import type { HealthDesk } from "./health.ts";
import type { House } from "./house.ts";
import type { PriceDesk } from "./price.ts";
import { LINES, SATS } from "./richard.ts";
import type { Richard } from "./richard.ts";
import { makeQuote } from "./quotes.ts";
import type { Customer } from "./customer.ts";
import type { QuoteParts } from "./quotes.ts";
import type { Shop } from "./shop.ts";
import type { Tabs } from "./tabs.ts";
import type { PaymentRow, QuoteRow, Store } from "./store.ts";
import { reasonOf, Refusal } from "./tools.ts";
import type { Clock, Log } from "./tools.ts";

export interface HttpParts extends QuoteParts {
  config: Config;
  store: Store;
  engine: Engine;
  receiver: Receiver;
  health: HealthDesk;
  prices: PriceDesk;
  shop: Shop;
  /** The demo customer, only on the test network. */
  customer: Pick<Customer, "maxStroops" | "sats" | "pay"> | null;
  /** Pays small invoices for visitors, where it is switched on. */
  house: Pick<House, "payer" | "maxSats" | "left" | "pay"> | null;
  /** Many small purchases with two transactions, where it is switched on. */
  tabs: Tabs | null;
  /** The demo shop that sells single lines, only on the test network. */
  richard: Richard | null;
  clock: Clock;
  log: Log;
}

const STATUS: Partial<Record<ErrorCode, number>> = {
  not_ready: 503,
  price_disagrees: 503,
  server_error: 503,
  not_found: 404,
  too_many_requests: 429,
};
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const Hash = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/, "must be 32 bytes in hex") });
const Limit = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
/** The ledger may need a moment to show a lock that the app just saw confirmed. */
const LOOKS = 8;
const LOOK_MS = 700;
const STREAM_LOOK_MS = 5000;
/** A quote that never became a lock is looked at rarely. */
const IDLE_LOOK_MS = 30_000;
/** The app opens a new stream by itself, so a long one can end and free its place. */
const STREAM_LIFE_MS = 600_000;
const MAX_STREAMS = 400;
const MAX_STREAMS_PER_ADDRESS = 12;

const perMinute = (max: number) => ({ config: { rateLimit: { max, timeWindow: 60_000 } } });

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const seen = schema.safeParse(input);
  if (seen.success) return seen.data;
  const issue = seen.error.issues[0];
  const where = issue?.path.join(".") ?? "";
  throw new Refusal("bad_request", `The request is not complete${where ? `: ${where} ${issue?.message ?? ""}` : ""}.`);
}

export function paymentView(row: PaymentRow): Payment {
  const { hash, state, sats, stroops, payer, memo, createdAt, updatedAt, steps, error } = row;
  return { hash, state, sats, stroops, payer, memo, createdAt, updatedAt, steps, error };
}

function quotedView(quote: QuoteRow): Payment {
  const { hash, sats, stroops, memo, createdAt } = quote;
  return { hash, state: "quoted", sats, stroops, payer: null, memo, createdAt, updatedAt: createdAt, steps: [], error: null };
}

export async function buildHttp(parts: HttpParts): Promise<FastifyInstance> {
  const { config, store, engine, clock, log } = parts;
  const app = Fastify({
    // Believe the forwarded address only as many steps as we have proxies of our own.
    trustProxy: (_address: string, hop: number) => hop < config.trustProxy,
    bodyLimit: 16_384,
    // Open event streams must not hold up a restart.
    forceCloseConnections: true,
  });

  app.setErrorHandler((error, _request, reply) => {
    const send = (code: ErrorCode, message: string) => reply.status(STATUS[code] ?? 400).send({ error: code, message });
    if (error instanceof Refusal) return send(error.code, error.message);
    const status = error instanceof Error && "statusCode" in error ? Number(error.statusCode) : 500;
    if (status === 429) return send("too_many_requests", "Too many requests from your address. Please try again later.");
    if (status >= 400 && status < 500) return send("bad_request", "The request cannot be read.");
    log("a request failed", { reason: reasonOf(error) });
    return send("server_error", "Something went wrong here. Try again in a moment.");
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: "not_found", message: "There is nothing at this address." }),
  );
  await app.register(cors, {
    origin: (origin, allow) => {
      allow(null, origin !== undefined && (LOCAL.test(origin) || config.origins.includes(origin)));
    },
    methods: ["GET", "POST"],
    exposedHeaders: ["WWW-Authenticate", "Payment-Receipt"],
    maxAge: 600,
  });
  // Somebody who buys from a tab asks four times for each thing, and may buy one every second.
  await app.register(rateLimit, { global: true, max: 900, timeWindow: 60_000 });

  async function find(hash: string): Promise<Payment | null> {
    const row = await store.payment(hash);
    // A quiet rehearsal is not watched any more. Somebody looking at it wakes its worker for a fresh read.
    if (row && !isFinal(row.state)) engine.start(row.hash);
    if (row) return paymentView(row);
    const [quote] = await store.quotesFor(hash);
    return quote ? quotedView(quote) : null;
  }
  const missing = (): Refusal => new Refusal("not_found", "We do not know a payment with this hash.");
  /** After this moment no lock can still arrive for the newest quote of this hash. */
  async function quoteEnd(hash: string): Promise<number> {
    const [quote] = await store.quotesFor(hash);
    return quote ? quote.expiresAt + 120 : 0;
  }

  // Reads one row, so the host only sends visitors to a copy that can reach its database.
  app.get("/healthz", { config: { rateLimit: false } }, async () => {
    await store.note("healthz");
    return { ok: true };
  });

  app.get("/api/status", () => readStatus(config, parts.health, parts.prices, store, parts.customer, parts.house, parts.tabs));

  app.post("/api/quote", perMinute(20), (request) =>
    makeQuote(parts, parse(QuoteRequestSchema, request.body).invoice, false),
  );
  app.post("/api/rehearsal", perMinute(10), (request) =>
    makeQuote(parts, parse(QuoteRequestSchema, request.body).invoice, true),
  );

  app.post("/api/pay", perMinute(30), async (request) => {
    const body = parse(PayRequestSchema, request.body);
    const quote = await store.quote(body.quote);
    if (!quote) throw new Refusal("unknown_quote", "We do not know this quote. Ask for a new one.");
    for (let look = 1; ; look++) {
      const row = await engine.begin(quote, body.payer);
      if (row && turnedAway(row)) {
        throw new Refusal("busy_payer", row.error ?? "You already have an open payment.");
      }
      if (row) return paymentView(row);
      // The search for new locks continues after this answer, so nothing is lost by stopping here.
      if (look === LOOKS) return quotedView(quote);
      await clock.sleep(LOOK_MS);
    }
  });

  app.post("/api/house", { config: { rateLimit: { max: 3, timeWindow: 86_400_000 } } }, async (request) => {
    const { invoice } = parse(QuoteRequestSchema, request.body);
    if (!parts.house) throw new Refusal("not_found", "Nobody pays for visitors here.");
    return paymentView(await parts.house.pay(invoice));
  });

  app.get("/api/payments", async (request) => {
    const { limit } = parse(Limit, request.query);
    return (await store.latest(limit)).map((row) => {
      const view = paymentView(row);
      delete view.payer;
      return view;
    });
  });

  app.get("/api/payments/:hash", async (request) => {
    const payment = await find(parse(Hash, request.params).hash);
    if (!payment) throw missing();
    return payment;
  });

  let streams = 0;
  const streamsFrom = new Map<string, number>();
  /** One view that follows a payment or a receipt until it is finished. The app reconnects by itself. */
  async function follow(
    request: FastifyRequest,
    reply: FastifyReply,
    hash: string,
    changes: Engine["changes"],
    look: () => Promise<{ value: unknown; final: boolean; idle: boolean } | null>,
  ) {
    const address = request.ip;
    if (streams >= MAX_STREAMS || (streamsFrom.get(address) ?? 0) >= MAX_STREAMS_PER_ADDRESS) {
      throw new Refusal("too_many_requests", "Too many open views. Close a few and try again.");
    }
    if (!(await look())) throw missing();
    streams++;
    streamsFrom.set(address, (streamsFrom.get(address) ?? 0) + 1);
    const gone = new AbortController();
    const life = AbortSignal.timeout(STREAM_LIFE_MS);
    reply.raw.once("close", () => {
      gone.abort();
      streams--;
      const left = (streamsFrom.get(address) ?? 1) - 1;
      if (left > 0) streamsFrom.set(address, left);
      else streamsFrom.delete(address);
    });
    async function* events(): AsyncGenerator<string> {
      let last = "";
      while (!gone.signal.aborted && !life.aborted) {
        const seen = await look();
        // Listen before waiting, so a change is not missed. The regular look also covers changes made
        // by another copy of this program.
        const wait = AbortSignal.timeout(seen?.idle ? IDLE_LOOK_MS : STREAM_LOOK_MS);
        const change = once(changes, hash, { signal: AbortSignal.any([gone.signal, life, wait]) });
        change.catch(() => undefined);
        const text = JSON.stringify(seen?.value ?? null);
        yield text === last ? ": still here\n\n" : `data: ${text}\n\n`;
        last = text;
        if (!seen || seen.final) return;
        await change.catch(() => undefined);
      }
    }
    return reply
      .header("content-type", "text/event-stream; charset=utf-8")
      .header("cache-control", "no-cache, no-transform")
      .header("x-accel-buffering", "no")
      .send(Readable.from(events(), { objectMode: false }));
  }

  app.get("/api/payments/:hash/stream", async (request, reply) => {
    const { hash } = parse(Hash, request.params);
    return follow(request, reply, hash, engine.changes, async () => {
      const payment = await find(hash);
      if (!payment) return null;
      const idle = payment.state === "quoted" && clock.now() / 1000 > (await quoteEnd(hash));
      return { value: payment, final: isFinal(payment.state), idle };
    });
  });

  app.post("/api/receive", perMinute(10), (request) => parts.receiver.offer(parse(ReceiveRequestSchema, request.body)));

  // Small purchases come quickly, one after the other.
  const tabs = (): Tabs => {
    if (!parts.tabs) throw new Refusal("not_found", "This provider keeps no tabs.");
    return parts.tabs;
  };
  app.post("/api/tab/price", perMinute(300), (request) => {
    const { tab, invoice } = parse(TabPriceRequestSchema, request.body);
    return tabs().price(tab, invoice);
  });
  app.post("/api/tab/buy", perMinute(300), (request) => {
    const { tab, invoice, voucher } = parse(TabBuyRequestSchema, request.body);
    return tabs().buy(tab, invoice, voucher);
  });
  app.post("/api/tab/look", perMinute(120), (request) => {
    const { tab, at, signature } = parse(TabLookRequestSchema, request.body);
    const place = { networkPassphrase: config.stellar.passphrase, contract: tabs().offer.contract, id: tab };
    // A day, because the clocks of phones are often wrong.
    if (Math.abs(clock.now() / 1000 - at) > 86_400 || !checkLook(place, at, signature)) throw new Refusal("bad_request", "Only the key of this tab may look at it.");
    return tabs().look(tab);
  });
  app.post("/api/tab/close", perMinute(10), (request) => {
    const { tab, voucher } = parse(TabCloseRequestSchema, request.body);
    return tabs().close(tab, voucher);
  });

  app.get("/api/richard", () => ({ lines: parts.richard ? LINES.length : 0, sats: SATS }));
  app.get("/api/richard/:line", perMinute(400), async (request, reply) => {
    if (!parts.richard) throw new Refusal("not_found", "This shop is only open on the test network.");
    const { line } = parse(z.object({ line: z.coerce.number().int() }), request.params);
    const answer = await parts.richard.line(line, request.headers.authorization);
    void reply.header("cache-control", "no-store");
    if (answer.paid) {
      if (answer.receipt !== null) void reply.header("payment-receipt", answer.receipt);
      return answer.body;
    }
    return reply.status(402).header("www-authenticate", answer.ask).send({ type: "https://paymentauth.org/problems/payment-required", title: "Payment Required", status: 402, detail: `This line costs ${String(SATS)} satoshis over Lightning.` });
  });

  async function findReceipt(hash: string) {
    const row = await store.receipt(hash);
    if (row && !isReceiptFinal(row.state)) parts.receiver.start(row.hash);
    return row ? receiptView(row) : null;
  }

  /** The demo customer pays a visitor's code, so receiving can be tried without a second wallet. */
  app.post("/api/demo/pay", { config: { rateLimit: { max: 8, timeWindow: 3_600_000 } } }, async (request) => {
    const { hash } = parse(Hash, request.body);
    const row = await store.receipt(hash);
    if (!row) throw missing();
    if (!parts.customer) throw new Refusal("not_found", "There is no demo customer here.");
    if (row.state !== "invoiced" || row.invoice === "") throw new Refusal("already_used", "This code was already paid or has run out.");
    if (BigInt(row.stroops) > BigInt(parts.customer.maxStroops)) throw new Refusal("too_large", "The demo customer only pays small codes.");
    return { check: await parts.customer.pay(row.invoice, hash) };
  });

  app.get("/api/receive/:hash", async (request) => {
    const receipt = await findReceipt(parse(Hash, request.params).hash);
    if (!receipt) throw missing();
    return receipt;
  });

  app.get("/api/receive/:hash/stream", async (request, reply) => {
    const { hash } = parse(Hash, request.params);
    return follow(request, reply, hash, parts.receiver.changes, async () => {
      const receipt = await findReceipt(hash);
      return receipt ? { value: receipt, final: isReceiptFinal(receipt.state), idle: false } : null;
    });
  });

  app.post("/api/shop/invoice", perMinute(60), (request) => parts.shop.invoice(parse(ShopRequestSchema, request.body)));
  app.get("/api/shop/check/:hash", (request) => parts.shop.check(parse(Hash, request.params).hash));

  return app;
}
