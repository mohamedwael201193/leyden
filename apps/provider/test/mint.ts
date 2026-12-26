// A small ecash mint that signs and checks for real, so wrong coins would be noticed.
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { hashToCurve, split } from "../src/ecash.ts";
import { writeInvoice } from "./invoice.ts";

const Point = secp256k1.Point;
const FEE_PPK = 100;
/** The mint has a Lightning node of its own, which signs its invoices. */
export const MINT_KEY = randomBytes(32);
interface Input {
  amount: number;
  secret: string;
  C: string;
}
interface Output {
  amount: number;
  id: string;
  B_: string;
}
interface Order {
  sats: number;
  reserve: number;
  state: "UNPAID" | "PENDING" | "PAID";
  coins: Input[];
  outputs: Output[];
  change: object[] | null;
}

export class Mint {
  url = "";
  readonly bills = new Map<string, string>();
  readonly spent = new Set<string>();
  readonly orders = new Map<string, Order>();
  /** Coins of a payment that is on its way. */
  readonly #busy = new Set<string>();
  /** Everything ever signed, for whoever lost the answer. */
  readonly #signed = new Map<string, object>();
  readonly #keys = new Map(split(2 ** 21 - 1).map((a) => [a, BigInt(`0x${randomBytes(31).toString("hex")}`) + 1n]));
  /** What the Lightning side does with a payment. */
  outcome: "PAID" | "UNPAID" | "PENDING" = "PAID";
  /** What the shop gives out for its money. */
  secret: string | null = null;
  /** What the mint asks for, and what the network really costs. */
  price = { sats: 2000, reserve: 20, cost: 5 };
  readonly melts: string[] = [];
  /** Does the work, but the answer to this path never arrives. */
  loses: string | null = null;
  /** Is slow with this path: the caller hears nothing or an error, and the work is done only at `catchUp`. */
  slow: { path: string; answers: boolean } | null = null;
  readonly #waiting: (() => void)[] = [];
  #server: Server | null = null;
  #count = 0;

  static async start(): Promise<Mint> {
    const mint = new Mint();
    const server = createServer((req, res) => {
      let text = "";
      req.on("data", (c: Buffer) => (text += c.toString()));
      req.on("end", () => {
        const path = req.url ?? "";
        if (mint.slow?.path === path) {
          // Either the line is cut now and the work comes later, or both come later.
          if (!mint.slow.answers) res.destroy();
          mint.#waiting.push(work);
          mint.slow = null;
        } else work();
      });
      const work = (): void => {
        const path = req.url ?? "";
        try {
          const answer = JSON.stringify(mint.answer(path, JSON.parse(text || "{}") as Record<string, never>));
          if (mint.loses === path) {
            mint.loses = null;
            res.destroy();
          } else res.end(answer);
        } catch (e) {
          res.statusCode = 400;
          res.end(String(e));
        }
      };
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    mint.#server = server;
    mint.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return mint;
  }

  stop(): void {
    this.#server?.closeAllConnections();
    this.#server?.close();
  }

  get behind(): number {
    return this.#waiting.length;
  }
  /** The slow mint gets to the work that was left. */
  catchUp(): void {
    for (const work of this.#waiting.splice(0)) work();
  }

  /** The Lightning side comes to an end for a payment that was on its way. */
  finish(quote: string, outcome: "PAID" | "UNPAID"): void {
    const order = this.orders.get(quote);
    if (order?.state !== "PENDING") throw new Error("nothing on its way");
    for (const c of order.coins) this.#busy.delete(c.secret);
    order.state = outcome;
    if (outcome === "PAID") this.#pay(order);
  }

  #key(amount: number): bigint {
    const key = this.#keys.get(amount);
    if (key === undefined) throw new Error("no such key");
    return key;
  }

  #sign(outs: Output[]): object[] {
    return outs.map((o) => {
      const signature = { amount: o.amount, id: "set", C_: Point.fromHex(o.B_).multiply(this.#key(o.amount)).toHex(true) };
      this.#signed.set(o.B_, signature);
      return signature;
    });
  }

  /** What the coins are worth after the mint's own fee. */
  #check(inputs: Input[]): number {
    for (const p of inputs) {
      const good = hashToCurve(new TextEncoder().encode(p.secret)).multiply(this.#key(p.amount)).toHex(true) === p.C;
      if (!good || this.spent.has(p.secret) || this.#busy.has(p.secret)) throw new Error("bad, busy or spent coin");
    }
    return inputs.reduce((n, p) => n + p.amount, 0) - Math.ceil((inputs.length * FEE_PPK) / 1000);
  }

  #pay(order: Order): void {
    const paid = this.#check(order.coins);
    for (const p of order.coins) this.spent.add(p.secret);
    // What the network did not cost comes back on the empty outputs.
    const back = split(paid - order.sats - this.price.cost);
    order.change = this.#sign(back.map((amount, i) => ({ ...(order.outputs[i] as Output), amount })));
  }

  #tell = (o: Order): object => ({ state: o.state, payment_preimage: o.state === "PAID" ? this.secret : null, change: o.change });

  answer(path: string, body: Record<string, never>): unknown {
    const { inputs, outputs, Ys, quote, amount } = body as unknown as { inputs: Input[]; outputs: Output[]; Ys: string[]; quote: string; amount: number };
    const total = (outs: Output[]): number => outs.reduce((n, o) => n + o.amount, 0);
    if (path === "/v1/keysets") return { keysets: [{ id: "set", unit: "sat", active: true, input_fee_ppk: FEE_PPK }] };
    if (path === "/v1/keys/set") {
      return { keysets: [{ id: "set", keys: Object.fromEntries([...this.#keys].map(([a, k]) => [a, Point.BASE.multiply(k).toHex(true)])) }] };
    }
    if (path === "/v1/mint/quote/bolt11") {
      const id = `bill-${String(++this.#count)}`;
      this.bills.set(id, "UNPAID");
      return { quote: id, request: writeInvoice({ msat: BigInt(amount) * 1000n, createdAt: Math.floor(Date.now() / 1000), key: MINT_KEY }) };
    }
    if (path.startsWith("/v1/mint/quote/bolt11/")) return { state: this.bills.get(path.slice(22)) };
    if (path === "/v1/mint/bolt11") {
      if (this.bills.get(quote) !== "PAID") throw new Error("not paid");
      this.bills.set(quote, "ISSUED");
      return { signatures: this.#sign(outputs) };
    }
    if (path === "/v1/melt/quote/bolt11") {
      const id = `melt-${String(++this.#count)}`;
      this.orders.set(id, { sats: this.price.sats, reserve: this.price.reserve, state: "UNPAID", coins: [], outputs: [], change: null });
      return { quote: id, amount: this.price.sats, fee_reserve: this.price.reserve };
    }
    if (path.startsWith("/v1/melt/quote/bolt11/")) return this.#tell(this.orders.get(path.slice(22)) as Order);
    if (path === "/v1/swap") {
      if (this.#check(inputs) !== total(outputs)) throw new Error("the sums differ");
      for (const p of inputs) this.spent.add(p.secret);
      return { signatures: this.#sign(outputs) };
    }
    if (path === "/v1/restore") {
      const known = outputs.filter((o) => this.#signed.has(o.B_));
      return { outputs: known, signatures: known.map((o) => this.#signed.get(o.B_)) };
    }
    if (path === "/v1/checkstate") {
      const names = (of: Set<string>): Set<string> => new Set([...of].map((s) => hashToCurve(new TextEncoder().encode(s)).toHex(true)));
      const [spent, busy] = [names(this.spent), names(this.#busy)];
      return { states: Ys.map((Y) => ({ state: spent.has(Y) ? "SPENT" : busy.has(Y) ? "PENDING" : "UNSPENT" })) };
    }
    if (path === "/v1/melt/bolt11") {
      this.melts.push(quote);
      const order = this.orders.get(quote);
      if (order?.state !== "UNPAID") throw new Error("this order is used");
      if (this.#check(inputs) < order.sats + order.reserve) throw new Error("not enough for the payment");
      if (this.outcome === "UNPAID") return this.#tell(order);
      Object.assign(order, { coins: inputs, outputs, state: this.outcome });
      if (this.outcome === "PAID") this.#pay(order);
      else for (const c of inputs) this.#busy.add(c.secret);
      return this.#tell(order);
    }
    throw new Error(`unknown path ${path}`);
  }
}
