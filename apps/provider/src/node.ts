// The Lightning node's local HTTP door.
import { z } from "zod";

const Info = z.object({
  node_id: z.string(),
  running: z.boolean(),
  height: z.number().int(),
  synced_at: z.number().int().nullable(),
  can_send_msat: z.number().int().nonnegative(),
  channels: z.array(z.object({ usable: z.boolean(), can_receive_msat: z.number().int().nonnegative().optional() })),
});
export type NodeInfo = z.infer<typeof Info>;

const Outcome = z.object({
  // "held" only ever appears for an incoming payment, which this side never sends.
  status: z.enum(["none", "pending", "held", "succeeded", "failed"]),
  secret: z.string().regex(/^[0-9a-f]{64}$/).nullish(),
  fee_msat: z.number().int().nonnegative().nullish(),
});
export type Outcome = z.infer<typeof Outcome>;

export interface PayOrder {
  invoice: string;
  max_fee_msat: number;
  max_blocks: number;
}

const Incoming = z.object({
  status: z.enum(["none", "pending", "held", "claiming", "succeeded", "failed"]),
  amount_msat: z.number().int().nonnegative().nullish(),
  claim_deadline: z.number().int().nonnegative().nullish(),
  height: z.number().int().nonnegative().nullish(),
});
export type Incoming = z.infer<typeof Incoming>;

export interface HoldOrder {
  hash: string;
  msat: number;
  note: string;
  expiry: number;
  final_blocks: number;
}

/** The receiving side: invoices for a hash that somebody else chose, held until the secret is known. */
export interface HoldNode {
  info(): Promise<NodeInfo>;
  hold(order: HoldOrder): Promise<string>;
  incoming(hash: string): Promise<Incoming>;
  /** Takes a held payment with its secret. Safe to repeat. */
  take(secret: string): Promise<Incoming>;
  /** Sends a held payment back to its payer. Safe to repeat. */
  release(hash: string): Promise<Incoming>;
}

export interface LightningNode {
  info(): Promise<NodeInfo>;
  /** Asks the node to pay. Asking again for the same invoice never pays twice. */
  pay(order: PayOrder): Promise<Outcome | "refused">;
  payment(hash: string): Promise<Outcome>;
}

export class NodeDoor implements LightningNode, HoldNode {
  readonly #url: string;
  readonly #token: string;
  constructor(url: string, token: string) {
    this.#url = url;
    this.#token = token;
  }

  async info(): Promise<NodeInfo> {
    return Info.parse(await this.#ask("/info", 5000));
  }

  /**
   * "refused" is only status 400: the node could not read the request and never tried to pay.
   * Every other trouble throws, because the payment may be on its way.
   */
  async pay(order: PayOrder): Promise<Outcome | "refused"> {
    const answer = await this.#send("/pay", 30_000, order);
    if (answer.status === 400) return "refused";
    return Outcome.parse(await this.#read("/pay", answer));
  }

  async payment(hash: string): Promise<Outcome> {
    return Outcome.parse(await this.#ask(`/payment/${hash}`, 5000));
  }

  async hold(order: HoldOrder): Promise<string> {
    return z.object({ invoice: z.string() }).parse(await this.#ask("/hold", 10_000, order)).invoice;
  }

  async incoming(hash: string): Promise<Incoming> {
    return Incoming.parse(await this.#ask(`/payment/${hash}`, 5000));
  }

  async take(secret: string): Promise<Incoming> {
    return Incoming.parse(await this.#ask("/claim", 10_000, { secret }));
  }

  async release(hash: string): Promise<Incoming> {
    return Incoming.parse(await this.#ask(`/fail/${hash}`, 10_000, {}));
  }

  async invoice(msat: number, note: string, expiry: number): Promise<string> {
    return z.object({ invoice: z.string() }).parse(await this.#ask("/invoice", 10_000, { msat, note, expiry })).invoice;
  }

  async #ask(path: string, timeout: number, body?: unknown): Promise<unknown> {
    return this.#read(path, await this.#send(path, timeout, body));
  }

  #send(path: string, timeout: number, body?: unknown): Promise<Response> {
    return fetch(this.#url + path, {
      signal: AbortSignal.timeout(timeout),
      method: body === undefined ? "GET" : "POST",
      headers: { authorization: `Bearer ${this.#token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async #read(path: string, answer: Response): Promise<unknown> {
    const name = path.split("/")[1] ?? "";
    if (!answer.ok) throw new Error(`the Lightning node answered ${answer.status} to ${name}`);
    return answer.json();
  }
}
