// A wallet for a program. It spends an allowance: the contract on Stellar keeps the limit, so nothing in here has to be
// trusted with more than what is left of it today.
import { allowancePayer, checkQuote, checkReceipt, decodeInvoice, dollarsToMsat, invoiceFrom, isFinal, Jar, LedgerError, openAddress, ProviderClient, readCode } from "@leyden/pay";
import type { AllowanceKey, AllowanceState, Invoice } from "@leyden/pay";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { z } from "zod";

/** What the owner of the account hands over. The site makes it when somebody gives an allowance. */
export const KeySchema = z.object({
  account: z.string().regex(/^C[A-Z2-7]{55}$/),
  allowance: z.string().regex(/^C[A-Z2-7]{55}$/),
  rule: z.number().int().nonnegative(),
  secret: z.string().regex(/^S[A-Z2-7]{55}$/),
});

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
  jar: "CAZ6RQF3TOIYS25I2ZYZZOGWVFCAWOJMDY44KCFLMQK2774IBF6MGK6O",
  token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  provider: "https://leyden-provider.onrender.com",
};

export interface Paid {
  invoice: string;
  sats: number;
  dollars: string;
  /** The shop's own proof that it was paid. */
  secret: string;
  transaction: string;
  seconds: number;
}

const inDollars = (stroops: bigint): string => (Number(stroops) / 1e7).toFixed(2);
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
  readonly #key: AllowanceKey;
  readonly #place: Place;
  readonly #jar: Jar;
  readonly #provider: ProviderClient;
  /** One payment at a time, so that two of them never compete for the same allowance or the same sequence number. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(key: AllowanceKey, place: Place = TESTNET) {
    this.#key = key;
    this.#place = place;
    this.#jar = new Jar({ rpcUrl: place.rpcUrl, networkPassphrase: place.networkPassphrase, contract: place.jar, token: place.token });
    this.#provider = new ProviderClient(place.provider);
  }

  async left(): Promise<AllowanceState> {
    const state = await this.#jar.allowance(this.#key);
    if (!state) throw new Error("This key has no allowance any more. Ask the owner of the account for a new one.");
    return state;
  }

  /** What the contract itself reads in an invoice. */
  read(text: string): ReturnType<Jar["readBill"]> {
    return this.#jar.readBill(decodeInvoice(text).text);
  }

  payInvoice(text: string, mostDollars: number): Promise<Paid> {
    return this.#alone(() => this.#pay(decodeInvoice(text), mostDollars));
  }

  /** Pays a Lightning address or an LNURL code. The receiver's own service makes the invoice. */
  async payAddress(to: string, dollars: number, mostDollars: number): Promise<Paid> {
    const code = readCode(to);
    if (code.kind === "invoice") return this.payInvoice(code.text, mostDollars);
    const { invoice } = await invoiceFrom(await openAddress(code), dollarsToMsat(String(inStroops(dollars)), await marketPrice()));
    return this.#alone(() => this.#pay(invoice, mostDollars));
  }

  #alone<T>(job: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(job, job);
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #pay(invoice: Invoice, mostDollars: number): Promise<Paid> {
    const [quote, price] = await Promise.all([this.#provider.quote(invoice.text), marketPrice()]);
    const check = checkQuote(invoice, quote, price);
    if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(" "));
    // The program's own limit for this one payment. The contract knows only the one for the whole day.
    if (BigInt(quote.stroops) > inStroops(mostDollars)) {
      throw new Error(`This costs $${inDollars(BigInt(quote.stroops))}, more than the $${mostDollars.toFixed(2)} that were allowed for it. Nothing was paid.`);
    }
    const { account, secret: ours } = this.#key;
    const ledger = async (): Promise<number> => (await this.#jar.server.getLatestLedger()).sequence;
    const lock = await this.#jar.buildLock(account, quote, invoice.text, allowancePayer(this.#key, this.#place.networkPassphrase, ledger));
    lock.transaction.sign(Keypair.fromSecret(ours));
    const started = Date.now();
    let transaction: string;
    try {
      transaction = await this.#jar.sendLock(lock.transaction.toXdr());
    } catch (e) {
      // A lost answer does not mean that nothing was paid. The ledger decides.
      const seen = e instanceof LedgerError && e.code === "unknown" ? await this.#jar.readLock(quote.hash, account).catch(() => null) : null;
      if (!seen || seen.state === "returned" || !(e instanceof LedgerError) || e.tx === undefined) throw e;
      transaction = e.tx;
    }
    await this.#provider.pay(quote.id, account).catch(() => undefined);
    for await (const p of this.#provider.follow(quote.hash)) {
      if (!isFinal(p.state)) continue;
      const secret = p.steps.find((s) => s.name === "shop_paid")?.secret ?? "";
      // "Paid" only when the secret fits and the ledger agrees.
      if (p.state === "claimed" && (await checkReceipt(secret, quote.hash)) && (await this.#jar.readLock(quote.hash, account))?.state === "paid") {
        return { invoice: invoice.text, sats: quote.sats, dollars: inDollars(BigInt(quote.stroops)), secret, transaction, seconds: Math.round((Date.now() - started) / 100) / 10 };
      }
      throw new Error(p.error ?? "The payment did not go through. The dollars go back to the account.");
    }
    throw new Error("The provider stopped answering. After two minutes the dollars can go back to the account.");
  }
}
