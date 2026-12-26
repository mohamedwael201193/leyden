// One whole payment on the test networks, exactly as a wallet would do it, with a new account made on the spot.
//   pnpm demo                pays the demo shop
//   pnpm demo --refund       the provider stays silent, the payer takes the dollars back after two minutes
//   pnpm demo --gone         the provider stays silent and the payer never comes back. The dollars go home anyway
//   pnpm demo --closed       the "browser" closes after signing, the provider finds the lock by itself
// Uses the live provider. PROVIDER_URL and JAR_CONTRACT point it to your own.
import { checkQuote, checkReceipt, decodeInvoice, Jar, ProviderClient } from "@leyden/pay";
import { Networks } from "@stellar/stellar-sdk";
import { JAR, link, newPayer, PROVIDER_URL, RPC_URL, spotPrice, USDC } from "./testnet.ts";

/** The transaction that last put dollars into an account, and who has sent it. */
async function lastCredit(account: string): Promise<[string, string]> {
  const read = async (url: string): Promise<Record<string, unknown>> => (await (await fetch(url)).json()) as Record<string, unknown>;
  const page = (await read(`https://horizon-testnet.stellar.org/accounts/${account}/effects?order=desc&limit=1`)) as unknown as { _embedded: { records: { _links: { operation: { href: string } } }[] } };
  const operation = await read(page._embedded.records[0]?._links.operation.href ?? "");
  return [String(operation.transaction_hash), String(operation.source_account)];
}

const provider = new ProviderClient(PROVIDER_URL);
const jar = new Jar({
  rpcUrl: RPC_URL,
  networkPassphrase: Networks.TESTNET,
  contract: JAR,
  token: USDC.contractId(Networks.TESTNET),
});
const gone = process.argv.includes("--gone");
const refund = gone || process.argv.includes("--refund");
const closed = process.argv.includes("--closed");
const dollars = process.env.DOLLARS ?? "0.50";

const status = await provider.status();
if (!status.ready && !refund) throw new Error(`The provider is not ready: ${status.reason ?? ""}`);
console.log(`provider ${status.provider} on ${status.network} and ${status.lightning}`);

const payer = await newPayer("60");
console.log(`new payer ${payer.key.publicKey()} bought test USDC: ${link(payer.tx)}`);

const shop = await provider.shopInvoice({ stroops: String(Math.round(Number(dollars) * 1e7)) });
const invoice = decodeInvoice(shop.invoice);
console.log(`${shop.wallet} asks for ${invoice.msat ?? 0n} msat, hash ${invoice.hash}`);

const quote = refund ? await provider.rehearsal(shop.invoice) : await provider.quote(shop.invoice);
const check = checkQuote(invoice, quote, await spotPrice());
if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(" "));
console.log(`quote: ${Number(quote.stroops) / 1e7} USDC, ${check.percent}% above the market`);

const started = Date.now();
const lock = await jar.buildLock(payer.key.publicKey(), quote, shop.invoice, undefined, { withoutPrice: true });
lock.transaction.sign(payer.key);
console.log(`locked: ${link(await jar.sendLock(lock.transaction.toXdr()))}`);

if (refund) {
  const me = payer.key.publicKey();
  if (gone) {
    console.log("the payer goes away and signs nothing more");
    while ((await jar.readLock(quote.hash, me))?.state === "waiting") {
      if (Date.now() - started > 400_000) throw new Error("nobody has sent the dollars home");
      await new Promise((done) => setTimeout(done, 5000));
    }
    const [came, sender] = await lastCredit(me);
    console.log(`home after ${((Date.now() - started) / 1000).toFixed(0)} seconds: ${link(came)}`);
    console.log(`sent by ${sender === status.provider ? "the provider" : sender}, the jar says: ${(await jar.readLock(quote.hash, me))?.state ?? "nothing"}`);
    process.exit(0);
  }
  const wait = lock.acceptBy - (await jar.now()) + 6;
  console.log(`the provider stays silent, waiting ${wait} seconds`);
  await new Promise((done) => setTimeout(done, wait * 1000));
  const back = await jar.refund(quote.hash, payer.key.publicKey(), payer.key.publicKey());
  back.transaction.sign(payer.key);
  console.log(`taken back: ${link(await jar.sendRefund(back.transaction.toXdr()))}`);
  console.log(`the jar says: ${(await jar.readLock(quote.hash, payer.key.publicKey()))?.state ?? "nothing"}`);
} else {
  if (!closed) await provider.pay(quote.id, payer.key.publicKey());
  let shown = 1;
  for await (const p of provider.follow(quote.hash)) {
    for (const s of p.steps.slice(shown)) {
      const proof = s.tx ? link(s.tx) : `secret ${s.secret ?? ""}`;
      console.log(`${s.name} after ${((Date.now() - started) / 1000).toFixed(1)}s: ${proof}`);
    }
    shown = Math.max(shown, p.steps.length);
    if (p.state === "claimed") {
      const secret = p.steps.find((s) => s.secret)?.secret ?? "";
      const [fits, paid] = [await checkReceipt(secret, invoice.hash), await provider.shopIsPaid(shop.check)];
      console.log(`receipt fits the invoice: ${fits}\nthe shop's own wallet says paid: ${paid}, ${shop.check}`);
      if (!fits || !paid) process.exitCode = 1;
    } else if (p.state === "returned" || p.state === "failed") {
      console.log(`${p.state}: ${p.error ?? ""}`);
      process.exitCode = 1;
    }
  }
}
