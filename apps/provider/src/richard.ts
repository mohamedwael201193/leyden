// A small shop that sells to people and to programs: Benjamin Franklin's advice about money, one line for a cent. He also gave
// the electrical battery its name, after joining several Leyden jars. It is our own demo shop, and everybody can buy here: every
// line answers "402 Payment Required" with a Lightning invoice, written down the L402 way and the MPP way.
//
// Words: "The Way to Wealth", 1758, from the London edition of 1810 (Project Gutenberg 43855, public domain). Some are
// parts of longer sentences.
import { decodeInvoice, fromToken, toToken } from "@leyden/pay";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Shop } from "./shop.ts";
import type { Database } from "./store.ts";
import { Refusal, seconds } from "./tools.ts";
import type { Clock } from "./tools.ts";

export const LINES = [
  "A word to the wise is enough.",
  "God helps them that help themselves.",
  "Dost thou love life? then do not squander time, for that is the stuff life is made of.",
  "The sleeping fox catches no poultry.",
  "Lost time is never found again; and what we call time enough, always proves little enough.",
  "Drive thy business, let not that drive thee.",
  "Early to bed, and early to rise, makes a man healthy, wealthy, and wise.",
  "He that lives upon hope will die fasting.",
  "There are no gains without pains.",
  "Industry pays debts, while despair increaseth them.",
  "Diligence is the mother of good luck.",
  "One to-day is worth two to-morrows.",
  "Never leave that till to-morrow, which you can do to-day.",
  "The cat in gloves catches no mice.",
  "Constant dropping wears away stones.",
  "Little strokes fell great oaks.",
  "Since thou art not sure of a minute, throw not away an hour.",
  "Three removes are as bad as a fire.",
  "Keep thy shop, and thy shop will keep thee.",
  "If you would have your business done, go; if not, send.",
  "The eye of the master will do more work than both his hands.",
  "Not to oversee workmen, is to leave them your purse open.",
  "If you would have a faithful servant, and one that you like, serve yourself.",
  "A little neglect may breed great mischief.",
  "For want of a nail the shoe was lost; for want of a shoe the horse was lost; and for want of a horse the rider was lost.",
  "A fat kitchen makes a lean will.",
  "If you would be wealthy, think of saving, as well as of getting.",
  "What maintains one vice, would bring up two children.",
  "Many a little makes a mickle.",
  "A small leak will sink a great ship.",
  "Fools make feasts, and wise men eat them.",
  "Buy what thou hast no need of, and ere long thou shalt sell thy necessaries.",
  "At a great pennyworth pause a while.",
  "Always taking out of the meal-tub, and never putting in, soon comes to the bottom.",
  "When the well is dry, they know the worth of water.",
  "If you would know the value of money, go and try to borrow some.",
  "It is easier to suppress the first desire, than to satisfy all that follow it.",
  "Pride breakfasted with Plenty, dined with Poverty and supped with Infamy.",
  "It is hard for an empty bag to stand upright.",
  "Creditors have better memories than debtors.",
  "It is easier to build two chimneys, than to keep one in fuel.",
  "Experience keeps a dear school, but fools will learn in no other.",
] as const;

/** Twenty satoshis are about a cent. */
export const SATS = 20;
const GOOD_SECONDS = 3600;
const TABLE = "CREATE TABLE IF NOT EXISTS richard_sold (hash TEXT PRIMARY KEY, sold_at BIGINT NOT NULL)";

interface Ticket {
  /** The hash of the invoice, the line it is for, and until when. */
  hash: string;
  line: number;
  until: number;
}
export interface Line {
  line: number;
  of: number;
  text: string;
  from: string;
}
export type Answer = { paid: true; body: Line; receipt: string | null } | { paid: false; ask: string[] };

export class Richard {
  readonly #shop: Pick<Shop, "bill">;
  readonly #db: Database;
  readonly #realm: string;
  readonly #key: Buffer;
  readonly #clock: Clock;

  private constructor(shop: Pick<Shop, "bill">, db: Database, realm: string, secret: string, clock: Clock) {
    this.#shop = shop;
    this.#db = db;
    this.#realm = realm;
    // A key of its own, made from the provider's. It signs tickets and nothing else.
    this.#key = createHmac("sha256", secret).update("tickets for poor richard").digest();
    this.#clock = clock;
  }

  static async open(shop: Pick<Shop, "bill">, db: Database, realm: string, secret: string, clock: Clock): Promise<Richard> {
    await db.run(TABLE);
    return new Richard(shop, db, realm, secret, clock);
  }

  /** The line for whoever has paid for it, and an invoice for everybody else. */
  async line(line: number, authorization: string | undefined): Promise<Answer> {
    if (!Number.isInteger(line) || line < 1 || line > LINES.length) throw new Refusal("not_found", `There are ${String(LINES.length)} lines.`);
    const [, scheme = "", proof = ""] = /^(L402|LSAT|Payment)\s+(\S+)$/i.exec(authorization ?? "") ?? [];
    const body = { line, of: LINES.length, text: LINES[line - 1] ?? "", from: "Benjamin Franklin, The Way to Wealth, 1758" };
    if (/^payment$/i.test(scheme)) {
      const ticket = this.#mpp(proof, line);
      // MPP proofs are good once. Two at the same moment: the database lets one in.
      if (ticket && (await this.#db.run("INSERT INTO richard_sold (hash, sold_at) VALUES ($1, $2) ON CONFLICT DO NOTHING", [ticket.hash, this.#now()])) === 1) {
        const receipt = { method: "lightning", challengeId: ticket.id, reference: ticket.hash, status: "success", timestamp: new Date(this.#clock.now()).toISOString() };
        return { paid: true, body, receipt: toToken(receipt) };
      }
    } else if (scheme !== "") {
      const [token = "", secret = ""] = proof.split(":");
      if (this.#good(token, line, secret)) return { paid: true, body, receipt: null };
    }
    return { paid: false, ask: await this.#ask(line) };
  }

  async #ask(line: number): Promise<string[]> {
    const { invoice } = await this.#shop.bill(SATS, `Poor Richard, line ${String(line)}`, true);
    const { hash, expiresAt, network } = decodeInvoice(invoice);
    const until = Math.min(this.#now() + GOOD_SECONDS, expiresAt);
    const token = this.#ticket({ hash, line, until });
    const request = toToken({ amount: String(SATS), currency: "sat", description: `Poor Richard, line ${String(line)}`, methodDetails: { invoice, network, paymentHash: hash } });
    return [
      `L402 macaroon="${token}", invoice="${invoice}"`,
      `Payment id="${token}", realm="${this.#realm}", method="lightning", intent="charge", request="${request}", expires="${new Date(until * 1000).toISOString()}"`,
    ];
  }

  /** The proof repeats our own question, so nothing has to be remembered before somebody pays. */
  #mpp(proof: string, line: number): (Ticket & { id: string }) | null {
    const seen = fromToken(proof) as { challenge?: Record<string, unknown>; payload?: { preimage?: unknown } } | null;
    const c = seen?.challenge;
    const secret = seen?.payload?.preimage;
    if (typeof c?.id !== "string" || typeof secret !== "string" || c.realm !== this.#realm || c.method !== "lightning" || c.intent !== "charge" || typeof c.request !== "string") return null;
    const ticket = this.#good(c.id, line, secret);
    const asked = fromToken(c.request) as { amount?: unknown; methodDetails?: { paymentHash?: unknown } } | null;
    return ticket && asked?.amount === String(SATS) && asked.methodDetails?.paymentHash === ticket.hash ? { ...ticket, id: c.id } : null;
  }

  #good(token: string, line: number, secret: string): Ticket | null {
    const [text = "", seal = ""] = token.split(".");
    const [mine, theirs] = [Buffer.from(this.#seal(text)), Buffer.from(seal)];
    if (mine.length !== theirs.length || !timingSafeEqual(mine, theirs)) return null;
    const ticket = fromToken(text) as Ticket;
    if (ticket.line !== line || ticket.until < this.#now() || !/^[0-9a-f]{64}$/.test(secret)) return null;
    return createHash("sha256").update(Buffer.from(secret, "hex")).digest("hex") === ticket.hash ? ticket : null;
  }

  #ticket(t: Ticket): string {
    const text = toToken(t);
    return `${text}.${this.#seal(text)}`;
  }
  #seal(text: string): string {
    return createHmac("sha256", this.#key).update(text).digest("base64url");
  }
  #now(): number {
    return seconds(this.#clock.now());
  }
}
