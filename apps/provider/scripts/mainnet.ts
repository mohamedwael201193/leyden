// Puts the jar on the Stellar main network and proves it with real money: one refund and one payment.
//   pnpm mainnet:proof                 shows the address to fund, what is there and what comes next
//   pnpm mainnet:proof deploy          uploads two contracts, byte for byte the ones that were tested, and creates the price guard and the jar
//   pnpm mainnet:proof open            puts the provider on the list, with a bond of $1.20
//   pnpm mainnet:proof fill 3000       an invoice over 3,000 sats. Pay it from any Lightning wallet: it fills the purse
//   pnpm mainnet:proof refund          locks some cents, promises nothing, waits two minutes and takes it back
//   pnpm mainnet:proof pay             locks dollars for a real invoice, pays it from the purse, opens the jar
//   pnpm mainnet:proof home G...       sends all dollars and XLM that are left to your own account
// NETWORK=testnet rehearses the same steps with free money. SATS and PAY_TO change the invoice.
// The two keys and the purse are made on this computer, in ~/.leyden, and never leave it.
import { accountArg, amountArg, hashArg, invoiceFrom, Jar, openAddress, prepareCall, readCode, sendAndWait, timeArg } from "@leyden/pay";
import type { Quote } from "@leyden/pay";
import { Account, Address, Asset, Contract, Horizon, Keypair, nativeToScVal, Networks, Operation, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { sqlite } from "../src/databases.ts";
import { LightNode } from "../src/light.ts";
import { realClock } from "../src/tools.ts";

const RELEASES = "https://github.com/mohamedwael201193/leyden/releases/download";
/**
 * The files that GitHub built from this source, and that run on the test network too. Take them from the release: the compiler
 * on Windows puts three functions of the jar in another order, and that is another file.
 * The ledger names its price before anything is paid. Above `most` XLM nothing is sent.
 */
const CODES = {
  guard: { name: "the price guard", hash: "bf920671786700d5ae569499c2b4cb2ee883b6396a1d3912c6bc020c3a36c08d", release: `${RELEASES}/price-v1.1.0_contracts_price_price_pkg1.1.0_cli30.1.0/price_v1.1.0.wasm`, most: 22 },
  jar: { name: "the jar", hash: "873a3ed572081bf8699810f66c3ed566d566deecdee18f3ddf5920f737c15901", release: `${RELEASES}/jar-v2.1.1_contracts_jar_jar_pkg2.1.1_cli30.1.0/jar_v2.1.1.wasm`, most: 50 },
} as const;
const MOST_FOR_CREATING = 6;
/** Chainlink's number for the price of bitcoin in dollars, on both networks. */
const CHAINLINK_BITCOIN = "01a0b4d920000332000000000000000000000000000000000000000000000000";
/** One dollar keeps the place on the list, and the rest stands behind payments of up to two dollars. */
const BOND = "1.2000000";
const PLACES = {
  mainnet: {
    passphrase: Networks.PUBLIC,
    rpc: "https://mainnet.sorobanrpc.com",
    horizon: "https://horizon.stellar.org",
    issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    explorer: "public",
    payTo: "bitcoinbeach@blink.sv",
    invoices: "mainnet",
    /** The price oracles that the guard asks: Reflector, RedStone and Chainlink. */
    oracles: ["CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN", "CBLEPHLNPTCW3DY2NF5BYCZVECIP2K6YWBA3JDTU3HMQV6AKXB5GKTXA", "CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ"],
    /** The number of this bitcoin network in the contract. */
    bitcoin: 0,
    /** Keeps the few sats of the purse. */
    mint: "https://mint.minibits.cash/Bitcoin",
  },
  testnet: {
    passphrase: Networks.TESTNET,
    rpc: "https://soroban-testnet.stellar.org",
    horizon: "https://horizon-testnet.stellar.org",
    issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    explorer: "testnet",
    payTo: "refund@lnurl.mutinynet.com",
    invoices: "signet",
    oracles: ["CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63", "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L", "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"],
    bitcoin: 1,
    mint: "https://cashu.mutinynet.com",
  },
} as const;
const network = z.enum(["mainnet", "testnet"]).parse(process.env.NETWORK ?? "mainnet");
const place = PLACES[network];
const rpcUrl = process.env.STELLAR_RPC_URL ?? place.rpc;
/** The code of both contracts is about 58, the dollars about 20, and the rest stays in the two accounts. */
const NEED_XLM = 88;
const DOLLAR = "1.0000000";

const Kept = z.object({
  provider: z.string(),
  payer: z.string(),
  guard: z.string().nullable().default(null),
  contract: z.string().nullable().default(null),
  /** A lock that is still open, so that a stopped run can be picked up. */
  open: z
    .object({ hash: z.string(), verify: z.string(), invoice: z.string() })
    .nullable()
    .default(null),
  steps: z.array(z.object({ what: z.string(), tx: z.string() })).default([]),
});
const folder = join(homedir(), ".leyden");
const file = join(folder, `${network}.json`);
const kept = Kept.parse(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { provider: Keypair.random().secret(), payer: Keypair.random().secret() });
const save = (): void => {
  mkdirSync(folder, { recursive: true });
  // The only copy of both keys. A second file takes its place in one step, so that a power cut cannot leave half of it.
  writeFileSync(`${file}.new`, JSON.stringify(kept, null, 2), { mode: 0o600 });
  renameSync(`${file}.new`, file);
};
save();

const provider = Keypair.fromSecret(kept.provider);
const payer = Keypair.fromSecret(kept.payer);
const usdc = new Asset("USDC", place.issuer);
const token = usdc.contractId(place.passphrase);
const horizon = new Horizon.Server(place.horizon);
const server = new rpc.Server(rpcUrl);
const pause = (ms: number): Promise<void> => new Promise((ready) => setTimeout(ready, ms));

async function balance(address: string): Promise<{ xlm: number; usdc: string | null } | null> {
  const account = await horizon.loadAccount(address).catch(() => null);
  if (!account) return null;
  const line = account.balances.find((b) => "asset_issuer" in b && b.asset_issuer === place.issuer && b.asset_code === "USDC");
  return { xlm: Number(account.balances.find((b) => b.asset_type === "native")?.balance ?? 0), usdc: line?.balance ?? null };
}

/** Nothing on the main network happens before somebody types the word. */
async function agree(what: string): Promise<void> {
  console.log(`\n${what}`);
  if (network === "testnet") return;
  const line = createInterface({ input: process.stdin, output: process.stdout });
  const said = await line.question("This uses real money. Type yes to go on: ");
  line.close();
  if (said.trim().toLowerCase() !== "yes") {
    console.log("Stopped. Nothing was sent.");
    process.exit(1);
  }
}

function done(what: string, tx: string): void {
  kept.steps.push({ what, tx });
  save();
  console.log(`${what}\n  https://stellar.expert/explorer/${place.explorer}/tx/${tx}`);
}

async function send(what: string, key: Keypair, others: Keypair[], ...operations: xdr.Operation[]): Promise<void> {
  const builder = new TransactionBuilder(await server.getAccount(key.publicKey()), { fee: "10000", networkPassphrase: place.passphrase });
  for (const o of operations) builder.addOperation(o);
  const tx = builder.setTimeout(120).build();
  tx.sign(key, ...others);
  done(what, await sendAndWait(server, tx));
}

/** Uploading and creating: the ledger names its price first, and nothing is paid above `most` XLM. */
async function host(what: string, operation: xdr.Operation, most: number): Promise<unknown> {
  const draft = new TransactionBuilder(await server.getAccount(provider.publicKey()), { fee: "10000", networkPassphrase: place.passphrase })
    .addOperation(operation)
    .setTimeout(120)
    .build();
  const seen = await server.simulateTransaction(draft);
  if (rpc.Api.isSimulationError(seen)) throw new Error(`The ledger refused a try: ${seen.error.slice(0, 200)}`);
  const tx = rpc.assembleTransaction(draft, seen).build();
  const price = Number(tx.fee) / 1e7;
  console.log(`the ledger asks for at most ${price.toFixed(2)} XLM`);
  if (price > most) throw new Error(`That is more than ${String(most)} XLM, so nothing was sent.`);
  tx.sign(provider);
  done(what, await sendAndWait(server, tx));
  return seen.result ? scValToNative(seen.result.retval) : null;
}

function contract(): string {
  if (!kept.contract) throw new Error("There is no jar yet. Run deploy first.");
  return kept.contract;
}
const jar = (): Jar => new Jar({ rpcUrl, networkPassphrase: place.passphrase, contract: contract(), token });

/** The provider's side of the contract, which only its own key can call. */
async function asProvider(what: string, name: "accept" | "give_back" | "open" | "leave", args: xdr.ScVal[]): Promise<void> {
  const tx = await prepareCall(server, {
    source: await server.getAccount(provider.publicKey()),
    operation: new Contract(contract()).call(name, ...args),
    networkPassphrase: place.passphrase,
    validUntil: (await jar().now()) + 100,
    permission: { contract: contract(), function: name, inside: name === "open" ? [{ contract: token, function: "transfer" }] : [] },
  });
  tx.sign(provider);
  done(what, await sendAndWait(server, tx));
}

/** The very bytes that run on the test network, or GitHub's public build of them. Anything else is refused. */
async function testedCode({ hash, release }: Code): Promise<Buffer> {
  const fromTestnet = await new rpc.Server(PLACES.testnet.rpc).getContractWasmByHash(hash, "hex").catch(() => null);
  const wasm = Buffer.from(fromTestnet ?? new Uint8Array(await (await fetch(release)).arrayBuffer()));
  if (createHash("sha256").update(wasm).digest("hex") !== hash) throw new Error("This file is not the one that was tested.");
  return wasm;
}
type Code = (typeof CODES)[keyof typeof CODES];

/** Uploads one contract if it is not there yet, and makes one of it. */
async function create(code: Code, wasm: Buffer, constructorArgs: xdr.ScVal[]): Promise<string> {
  // An upload that already happened is not paid twice.
  const known = await server.getContractWasmByHash(code.hash, "hex").catch(() => null);
  if (!known) await host(`The code of ${code.name} is on the network`, Operation.uploadContractWasm({ wasm }), code.most);
  const operation = Operation.createCustomContract({ address: new Address(provider.publicKey()), wasmHash: Buffer.from(code.hash, "hex"), salt: randomBytes(32), constructorArgs });
  const made = z.string().regex(/^C[A-Z2-7]{55}$/).parse(await host(`${code.name} exists`, operation, MOST_FOR_CREATING));
  console.log(`${code.name}: ${made}`);
  return made;
}

/** The three feeds as the guard wants them: who is asked, in which language, and how old an answer may be. */
function feeds(): xdr.ScVal {
  const [reflector, redstone, chainlink] = place.oracles;
  const word = (s: string): xdr.ScVal => xdr.ScVal.scvSymbol(s);
  const feed = (seconds: number, ...source: xdr.ScVal[]): xdr.ScVal =>
    xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: word("oldest"), val: timeArg(seconds) }), new xdr.ScMapEntry({ key: word("source"), val: xdr.ScVal.scvVec(source) })]);
  return xdr.ScVal.scvVec([
    feed(900, word("Sep40"), accountArg(reflector)),
    feed(90_000, word("RedStone"), accountArg(redstone)),
    feed(90_000, word("Chainlink"), accountArg(chainlink), hashArg(CHAINLINK_BITCOIN)),
  ]);
}

async function deploy(): Promise<void> {
  if (kept.contract) {
    console.log(`The jar is already there: ${kept.contract}`);
    return;
  }
  const [guard, jarCode] = [await testedCode(CODES.guard), await testedCode(CODES.jar)];
  const have = await balance(provider.publicKey());
  // Enough for everything, so that it never stops after paying for only one of the two.
  const need = kept.guard === null ? 66 : 46;
  if (!have || have.xlm < need) throw new Error(`${String(need)} XLM are needed for this step. Send XLM to ${provider.publicKey()} first.`);
  await feedsAnswer();
  await agree(`Uploading two contracts (${String(guard.length + jarCode.length)} bytes, about 58 XLM), and creating the price guard and the jar.`);
  kept.guard ??= await create(CODES.guard, guard, [feeds()]);
  save();
  // The jar asks this guard for ever, so it has to work before the jar is made.
  await guardWorks(kept.guard);
  const made = await create(CODES.jar, jarCode, [accountArg(token), nativeToScVal(place.bitcoin, { type: "u32" }), accountArg(kept.guard)]);
  const setup = await new Jar({ rpcUrl, networkPassphrase: place.passphrase, contract: made, token }).setup();
  if (setup.token !== token || setup.oracle !== kept.guard) throw new Error(`${made} was made with another dollar or another guard. Do not use it.`);
  kept.contract = made;
  save();
}

/** Asks a contract without sending anything. */
async function ask(contractId: string, name: string, ...args: xdr.ScVal[]): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(provider.publicKey(), "0"), { fee: "100", networkPassphrase: place.passphrase })
    .addOperation(new Contract(contractId).call(name, ...args))
    .setTimeout(60)
    .build();
  const seen = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(seen) || !seen.result) throw new Error(`${contractId} does not answer to ${name}.`);
  return scValToNative(seen.result.retval);
}
const market = async (): Promise<number> => Number(Price.parse(await (await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot")).json()).data.amount);
/** Every price must be near the one of an exchange that none of them belongs to. */
function near(name: string, price: number, spot: number): void {
  const off = Math.abs(price / spot - 1) * 100;
  console.log(`  ${name.padEnd(10)} $${price.toFixed(0)}, ${off.toFixed(2)}% from the exchange`);
  // The slow feeds write when the price has moved by about half a percent.
  if (!(off < 2)) throw new Error(`${name} is too far from the market. Nothing was sent.`);
}

/** Before anything is paid: each oracle is asked in its own language, the way the guard will ask it. */
async function feedsAnswer(): Promise<void> {
  const [reflector, redstone, chainlink] = place.oracles;
  const bitcoin = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("BTC")]);
  const [spot, a, decimals, b, c] = await Promise.all([
    market(),
    ask(reflector, "lastprice", bitcoin) as Promise<{ price: bigint }>,
    ask(reflector, "decimals") as Promise<number>,
    ask(redstone, "read_price_data") as Promise<{ price: bigint }>,
    ask(chainlink, "latest_round", hashArg(CHAINLINK_BITCOIN), nativeToScVal(18, { type: "u32" })) as Promise<{ answer: bigint }>,
  ]);
  console.log(`the three oracles, with bitcoin at $${spot.toFixed(0)}:`);
  near("Reflector", Number(a.price) / 10 ** decimals, spot);
  near("RedStone", Number(b.price) / 1e8, spot);
  near("Chainlink", Number(c.answer) / 1e18, spot);
}

/** The guard itself: all three feeds answer through it, and it agrees with the market. */
async function guardWorks(guard: string): Promise<void> {
  const quotes = (await ask(guard, "quotes")) as unknown[];
  if (quotes.length !== 3 || quotes.some((q) => q === null || q === undefined)) throw new Error("Not every feed answers through the guard, so no jar was made. Run deploy again later.");
  const p = (await ask(guard, "lastprice", xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("BTC")]))) as { price: bigint } | null;
  if (!p) throw new Error("The guard gives no price, so no jar was made. Run deploy again later.");
  near("the guard", Number(p.price) / 1e14, await market());
}

type Path = Horizon.ServerApi.PaymentPathRecord;
/** The best price often goes through another token, and the payment has to name the same one. */
const through = (p: Path): Asset[] => p.path.map((a) => (a.asset_type === "native" ? Asset.native() : new Asset(a.asset_code, a.asset_issuer)));

/** Dollars bought on Stellar's exchange, for the payer and for the provider's bond. */
async function readyDollars(): Promise<void> {
  const [p, b] = await Promise.all([balance(payer.publicKey()), balance(provider.publicKey())]);
  const steps: xdr.Operation[] = [];
  if (!p) steps.push(Operation.createAccount({ destination: payer.publicKey(), startingBalance: "3" }));
  if (!b?.usdc) steps.push(Operation.changeTrust({ asset: usdc }));
  if (!p?.usdc) steps.push(Operation.changeTrust({ asset: usdc, source: payer.publicKey() }));
  const wanted: [string, string][] = [];
  if (Number(p?.usdc ?? 0) < 0.5) wanted.push([payer.publicKey(), DOLLAR]);
  if (!(await jar().provider(provider.publicKey())) && Number(b?.usdc ?? 0) < Number(BOND)) wanted.push([provider.publicKey(), BOND]);
  let cost = 0;
  for (const [destination, destAmount] of wanted) {
    const paths = await horizon.strictReceivePaths([Asset.native()], usdc, destAmount).call();
    const best = paths.records.sort((x, y) => Number(x.source_amount) - Number(y.source_amount))[0];
    if (!best) throw new Error("Nobody sells USDC for XLM right now.");
    cost += Number(best.source_amount);
    steps.push(
      Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: (Number(best.source_amount) * 1.03).toFixed(7), destination, destAsset: usdc, destAmount, path: through(best) }),
    );
  }
  if (steps.length === 0) return;
  const dollars = wanted.reduce((sum, [, n]) => sum + Number(n), 0);
  await agree(`Getting $${dollars.toFixed(2)} of USDC for about ${cost.toFixed(2)} XLM, for the payer and the provider's bond.`);
  await send("The dollars are there", provider, [payer], ...steps);
}

async function open(): Promise<void> {
  contract();
  if (await jar().provider(provider.publicKey())) {
    console.log("The provider is on the list already.");
    return;
  }
  await readyDollars();
  await agree("Putting the provider on the list, with a bond of $1.20. `home` takes it out again.");
  const url = nativeToScVal(process.env.PUBLIC_URL ?? "https://leyden-pay.vercel.app", { type: "string" });
  await asProvider("The provider is on the list, with its bond", "open", [accountArg(provider.publicKey()), url, amountArg(BOND.replace(".", ""))]);
}

const purse = (): Promise<LightNode> => LightNode.open(sqlite(join(folder, `${network}-purse.sqlite`)), place.mint, realClock, () => undefined);
const canSend = async (node: LightNode): Promise<number> => Math.floor((await node.info()).can_send_msat / 1000);

/** The purse is a few coins at a public mint, which keeps the bitcoin. That is fine for one small payment. */
async function fill(sats: number): Promise<void> {
  if (!Number.isSafeInteger(sats) || sats < 500 || sats > 20_000) throw new Error("Between 500 and 20000 sats.");
  const node = await purse();
  const before = await canSend(node);
  console.log(`\nPay this invoice from any Lightning wallet. ${place.mint} keeps these sats for the purse:\n\n${await node.bill(sats)}\n\nWaiting for it.`);
  const until = Date.now() + 15 * 60_000;
  while (Date.now() < until) {
    await pause(5000);
    await node.collect();
    const now = await canSend(node);
    if (now > before) {
      console.log(`The purse can send ${String(now)} sats.`);
      return;
    }
  }
  console.log("Nobody has paid it yet. Run fill again later: a paid invoice is not lost.");
}

/** An invoice from a Lightning address that is not ours, and the place that says whether it was paid. */
async function realInvoice(): Promise<{ hash: string; text: string; msat: bigint; verify: string; name: string }> {
  const code = readCode(process.env.PAY_TO ?? place.payTo);
  if (code.kind !== "address") throw new Error("PAY_TO must be a Lightning address.");
  const { invoice, verify } = await invoiceFrom(await openAddress(code), BigInt(process.env.SATS ?? "1000") * 1000n);
  if (invoice.network !== place.invoices) throw new Error(`This invoice is for ${invoice.network}, not for ${place.invoices}.`);
  if (!verify) throw new Error(`${code.name} cannot tell whether it was paid. Choose another PAY_TO.`);
  return { hash: invoice.hash, text: invoice.text, msat: invoice.msat ?? 0n, verify, name: code.name };
}

/** What an invoice may cost: the market price and one percent. The contract compares it with its oracle once more. */
const Price = z.object({ data: z.object({ amount: z.string() }) });
async function priceOf(msat: bigint): Promise<string> {
  const { data } = Price.parse(await (await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot")).json());
  return String(Math.ceil((Number(msat) / 1e11) * Number(data.amount) * 1.01 * 1e7));
}

type Invoice = Awaited<ReturnType<typeof realInvoice>>;
/** Puts the payer's dollars into the jar. Written down before it leaves, so that no stop can make us forget them. */
async function lock({ hash, text, verify }: Invoice, stroops: string): Promise<{ acceptBy: number }> {
  const quote: Pick<Quote, "contract" | "token" | "provider" | "hash" | "stroops" | "expiresAt" | "acceptSeconds" | "refundSeconds"> = {
    contract: contract(),
    token,
    provider: provider.publicKey(),
    hash,
    stroops,
    expiresAt: (await jar().now()) + 100,
    acceptSeconds: 120,
    refundSeconds: 48 * 3600,
  };
  const made = await jar().buildLock(payer.publicKey(), quote as Quote, text);
  made.transaction.sign(payer);
  kept.open = { hash, invoice: text, verify };
  save();
  done(`$${(Number(stroops) / 1e7).toFixed(2)} waits in the jar`, await jar().sendLock(made.transaction.toXdr()));
  return made;
}

/** Anybody can send dollars home whose time is over. */
async function takeBack(hash: string): Promise<void> {
  const back = await jar().refund(hash, payer.publicKey(), payer.publicKey());
  back.transaction.sign(payer);
  done("The dollars are back with the payer", await jar().sendRefund(back.transaction.toXdr()));
}

/**
 * Brings the payment that is still open to its end, from wherever it stands. Only the ledger says where that is, so it does
 * not matter at which line an earlier run was stopped, or which answer got lost.
 */
async function settle(promise = false): Promise<void> {
  const mine = kept.open;
  if (!mine) return;
  const args = [hashArg(mine.hash), accountArg(payer.publicKey())];
  for (;;) {
    const seen = await jar().readLock(mine.hash, payer.publicKey());
    const now = await jar().now();
    if (seen?.state === "waiting" && promise && now < seen.acceptBy - 10) {
      const operation = [...args, amountArg(seen.amount), timeArg(seen.refundAt)];
      await asProvider("The provider promised to pay, with a tenth of it from its bond", "accept", operation);
    } else if (seen?.state === "waiting" && now < seen.acceptBy + 6) {
      const wait = seen.acceptBy + 6 - now;
      console.log(`waiting ${String(wait)} seconds until the dollars can come back`);
      await pause(wait * 1000);
    } else if (seen?.state === "waiting" || seen?.state === "owed") {
      await takeBack(mine.hash);
    } else if (seen?.state === "accepted") {
      await deliver(mine, args);
    } else {
      if (seen?.state === "paid") console.log(`the receiver's own service says so: ${mine.verify}`);
      // Nothing there, and the transaction can no longer arrive.
      if (!seen) await pause(100_000);
      if (!seen && (await jar().readLock(mine.hash, payer.publicKey()))) continue;
      kept.open = null;
      save();
      return;
    }
  }
}

/** We have promised: the shop is paid, or the dollars go back. Asking the purse again for the same invoice never pays twice. */
async function deliver(mine: NonNullable<typeof kept.open>, args: xdr.ScVal[]): Promise<void> {
  const node = await purse();
  const order = { invoice: mine.invoice, max_fee_msat: 20_000, max_blocks: 144 };
  let said = await node.pay(order);
  const until = Date.now() + 5 * 60_000;
  while (said !== "refused" && (said.status === "pending" || said.status === "none") && Date.now() < until) {
    await pause(1500);
    said = await node.payment(mine.hash);
  }
  if (said !== "refused" && said.status === "succeeded" && said.secret) {
    const claim = await jar().claim(said.secret, payer.publicKey(), provider.publicKey());
    claim.transaction.sign(provider);
    done("Paid over Lightning, and the receiver's secret opened the jar", await jar().sendClaim(claim.transaction.toXdr()));
  } else if (said === "refused" || said.status === "failed") {
    await asProvider("The shop could not be paid, so the dollars went back at once", "give_back", args);
  } else {
    throw new Error("The mint is still at it. Run pay again in a minute.");
  }
}

async function refund(): Promise<void> {
  await settle();
  await open();
  await readyDollars();
  const invoice = await realInvoice();
  const stroops = await priceOf(invoice.msat);
  await agree(`Locking $${(Number(stroops) / 1e7).toFixed(2)} for an invoice of ${invoice.name}. The provider stays silent, so it comes back after two minutes.`);
  await lock(invoice, stroops);
  await settle();
}

async function pay(): Promise<void> {
  // One that was stopped half way is brought to its end, and nothing new begins with it.
  if (kept.open) {
    await agree("A payment is still open. Going on with it: the provider promises, and the purse pays the invoice.");
    await settle(true);
    return;
  }
  await open();
  await readyDollars();
  const invoice = await realInvoice();
  const sats = Number(invoice.msat / 1000n);
  const free = await canSend(await purse());
  if (free < sats) throw new Error(`The purse can send ${String(free)} sats. Run fill first.`);
  const stroops = await priceOf(invoice.msat);
  await agree(`Locking $${(Number(stroops) / 1e7).toFixed(2)} and paying ${String(sats)} sats to ${invoice.name}, who is not us.`);
  await lock(invoice, stroops);
  await settle(true);
}

/** Everything that is left goes to one account. Dollars become XLM first, so the receiver needs no USDC line. */
async function home(to: string): Promise<void> {
  await settle();
  if (!(await balance(to))) throw new Error("That account does not exist on this network yet.");
  await agree(`Sending everything that is left to ${to}. Use your own wallet: an exchange that needs a memo would lose it.`);
  const sats = await canSend(await purse());
  if (sats > 0) console.log(`The purse still has ${String(sats)} sats at ${place.mint}. They stay there: run pay again, or import ${join(folder, `${network}-purse.sqlite`)} later.`);
  const listed = kept.contract ? await jar().provider(provider.publicKey()) : null;
  if (listed) await asProvider("The provider is off the list, and its bond is back", "leave", [accountArg(provider.publicKey())]);
  for (const key of [payer, provider]) {
    const have = await balance(key.publicKey());
    if (!have) continue;
    const steps: xdr.Operation[] = [];
    if (Number(have.usdc ?? 0) > 0) {
      const amount = have.usdc ?? "0";
      const paths = await horizon.strictSendPaths(usdc, amount, [Asset.native()]).call();
      const best = paths.records.sort((a, b) => Number(b.destination_amount) - Number(a.destination_amount))[0];
      if (!best) throw new Error("Nobody buys USDC for XLM right now.");
      const destMin = (Number(best.destination_amount) * 0.97).toFixed(7);
      steps.push(Operation.pathPaymentStrictSend({ sendAsset: usdc, sendAmount: amount, destination: key.publicKey(), destAsset: Asset.native(), destMin, path: through(best) }));
    }
    if (have.usdc !== null) steps.push(Operation.changeTrust({ asset: usdc, limit: "0" }));
    steps.push(Operation.accountMerge({ destination: key === provider ? to : provider.publicKey() }));
    await send(key === provider ? "Everything is home" : "The payer's account is closed", key, [], ...steps);
  }
}

async function show(): Promise<void> {
  const [a, b] = await Promise.all([balance(provider.publicKey()), balance(payer.publicKey())]);
  const line = (x: Awaited<ReturnType<typeof balance>>): string => (x ? `${x.xlm.toFixed(2)} XLM, ${Number(x.usdc ?? 0).toFixed(2)} USDC` : "empty");
  console.log(`network   ${network}`);
  console.log(`address   ${provider.publicKey()}   ${line(a)}`);
  console.log(`payer     ${payer.publicKey()}   ${line(b)}`);
  console.log(`jar       ${kept.contract ?? "not there yet"}`);
  console.log(`keys      ${file}`);
  for (const s of kept.steps) console.log(`  ${s.what}: ${s.tx}`);
  const node = await purse();
  console.log(`purse     ${String(await canSend(node))} sats at ${place.mint}`);
  if (kept.contract) console.log("\nnext: open, fill, refund, pay or home");
  else if ((a?.xlm ?? 0) < NEED_XLM) console.log(`\nnext: send ${String(NEED_XLM + 2)} XLM to the address above, without a memo`);
  else console.log("\nnext: deploy");
}

const [what, to] = process.argv.slice(2);
if (what === undefined) await show();
else if (what === "deploy") await deploy();
else if (what === "open") await open();
else if (what === "fill") await fill(Number(to ?? "3000"));
else if (what === "refund") await refund();
else if (what === "pay") await pay();
else if (what === "home" && to) await home(to);
else console.log("Use: deploy, open, fill, refund, pay, or home and your address.");
