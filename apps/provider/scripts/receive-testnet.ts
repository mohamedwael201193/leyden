// Receives a Lightning payment as dollars on Stellar, with a new account and a secret made on the spot.
//   pnpm demo:receive             our demo customer pays the code
//   pnpm demo:receive --wait      shows the code and waits for a wallet of yours to pay it
//   pnpm demo:receive --silent    the receiver never opens the jar, so everything goes back after five minutes
import { checkOffer, Jar, newSecret, ProviderClient, whyNotTake } from "@leyden/pay";
import { Networks } from "@stellar/stellar-sdk";
import { JAR, link, newPayer, PROVIDER_URL, RPC_URL, spotPrice, USDC } from "./testnet.ts";

const provider = new ProviderClient(PROVIDER_URL);
const token = USDC.contractId(Networks.TESTNET);
const jar = new Jar({ rpcUrl: RPC_URL, networkPassphrase: Networks.TESTNET, contract: JAR, token });
const [wait, silent] = [process.argv.includes("--wait"), process.argv.includes("--silent")];

const status = await provider.status();
if (!status.ready) throw new Error(`The provider is not ready: ${status.reason ?? ""}`);
const receiver = await newPayer("5");
console.log(`new receiver ${receiver.key.publicKey()} can hold USDC: ${link(receiver.tx)}`);

const { secret, hash } = await newSecret();
const asked = { hash, stroops: "10000000", payee: receiver.key.publicKey() };
const offer = await provider.receive(asked);
const check = checkOffer(offer, asked, await spotPrice(), { nodeId: status.nodeId ?? null, contract: JAR, token });
if (!check.ok) throw new Error(check.problems.map((p) => p.message).join(" "));
console.log(`$1.00 for ${String(offer.sats)} sats. The provider knows only the hash ${hash}`);

let paidBy: string | null = null;
if (wait) console.log(`pay this from any Mutinynet wallet:\n${offer.invoice}`);
else {
  paidBy = await provider.demoPay(hash);
  console.log("the demo customer is paying from its wallet at a public mint");
}

let started = 0;
for await (const r of provider.followReceipt(hash)) {
  if (r.state === "held" && started === 0) {
    started = Date.now();
    console.log("the Lightning payment is held at the provider, which cannot take it without the secret");
  }
  if (r.state === "locked") {
    console.log(`the provider locked the dollars: ${link(r.steps.find((s) => s.name === "locked")?.tx ?? "")}`);
    if (silent) {
      console.log("the receiver stays silent on purpose");
      continue;
    }
    const held = await jar.readLock(hash, offer.provider);
    const why = whyNotTake(held, offer, await jar.now());
    if (why) throw new Error(why);
    const claim = await jar.claim(secret, offer.provider, receiver.key.publicKey(), held?.acceptBy);
    claim.transaction.sign(receiver.key);
    const tx = await jar.sendClaim(claim.transaction.toXdr());
    console.log(`the receiver opened the jar${started ? ` ${((Date.now() - started) / 1000).toFixed(1)} s after the payment arrived` : ""}: ${link(tx)}`);
  }
  if (r.state === "settled") console.log("only now, with the secret in public, could the provider take the Lightning payment");
  if (r.state === "returned") console.log(`the dollars went back first: ${link(r.steps.find((s) => s.name === "returned")?.tx ?? "")}\nand then the Lightning payment went back to its payer`);
  if (r.state === "expired" || r.state === "failed") {
    console.log(`${r.state}: ${r.error ?? "nobody paid the code"}`);
    process.exitCode = 1;
  }
}
console.log(`the jar says: ${(await jar.readLock(hash, offer.provider))?.state ?? "nothing"}`);
if (paidBy !== null) console.log(`the payer's own wallet service tells how it went: ${paidBy}`);
