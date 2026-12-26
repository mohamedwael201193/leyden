// Puts the released jar on the Stellar main network and proves it with real money: one refund and one payment.
//   pnpm mainnet:proof                 shows the address to fund, what is there and what comes next
//   pnpm mainnet:proof deploy          uploads the released file, byte for byte, and creates the jar
//   pnpm mainnet:proof refund          locks $0.50, promises nothing, waits two minutes and takes it back
//   pnpm mainnet:proof pay             locks dollars for a real invoice, waits until somebody pays it, opens the jar
//   pnpm mainnet:proof home G...       sends everything that is left to your own account
// NETWORK=testnet rehearses the same steps with free money. SATS and PAY_TO change the invoice.
// The two keys are made on this computer, in ~/.leyden, and never leave it.
import { accountArg, amountArg, hashArg, invoiceFrom, Jar, openAddress, prepareCall, readCode, sendAndWait, timeArg } from "@leyden/pay";
import type { Quote } from "@leyden/pay";
import { Address, Asset, Contract, Horizon, Keypair, nativeToScVal, Networks, Operation, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import type { xdr } from "@stellar/stellar-sdk";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { z } from "zod";

const RELEASE = "https://github.com/mohamedwael201193/leyden/releases/download/jar-v1.0.0_contracts_jar_jar_pkg1.0.0_cli30.1.0/jar_v1.0.0.wasm";
const RELEASE_HASH = "0183d08ebc9e28ec27303a6f2142e9f73438dd4754fb3b043bba111c15b8e117";
const PLACES = {
  mainnet: {
    passphrase: Networks.PUBLIC,
    rpc: "https://mainnet.sorobanrpc.com",
    horizon: "https://horizon.stellar.org",
    issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    explorer: "public",
    payTo: "bitcoinbeach@blink.sv",
    invoices: "mainnet",
    /** Reflector, the price oracle on Stellar, and the number of this bitcoin network in the contract. */
    oracle: "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
    bitcoin: 0,
  },
  testnet: {
    passphrase: Networks.TESTNET,
    rpc: "https://soroban-testnet.stellar.org",
    horizon: "https://horizon-testnet.stellar.org",
    issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    explorer: "testnet",
    payTo: "refund@lnurl.mutinynet.com",
    invoices: "signet",
    oracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
    bitcoin: 1,
  },
} as const;
const network = z.enum(["mainnet", "testnet"]).parse(process.env.NETWORK ?? "mainnet");
const place = PLACES[network];
const rpcUrl = process.env.STELLAR_RPC_URL ?? place.rpc;
const NEED_XLM = 30;
const DOLLAR = "1.0000000";

const Kept = z.object({
  provider: z.string(),
  payer: z.string(),
  contract: z.string().nullable().default(null),
  /** A lock that is still open, so that a stopped run can be picked up. */
  open: z
    .object({ hash: z.string(), stroops: z.string(), refundAt: z.number(), verify: z.string(), invoice: z.string(), promised: z.boolean() })
   .nullable().default(null),
  steps: z.array(z.object({ what: z.string(), tx: z.string() })).default([]),
});
const folder = join(homedir(), ".leyden");
const file = join(folder, `${network}.json`);
const kept = Kept.parse(existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { provider: Keypair.random().secret(), payer: Keypair.random().secret() });
const save = (): void => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, JSON.stringify(kept, null, 2), { mode: 0o600 });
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
async function asProvider(what: string, name: "accept" | "give_back" | "open", args: xdr.ScVal[]): Promise<void> {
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

async function deploy(): Promise<void> {
  if (kept.contract) {
    console.log(`The jar is already there: ${kept.contract}`);
    return;
  }
  const wasm = Buffer.from(await (await fetch(RELEASE)).arrayBuffer());
  const hash = createHash("sha256").update(wasm).digest("hex");
  if (hash !== RELEASE_HASH) throw new Error("The released file is not the one that was tested.");
  const have = await balance(provider.publicKey());
  if (!have || have.xlm < 16) throw new Error(`Send XLM to ${provider.publicKey()} first.`);
  await agree(`Uploading the contract (${String(wasm.length)} bytes, about 12 XLM) and creating the jar.`);
  // An upload that already happened is not paid twice.
  const known = await server.getContractWasmByHash(hash, "hex").catch(() => null);
  if (!known) await host("The released file is on the network", Operation.uploadContractWasm({ wasm }), 20);
  const create = Operation.createCustomContract({
    address: new Address(provider.publicKey()),
    wasmHash: Buffer.from(hash, "hex"),
    salt: randomBytes(32),
    constructorArgs: [accountArg(token), nativeToScVal(place.bitcoin, { type: "u32" }), accountArg(place.oracle)],
  });
  kept.contract = z.string().regex(/^C[A-Z2-7]{55}$/).parse(await host("The jar exists", create, 5));
  save();
  console.log(`the jar: ${kept.contract}`);
}

type Path = Horizon.ServerApi.PaymentPathRecord;
/** The best price often goes through another token, and the payment has to name the same one. */
const through = (p: Path): Asset[] => p.path.map((a) => (a.asset_type === "native" ? Asset.native() : new Asset(a.asset_code, a.asset_issuer)));

/** The payer's own account, with one dollar bought on Stellar's exchange. */
async function readyPayer(): Promise<void> {
  if (Number((await balance(payer.publicKey()))?.usdc ?? 0) > 0) return;
  const paths = await horizon.strictReceivePaths([Asset.native()], usdc, DOLLAR).call();
  const best = paths.records.sort((a, b) => Number(a.source_amount) - Number(b.source_amount))[0];
  if (!best) throw new Error("Nobody sells USDC for XLM right now.");
  const cost = Number(best.source_amount);
  await agree(`Opening the payer's account and buying $1.00 of USDC for about ${cost.toFixed(2)} XLM.`);
  await send(
    "The payer has its dollar",
    provider,
    [payer],
    Operation.createAccount({ destination: payer.publicKey(), startingBalance: "3" }),
    Operation.changeTrust({ asset: usdc }),
    Operation.changeTrust({ asset: usdc, source: payer.publicKey() }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: (cost * 1.03).toFixed(7),
      destination: payer.publicKey(),
      destAsset: usdc,
      destAmount: DOLLAR,
      path: through(best),
    }),
  );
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

async function lock(hash: string, stroops: string, bill: string): Promise<{ acceptBy: number; refundAt: number }> {
  const now = await jar().now();
  const quote: Pick<Quote, "contract" | "token" | "provider" | "hash" | "stroops" | "expiresAt" | "acceptSeconds" | "refundSeconds"> = {
    contract: contract(),
    token,
    provider: provider.publicKey(),
    hash,
    stroops,
    expiresAt: now + 100,
    acceptSeconds: 120,
    refundSeconds: 48 * 3600,
  };
  const made = await jar().buildLock(payer.publicKey(), quote as Quote, bill);
  made.transaction.sign(payer);
  done(`$${(Number(stroops) / 1e7).toFixed(2)} waits in the jar`, await jar().sendLock(made.transaction.toXdr()));
  return made;
}

async function refund(): Promise<void> {
  contract();
  await readyPayer();
  const invoice = await realInvoice();
  await agree(`Locking $0.50 for an invoice of ${invoice.name}. The provider stays silent, so it comes back after two minutes.`);
  const { acceptBy } = await lock(invoice.hash, "5000000", invoice.text);
  const wait = acceptBy - (await jar().now()) + 6;
  console.log(`waiting ${String(wait)} seconds`);
  await pause(wait * 1000);
  const back = await jar().refund(invoice.hash, payer.publicKey(), payer.publicKey());
  back.transaction.sign(payer);
  done("The dollars are back with the payer", await jar().sendRefund(back.transaction.toXdr()));
}

const Price = z.object({ data: z.object({ amount: z.string() }) });
const Told = z.object({ settled: z.literal(true), preimage: z.string().regex(/^[0-9a-f]{64}$/i) });

async function pay(): Promise<void> {
  contract();
  await readyPayer();
  if (!kept.open) {
    const invoice = await realInvoice();
    const price = Price.parse(await (await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot")).json());
    const stroops = String(Math.ceil((Number(invoice.msat) / 1e11) * Number(price.data.amount) * 1.01 * 1e7));
    await agree(
      `Locking $${(Number(stroops) / 1e7).toFixed(2)} for ${String(invoice.msat / 1000n)} sats to ${invoice.name}. Have a Lightning wallet with those sats ready.`,
    );
    const { refundAt } = await lock(invoice.hash, stroops, invoice.text);
    kept.open = { hash: invoice.hash, stroops, refundAt, verify: invoice.verify, invoice: invoice.text, promised: false };
    save();
  }
  const open = kept.open;
  if (!open.promised) {
    await asProvider("The provider promised to pay", "accept", [hashArg(open.hash), accountArg(payer.publicKey()), amountArg(open.stroops), timeArg(open.refundAt)]);
    open.promised = true;
    save();
  }
  console.log(`\nPay this invoice from any Lightning wallet:\n\n${open.invoice}\n\nWaiting for its receipt.`);
  const until = Date.now() + 20 * 60_000;
  while (Date.now() < until) {
    await pause(3000);
    const answer: unknown = await fetch(open.verify)
      .then((r) => r.json())
      .catch(() => null);
    const told = Told.safeParse(answer);
    if (!told.success) continue;
    const secret = told.data.preimage.toLowerCase();
    if (createHash("sha256").update(Buffer.from(secret, "hex")).digest("hex") !== open.hash) throw new Error("The receipt does not belong to this invoice.");
    const claim = await jar().claim(secret, payer.publicKey(), provider.publicKey());
    claim.transaction.sign(provider);
    done("Paid over Lightning, and its receipt opened the jar", await jar().sendClaim(claim.transaction.toXdr()));
    console.log(`the receiver's own service says so: ${open.verify}`);
    kept.open = null;
    save();
    return;
  }
  await asProvider("Nobody paid in twenty minutes, so the dollars went back", "give_back", [hashArg(open.hash), accountArg(payer.publicKey())]);
  kept.open = null;
  save();
}

/** Everything that is left goes to one account. Dollars become XLM first, so the receiver needs no USDC line. */
async function home(to: string): Promise<void> {
  if (kept.open) throw new Error("A payment is still open. Run pay again first.");
  if (!(await balance(to))) throw new Error("That account does not exist on this network yet.");
  await agree(`Sending everything that is left to ${to}. Use your own wallet: an exchange that needs a memo would lose it.`);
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
  if (kept.contract) console.log("\nnext: refund, pay or home");
  else if ((a?.xlm ?? 0) < NEED_XLM) console.log(`\nnext: send ${String(NEED_XLM + 5)} XLM to the address above, without a memo`);
  else console.log("\nnext: deploy");
}

const [what, to] = process.argv.slice(2);
if (what === undefined) await show();
else if (what === "deploy") await deploy();
else if (what === "refund") await refund();
else if (what === "pay") await pay();
else if (what === "home" && to) await home(to);
else console.log("Use: deploy, refund, pay, or home and your address.");
