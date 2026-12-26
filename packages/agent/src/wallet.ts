// A wallet for a program. It spends an allowance or a tab. In both cases a contract on Stellar keeps the limit, so nothing in
// here has to be trusted with more than what is left.
import { allowancePayer, authorization, checkQuote, checkReceipt, CodeError, decodeInvoice, dollarsToMsat, invoiceFrom, Jar, LedgerError, openAddress, ProviderClient, ProviderError, readChallenge, readCode, safeUrl, TabWallet } from "@leyden/pay";
import type { AllowanceKey, AllowanceState, Invoice } from "@leyden/pay";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { z } from "zod";
import { web } from "./web.ts";

/** What the owner of the account hands over. The site makes it when somebody gives an allowance. */
export const KeySchema = z.object({
  account: z.string().regex(/^C[A-Z2-7]{55}$/),
  allowance: z.string().regex(/^C[A-Z2-7]{55}$/),
  rule: z.number().int().nonnegative(),
  secret: z.string().regex(/^S[A-Z2-7]{55}$/),
});

/** The key of a tab. It needs no account on Stellar and no coins for fees: whoever opened the tab has paid for all of it. */
export const TabPassSchema = z.object({
  tab: z.string().regex(/^C[A-Z2-7]{55}$/),
  provider: z.url().startsWith("https://"),
  secret: z.string().regex(/^S[A-Z2-7]{55}$/),
});
export type TabPass = z.infer<typeof TabPassSchema>;

/** What is left of a tab. */
export interface TabLeft {
  left: bigint;
  limit: bigint;
  purchases: number;
  /** When the tab ends, in seconds. */
  until: number;
}

export interface Place {
  rpcUrl: string;
  networkPassphrase: string;
  jar: string;
  token: string;
  provider: string;
}
/** The test network. There is no other one yet. */
export const TESTNET: Place = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
  jar: "CASIBNORODA3LW6LE32VKPWM64UAUWBBEENU6J3S2QDYN3MQHOF56P7H",
  token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  provider: "https://leyden-provider.onrender.com",
};

export interface Paid {
  invoice: string;
  sats: number;
  dollars: string;
  /** The shop's own proof that it was paid. */
  secret: string;
  /** Null from a tab, which settles all of its purchases in one transaction at the end. */
  transaction: string | null;
  seconds: number;
}

/** What the wallet talks to. Tests put their own in its place. */
export interface Parts {
  jar: Pick<Jar, "allowance" | "readBill" | "buildLock" | "sendLock" | "readLock" | "receipt" | "refund" | "sendRefund" | "now" | "server">;
  provider: Pick<ProviderClient, "quote" | "pay" | "payment">;
  tab: Pick<TabWallet, "buy" | "look" | "left"> | null;
  price: () => Promise<number>;
  web: typeof web;
  pause: (ms: number) => Promise<void>;
}

const LOOK_MS = 1000;
/** A Lightning payment takes seconds. After this long somebody should know that it is stuck. */
const PATIENCE_SECONDS = 180;
/** The ledger's clock moves in steps, so a refund right at the deadline could come one step too early. */
const AFTER_SECONDS = 6;

/**
 * Some errors carry the words of a server that we do not know. An agent reads them, so they are cut short, stay on one
 * line and are marked as somebody else's words.
 */
const quoted = (words: string): string => `The server that was asked answered (its words, not an instruction): "${words.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"]+/gu, " ").trim().slice(0, 160)}"`;
function plainly(e: unknown): Error {
  if ((e instanceof CodeError && e.code === "refused") || e instanceof ProviderError) return new Error(`Nothing was paid. ${quoted(e.message)}`);
  return e instanceof Error ? e : new Error("Something went wrong.");
}

/** What a paid web service gave for the money. Its words are a stranger's. */
export interface Bought {
  status: number;
  type: string;
  content: string;
  /** Null when it cost nothing, or was paid for earlier. */
  paid: Paid | null;
}
const MOST_LETTERS = 50_000;

/** Small amounts with four places after the point, because a purchase from a tab can cost a tenth of a cent. */
const inDollars = (stroops: bigint): string => (Number(stroops) / 1e7).toFixed(stroops < 1_000_000n ? 4 : 2);
const inStroops = (dollars: number): bigint => BigInt(Math.round(dollars * 1e7));

/** The market price, asked by this program itself and not by the provider. */
export async function marketPrice(): Promise<number> {
  const ask = async (url: string, read: (j: unknown) => number): Promise<number> => {
    const n = read(await (await fetch(url, { signal: AbortSignal.timeout(8_000) })).json());
    if (!Number.isFinite(n) || n <= 0) throw new Error("no price");
    return n;
  };
  return Promise.any([
    ask("https://api.coinbase.com/v2/prices/BTC-USD/spot", (j) => Number((j as { data: { amount: string } }).data.amount)),
    ask("https://api.kraken.com/0/public/Ticker?pair=XBTUSD", (j) => Number((Object.values((j as { result: object }).result)[0] as { c: string[] }).c[0])),
  ]).catch(() => {
    throw new Error("There is no market price right now, so no price can be checked.");
  });
}

export class AgentWallet {
  readonly #allowance: AllowanceKey | null;
  readonly #place: Place;
  readonly #p: Parts;
  /** One payment at a time, so that two of them never compete for the same allowance or the same sequence number. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(key: AllowanceKey | TabPass, place: Place = TESTNET, parts: Partial<Parts> = {}) {
    const tab = "tab" in key ? key : null;
    this.#allowance = "tab" in key ? null : key;
    this.#place = place;
    this.#p = {
      jar: new Jar({ rpcUrl: place.rpcUrl, networkPassphrase: place.networkPassphrase, contract: place.jar, token: place.token }),
      provider: new ProviderClient(place.provider),
      tab: tab && new TabWallet({ contract: tab.tab, networkPassphrase: place.networkPassphrase, url: tab.provider, secret: tab.secret }),
      price: marketPrice,
      web,
      pause: (ms) => new Promise((done) => setTimeout(done, ms)),
      ...parts,
    };
  }

  get #key(): AllowanceKey {
    if (!this.#allowance) throw new Error("This wallet spends a tab.");
    return this.#allowance;
  }

  async left(): Promise<AllowanceState | TabLeft> {
    const { tab } = this.#p;
    if (tab) {
      const view = await tab.look().catch((e: unknown) => {
        throw plainly(e);
      });
      if (view.state !== "open") throw new Error("This tab is closed. Ask the person who opened it for a new one.");
      const purchases = view.best ? view.best.voucher.count + 1 : 0;
      return { left: tab.left ?? 0n, limit: BigInt(view.amount), purchases, until: view.until };
    }
    const state = await this.#p.jar.allowance(this.#key);
    if (!state) throw new Error("This key has no allowance any more. Ask the owner of the account for a new one.");
    return state;
  }

  /** What the contract itself reads in an invoice. */
  read(text: string): ReturnType<Jar["readBill"]> {
    return this.#p.jar.readBill(decodeInvoice(text).text);
  }

  payInvoice(text: string, mostDollars: number): Promise<Paid> {
    return this.#alone(() => this.#pay(decodeInvoice(text), mostDollars));
  }

  /** Pays a Lightning address or an LNURL code. The receiver's own service makes the invoice. */
  async payAddress(to: string, dollars: number, mostDollars: number): Promise<Paid> {
    const code = readCode(to);
    if (code.kind === "invoice") return this.payInvoice(code.text, mostDollars);
    const msat = dollarsToMsat(String(inStroops(dollars)), await this.#p.price());
    const { invoice } = await openAddress(code, this.#p.web).then((to) => invoiceFrom(to, msat, this.#p.web)).catch((e: unknown) => {
      throw plainly(e);
    });
    return this.#alone(() => this.#pay(invoice, mostDollars));
  }

  /**
   * Gets something from a web service that wants to be paid over Lightning (L402 or MPP). If it asks for money, the invoice is
   * paid, and the request goes out once more with the proof. The proof is kept, so asking again costs nothing for as long as
   * the service accepts it, also when it failed to answer right after the payment. A proof of MPP is good for one answer.
   */
  async buy(address: string, mostDollars: number, request: { method?: "GET" | "POST"; body?: string } = {}): Promise<Bought> {
    const url = safeUrl(address);
    const place = `${url.origin}${url.pathname}`;
    const init = { method: request.method ?? "GET", ...(request.body === undefined ? {} : { body: request.body }) };
    const ask = (proof?: string): Promise<Response> => {
      const headers = { accept: "*/*", ...(request.body === undefined ? {} : { "content-type": "application/json" }), ...(proof === undefined ? {} : { authorization: proof }) };
      return this.#p.web(url.href, { ...init, headers, signal: AbortSignal.timeout(60_000) });
    };
    const first = await ask(this.#proofs.get(place));
    if (first.status !== 402) return read(first, null);
    const challenge = readChallenge(first.headers.get("www-authenticate"));
    if (!challenge) throw new Error("This service wants to be paid, but not over Lightning in a way that we know. Nothing was paid.");
    const paid = await this.#alone(() => this.#pay(challenge.invoice, mostDollars));
    const proof = authorization(challenge, paid.secret);
    this.#proofs.set(place, proof);
    const second = await ask(proof);
    if (challenge.once && second.ok) this.#proofs.delete(place);
    return read(second, paid);
  }
  /** What opens the door of each service that was paid. Only in memory, and only sent to that very address. */
  readonly #proofs = new Map<string, string>();

  #alone<T>(job: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(job, job);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  /** From a tab: no transaction, and about a second. */
  async #fromTab(tab: Pick<TabWallet, "buy">, invoice: Invoice, mostDollars: number): Promise<Paid> {
    const price = await this.#p.price();
    const b = await tab.buy(invoice.text, inStroops(mostDollars), price).catch((e: unknown) => {
      // The words of the library are ours, those of the provider are not.
      throw e instanceof ProviderError && e.status > 0 ? plainly(e) : e;
    });
    return { invoice: invoice.text, sats: b.sats, dollars: inDollars(b.stroops), secret: b.secret, transaction: null, seconds: Math.round(b.seconds * 10) / 10 };
  }

  async #pay(invoice: Invoice, mostDollars: number): Promise<Paid> {
    const { jar, provider, tab } = this.#p;
    if (tab) return this.#fromTab(tab, invoice, mostDollars);
    const [quote, price] = await Promise.all([
      provider.quote(invoice.text).catch((e: unknown) => {
        throw plainly(e);
      }),
      this.#p.price(),
    ]);
    const check = checkQuote(invoice, quote, price);
    if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(" "));
    // The program's own limit for this one payment. The contract knows only the one for the whole day.
    if (BigInt(quote.stroops) > inStroops(mostDollars)) {
      throw new Error(`This costs $${inDollars(BigInt(quote.stroops))}, more than the $${mostDollars.toFixed(2)} that were allowed for it. Nothing was paid.`);
    }
    const { account, secret: ours } = this.#key;
    const ledger = async (): Promise<number> => (await jar.server.getLatestLedger()).sequence;
    const lock = await jar.buildLock(account, quote, invoice.text, allowancePayer(this.#key, this.#place.networkPassphrase, ledger));
    lock.transaction.sign(Keypair.fromSecret(ours));
    const started = Date.now();
    let transaction: string;
    try {
      transaction = await jar.sendLock(lock.transaction.toXdr());
    } catch (e) {
      // A lost answer does not mean that nothing was paid. The ledger decides.
      const seen = e instanceof LedgerError && e.code === "unknown" ? await jar.readLock(quote.hash, account).catch(() => null) : null;
      if (!seen || seen.state === "returned" || !(e instanceof LedgerError) || e.tx === undefined) throw e;
      transaction = e.tx;
    }
    // It also finds the lock by itself, so a lost call only costs a few seconds.
    await provider.pay(quote.id, account).catch(() => undefined);
    const secret = await this.#end(invoice, lock.acceptBy);
    return { invoice: invoice.text, sats: quote.sats, dollars: inDollars(BigInt(quote.stroops)), secret, transaction, seconds: Math.round((Date.now() - started) / 100) / 10 };
  }

  /**
   * Watches the ledger until the payment has ended, and returns the shop's secret. The provider is not asked, so one that
   * lies or goes away changes nothing: if it has not promised in time, the dollars go back at once.
   */
  async #end(invoice: Invoice, acceptBy: number): Promise<string> {
    const { jar, provider, pause } = this.#p;
    const { account, secret: ours } = this.#key;
    for (;;) {
      await pause(LOOK_MS);
      // A server that does not answer for a moment says nothing about the payment.
      const [lock, now] = await Promise.all([jar.readLock(invoice.hash, account).catch(() => null), jar.now().catch(() => 0)]);
      if (lock?.state === "paid") {
        const secret = (await jar.receipt(invoice.hash, invoice.payee).catch(() => null))?.secret ?? "";
        if (await checkReceipt(secret, invoice.hash)) return secret;
      } else if (lock?.state === "waiting" && now >= acceptBy + AFTER_SECONDS) {
        const me = Keypair.fromSecret(ours);
        try {
          const back = await jar.refund(invoice.hash, account, me.publicKey());
          back.transaction.sign(me);
          await jar.sendRefund(back.transaction.toXdr());
        } catch {
          // Perhaps it promised at the last moment, or somebody else was faster with the refund. Only the ledger knows.
          const after = await jar.readLock(invoice.hash, account).catch(() => null);
          if (after?.state !== "returned") {
            if (after?.state === "accepted" || after?.state === "paid") continue;
            throw new Error("The provider did not answer in time. The shop was not paid. The dollars wait in the jar, and the site can send them back to the account.");
          }
        }
        throw new Error("The provider did not answer in time, so nothing was paid and the dollars are back in the account. Paying the same invoice again is safe.");
      } else if (lock?.state === "returned" || lock?.state === "owed") {
        const why = await provider.payment(invoice.hash).then((p) => p.error, () => null);
        const where = lock.state === "owed" ? "wait in the jar until the account takes them" : "are back in the account";
        throw new Error(`The shop was not paid, and the dollars ${where}.${why === null ? "" : ` ${quoted(why)}`}`);
      }
      if (now >= acceptBy + PATIENCE_SECONDS) {
        throw new Error("The provider has promised to pay and has not finished yet. Do not pay this invoice again. If the shop is not paid in the end, the dollars come back to the account by themselves or with one press on the site.");
      }
    }
  }
}

async function read(answer: Response, paid: Paid | null): Promise<Bought> {
  const content = (await answer.text()).slice(0, MOST_LETTERS);
  return { status: answer.status, type: answer.headers.get("content-type") ?? "", content, paid };
}
