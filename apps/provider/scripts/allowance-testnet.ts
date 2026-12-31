// An account gives an allowance to a second key, and that key tries everything it should not be able to do.
//   pnpm demo:allowance
// All accounts are new. The account's own code is OpenZeppelin's smart account, the kind that opens with a fingerprint on
// the site. Here its owner is an ordinary key, so that a script can play the whole story.
import { allowancePayer, checkQuote, dollarsToMsat, endAllowance, giveAllowance, invoiceFrom, Jar, LedgerError, openAddress, prepareCall, ProviderClient, readCode, sendAndWait, signAsKey, signerArg } from "@leyden/pay";
import type { AllowanceKey, SmartPayer } from "@leyden/pay";
import { Address, Contract, Keypair, nativeToScVal, Networks, Operation, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { ALLOWANCE, fund, JAR, link, newPayer, PROVIDER_URL, RPC_URL, server, spotPrice, USDC } from "./testnet.ts";

/** OpenZeppelin's smart account, stellar-accounts 0.8.0, as it is on the network. */
const ACCOUNT_CODE = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const passphrase = Networks.TESTNET;
const token = USDC.contractId(passphrase);
const jar = new Jar({ rpcUrl: RPC_URL, networkPassphrase: passphrase, contract: JAR, token });
const provider = new ProviderClient(PROVIDER_URL);
const ledger = async (): Promise<number> => (await server.getLatestLedger()).sequence;
const soon = async (): Promise<number> => (await jar.now()) + 90;

const [owner, helper] = await Promise.all([newPayer("60").then((p) => p.key), Promise.resolve(Keypair.random())]);
await fund(helper.publicKey());

// The account, opened by its owner's key.
const birth = await prepareCall(server, {
  source: await server.getAccount(owner.publicKey()),
  operation: Operation.createCustomContract({
    address: new Address(owner.publicKey()),
    wasmHash: Buffer.from(ACCOUNT_CODE, "hex"),
    salt: randomBytes(32),
    constructorArgs: [xdr.ScVal.scvVec([signerArg(ALLOWANCE, owner.publicKey())]), xdr.ScVal.scvMap([])],
  }),
  networkPassphrase: passphrase,
  validUntil: await soon(),
  permission: "create",
});
birth.sign(owner);
const born = await server.getTransaction(await sendAndWait(server, birth));
if (born.status !== rpc.Api.GetTransactionStatus.SUCCESS || !born.returnValue) throw new Error("the account was not opened");
const account = scValToNative(born.returnValue) as string;
console.log(`account ${account}`);

const asOwner = (rule = 0): SmartPayer => ({
  feePayer: owner.publicKey(),
  signAuth: async (e) => signAsKey(e, { account, allowance: ALLOWANCE, rule, secret: owner.secret() }, passphrase, (await ledger()) + 100),
});
async function send(from: Keypair, operation: xdr.Operation, permission: Parameters<typeof prepareCall>[1]["permission"], smart?: SmartPayer): Promise<{ tx: string; value: unknown }> {
  const t = await prepareCall(server, {
    source: await server.getAccount(from.publicKey()),
    operation,
    networkPassphrase: passphrase,
    validUntil: await soon(),
    permission,
    ...(smart ? { smart: { address: account, signAuth: smart.signAuth } } : {}),
  });
  t.sign(from);
  const tx = await sendAndWait(server, t);
  // Several machines answer for this address, and one of them can still be a ledger behind the one that said yes.
  const seen = await server.pollTransaction(tx, { attempts: 20 });
  return { tx, value: seen.status === rpc.Api.GetTransactionStatus.SUCCESS && seen.returnValue ? scValToNative(seen.returnValue) : null };
}
const transfer = (from: string, to: string, stroops: bigint): xdr.Operation =>
  new Contract(token).call("transfer", new Address(from).toScVal(), new Address(to).toScVal(), nativeToScVal(stroops, { type: "i128" }));
const pay = { contract: token, function: "transfer" };
await send(owner, transfer(owner.publicKey(), account, 40_000_000n), pay);

const terms = { jar: JAR, limit: 15_000_000n, periodSeconds: 86_400, mostOver: 250, shops: [] };
const given = await send(owner, giveAllowance(account, ALLOWANCE, helper.publicKey(), terms), { contract: account, function: "add_context_rule" }, asOwner());
const key: AllowanceKey = { account, allowance: ALLOWANCE, rule: (given.value as { id: number }).id, secret: helper.secret() };
console.log(`$1.50 a day for the key ${helper.publicKey()}: ${link(given.tx)}`);

/** The key pays an address that is not ours. */
async function payFrom(dollars: number): Promise<string> {
  const code = readCode("refund@lnurl.mutinynet.com");
  if (code.kind === "invoice") throw new Error("not an address");
  const price = await spotPrice();
  const { invoice } = await invoiceFrom(await openAddress(code), dollarsToMsat(String(Math.round(dollars * 1e7)), Number(price)));
  const quote = await provider.quote(invoice.text);
  const check = checkQuote(invoice, quote, price);
  if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(" "));
  const lock = await jar.buildLock(account, quote, invoice.text, allowancePayer(key, passphrase, ledger));
  lock.transaction.sign(helper);
  const tx = await jar.sendLock(lock.transaction.toXdr());
  await provider.pay(quote.id, account);
  for await (const p of provider.follow(quote.hash)) if (p.state === "claimed") return tx;
  throw new Error("the payment did not end");
}
async function refused(what: string, job: () => Promise<unknown>): Promise<void> {
  try {
    await job();
    console.log(`WRONG  ${what}: it was allowed`);
    process.exitCode = 1;
  } catch (e) {
    if (!(e instanceof LedgerError)) throw e;
    console.log(`ok     ${what}: ${e.message}`);
  }
}

console.log(`paid $1 of the allowance: ${link(await payFrom(1))}`);
console.log(`left today: $${(Number((await jar.allowance(key))?.left ?? 0n) / 1e7).toFixed(2)}`);
const asKey = allowancePayer(key, passphrase, ledger);
await refused("pay another dollar on the same day", () => payFrom(1));
await refused("send a dollar to somebody", () => send(helper, transfer(account, owner.publicKey(), 1n), pay, asKey));
await refused("send a dollar to the jar without a bill", () => send(helper, transfer(account, JAR, 1n), pay, asKey));
await refused("raise its own limit", () =>
  send(helper, giveAllowance(account, ALLOWANCE, helper.publicKey(), { ...terms, limit: 10n ** 12n }), { contract: account, function: "add_context_rule" }, asKey));
const ended = await send(owner, endAllowance(account, key.rule), { contract: account, function: "remove_context_rule" }, asOwner());
console.log(`the owner took the allowance away: ${link(ended.tx)}`);
await refused("pay anything after that", () => payFrom(0.5));
