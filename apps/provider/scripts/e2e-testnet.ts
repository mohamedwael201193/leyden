// One whole payment against a running provider, exactly as a wallet would do it.
//   PROVIDER_URL=http://localhost:8787 JAR_CONTRACT=C... node scripts/e2e-testnet.ts            pays the shop
//   ... node scripts/e2e-testnet.ts --refund     the provider stays silent, the payer takes the dollars back
//   ... node scripts/e2e-testnet.ts --closed     the "browser" closes after signing, the provider finds the lock
import { checkQuote, checkReceipt, decodeInvoice, Jar, ProviderClient } from "@leyden/pay";
import { Networks } from "@stellar/stellar-sdk";
import { link, newPayer, RPC_URL, USDC } from "./testnet.ts";

const contract = process.env.JAR_CONTRACT;
if (!contract) throw new Error("Set JAR_CONTRACT to the jar's address");
const provider = new ProviderClient(process.env.PROVIDER_URL ?? "http://localhost:8787");
const jar = new Jar({
  rpcUrl: RPC_URL,
  networkPassphrase: Networks.TESTNET,
  contract,
  token: USDC.contractId(Networks.TESTNET),
});
const refund = process.argv.includes("--refund");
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

const spot = (await (await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot")).json()) as { data: { amount: string } };
const quote = refund ? await provider.rehearsal(shop.invoice) : await provider.quote(shop.invoice);
const check = checkQuote(invoice, quote, spot.data.amount);
if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(" "));
console.log(`quote: ${Number(quote.stroops) / 1e7} USDC, ${check.percent}% above the market`);

const started = Date.now();
const lock = await jar.buildLock(payer.key.publicKey(), quote);
lock.transaction.sign(payer.key);
console.log(`locked: ${link(await jar.sendLock(lock.transaction.toXdr()))}`);

if (refund) {
  const wait = lock.acceptBy - (await jar.now()) + 6;
  console.log(`the provider stays silent, waiting ${wait} seconds`);
  await new Promise((done) => setTimeout(done, wait * 1000));
  const back = await jar.refund(quote.hash, payer.key.publicKey());
  back.transaction.sign(payer.key);
  console.log(`taken back: ${link(await jar.sendRefund(back.transaction.toXdr()))}`);
  console.log(`the jar says: ${(await jar.readLock(quote.hash))?.state ?? "nothing"}`);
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
      console.log(`receipt fits the invoice: ${await checkReceipt(secret, invoice.hash)}`);
      console.log(`the shop's own wallet says paid: ${await provider.shopIsPaid(shop.check)}`);
    } else if (p.state === "returned" || p.state === "failed") {
      console.log(`${p.state}: ${p.error ?? ""}`);
      process.exitCode = 1;
    }
  }
}
