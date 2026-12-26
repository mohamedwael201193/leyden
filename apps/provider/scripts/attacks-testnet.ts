// Eight thefts, sent for real. A wallet tries every call first and never sends one that fails. Here the calls go out anyway,
// so the ledger keeps eight failed transactions that anybody can look up.
//   pnpm demo:attacks
import { accountArg, amountArg, billArg, countArg, hashArg, Jar, LedgerError, newTabSecret, ProviderClient, readContractError, TabDesk, tabId, timeArg, toHex, voucherWords } from "@leyden/pay";
import type { Voucher } from "@leyden/pay";
import { Contract, Keypair, Networks, Operation, rpc, SorobanDataBuilder, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { createHash, randomBytes } from "node:crypto";
import { JAR, link, newPayer, PROVIDER_URL, RPC_URL, server, TAB, USDC } from "./testnet.ts";

const jar = new Jar({ rpcUrl: RPC_URL, networkPassphrase: Networks.TESTNET, contract: JAR, token: USDC.contractId(Networks.TESTNET) });
const contract = new Contract(JAR);
const provider = new ProviderClient(PROVIDER_URL);
const thief: Keypair = (await newPayer("60")).key;
const me = accountArg(thief.publicKey());

const draft = async (operation: xdr.Operation, change: (b: TransactionBuilder) => TransactionBuilder = (b) => b) =>
  change(new TransactionBuilder(await server.getAccount(thief.publicKey()), { fee: "2000000", networkPassphrase: Networks.TESTNET }).addOperation(operation).setTimeout(60)).build();

/** The entries of the ledger that a call which works would look at. */
async function looksAt(...calls: xdr.Operation[]): Promise<{ only: xdr.LedgerKey[]; write: xdr.LedgerKey[] }> {
  const found = { only: new Map<string, xdr.LedgerKey>(), write: new Map<string, xdr.LedgerKey>() };
  for (const call of calls) {
    const seen = await server.simulateTransaction(await draft(call));
    if (!rpc.Api.isSimulationSuccess(seen)) throw new Error("a question to the contract failed");
    for (const k of seen.transactionData.getReadOnly()) found.only.set(k.toXdr("base64"), k);
    for (const k of seen.transactionData.getReadWrite()) found.write.set(k.toXdr("base64"), k);
  }
  for (const k of found.write.keys()) found.only.delete(k);
  return { only: [...found.only.values()], write: [...found.write.values()] };
}

/** Signs a call that cannot work, sends it all the same, and says what the ledger made of it. */
async function steal(what: string, name: string, args: xdr.ScVal[], like: xdr.Operation[], from = contract): Promise<void> {
  const call = new xdr.InvokeContractArgs({ contractAddress: from.address().toScAddress(), functionName: name, args });
  const operation = Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(call),
    // The thief gives every permission that the call could ask for. That is not what stops it.
    auth: [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call), subInvocations: [] }),
      }),
    ],
  });
  const tried = await server.simulateTransaction(await draft(operation));
  const why = rpc.Api.isSimulationError(tried) ? readContractError(tried.error) : null;
  if (!(why instanceof LedgerError)) throw new Error(`${what}: this one would have worked`);
  const { only, write } = await looksAt(...like);
  const data = new SorobanDataBuilder().setFootprint(only, write).setResources(40_000_000, 120_000, 20_000).setResourceFee(20_000_000).build();
  const tx = await draft(operation, (b) => b.setSorobanData(data));
  tx.sign(thief);
  const sent = await server.sendTransaction(tx);
  if (sent.status !== "PENDING") throw new Error(`${what}: the network did not take the transaction (${sent.status}, ${sent.errorResult?.result.type ?? ""})`);
  let seen = await server.getTransaction(sent.hash);
  for (let i = 0; i < 40 && seen.status === rpc.Api.GetTransactionStatus.NOT_FOUND; i++) {
    await new Promise((done) => setTimeout(done, 1000));
    seen = await server.getTransaction(sent.hash);
  }
  const failed = seen.status === rpc.Api.GetTransactionStatus.FAILED;
  console.log(`${failed ? "failed " : "WORKED "} ${what}\n         ${why.message}\n         ${link(sent.hash)}`);
  if (!failed) process.exitCode = 1;
}

// A real bill of the demo shop, and a real quote for it.
const bill = await provider.shopInvoice({ stroops: "15000000", item: "espresso" });
const quote = await provider.quote(bill.invoice);
const now = await jar.now();
const payWith = (text: string, stroops: bigint): xdr.ScVal[] => [
  me, accountArg(quote.provider), amountArg(stroops), billArg(text), timeArg(now + 120), timeArg(now + 172_800), countArg(250),
];
const honest = contract.call("pay", ...payWith(bill.invoice, BigInt(quote.stroops)));
const at = bill.invoice.length - 40;
const forged = bill.invoice.slice(0, at) + (bill.invoice[at] === "q" ? "p" : "q") + bill.invoice.slice(at + 1);
await steal("one letter of the shop's bill is another", "pay", payWith(forged, BigInt(quote.stroops)), [honest]);
await steal("a tenth more than the market price", "pay", payWith(bill.invoice, (BigInt(quote.stroops) * 11n) / 10n), [honest]);

// The last payment that was finished. Its secret is public.
const last = (await Promise.all((await provider.latest(20)).filter((p) => p.state === "claimed").map((p) => provider.payment(p.hash)))).find((p) => p.payer);
const secret = last?.steps.find((s) => s.name === "shop_paid")?.secret;
if (!last?.payer || !secret) throw new Error("there is no finished payment to try it on");
const lock = await jar.readLock(last.hash, last.payer);
const guess = randomBytes(32);
const payer = accountArg(last.payer);
const get = (hash: string): xdr.Operation => contract.call("get", hashArg(hash), payer);
await steal("a guess in place of the shop's secret", "claim", [payer, hashArg(guess.toString("hex"))], [get(createHash("sha256").update(guess).digest("hex"))]);
await steal("the secret of a finished payment, once more", "claim", [payer, hashArg(secret)], [get(last.hash)]);
await steal("the dollars of a finished payment, back to the payer", "refund", [hashArg(last.hash), payer], [
  get(last.hash), contract.call("receipt", hashArg(last.hash), hashArg(lock?.bill?.node ?? "")),
]);

// A tab whose provider is the thief. The payer has signed for ten cents, and the thief has never paid the shop.
const desk = new TabDesk({ rpcUrl: RPC_URL, networkPassphrase: Networks.TESTNET, contract: TAB, token: USDC.contractId(Networks.TESTNET) });
const victim: Keypair = (await newPayer("60")).key;
const pen = newTabSecret();
const id = tabId(pen);
const open = await desk.open(victim.publicKey(), thief.publicKey(), id, 10_000_000n, 86_400);
open.transaction.sign(victim);
await desk.send(open.transaction.toXdr());
const words = { spent: "0", count: 0, more: "1000000", hash: quote.hash };
const place = { networkPassphrase: Networks.TESTNET, contract: TAB, id };
const voucher: Voucher = { ...words, signature: toHex(Keypair.fromSecret(pen).sign(voucherWords(place, words))) };
const tabs = new Contract(TAB);
/** The arguments as the thief wants them. The honest call only says which entries of the ledger are looked at. */
const closing = (v: Voucher, s: string | null): xdr.ScVal[] => {
  const body = desk.closing(id, v, s).body;
  if (body.type !== "invokeHostFunction" || body.invokeHostFunctionOp.hostFunction.type !== "hostFunctionTypeInvokeContract") throw new Error("this is no call");
  return body.invokeHostFunctionOp.hostFunction.invokeContract.args;
};
const fair = [desk.closing(id, voucher, null)];
await steal("a provider writes a larger amount on the payer's voucher", "close", closing({ ...voucher, more: "9000000" }, null), fair, tabs);
await steal("a provider that has not paid the shop guesses its secret", "close", closing(voucher, guess.toString("hex")), fair, tabs);
await steal("the payer takes the dollars back while the provider still has time", "refund", [hashArg(id)], fair, tabs);
