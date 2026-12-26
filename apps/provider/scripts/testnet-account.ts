// Prepares a provider's own account on the test network: XLM for fees, permission to hold USDC, and test dollars for
// its bond and for receivers. Reads PROVIDER_SECRET from the environment and prints only the public address.
//   pnpm account          at least $40
//   pnpm account 100      at least $100
import { Asset, Horizon, Keypair, Operation } from "@stellar/stellar-sdk";
import { fund, link, send, trustUsdc, USDC } from "./testnet.ts";

const secret = process.env.PROVIDER_SECRET;
if (!secret) throw new Error("Set PROVIDER_SECRET first");
const wanted = Number(process.argv[2] ?? "40");
const key = Keypair.fromSecret(secret);
const us = key.publicKey();
await fund(us);

const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const { balances } = await horizon.loadAccount(us);
const line = balances.find((b) => "asset_issuer" in b && b.asset_issuer === USDC.issuer && b.asset_code === "USDC");
const missing = wanted - Number(line?.balance ?? 0);
const steps = line ? [] : [trustUsdc()];
if (missing > 0) {
  // Bought with free XLM on the test network's own exchange.
  const paths = await horizon.strictReceivePaths([Asset.native()], USDC, missing.toFixed(7)).call();
  const best = Math.min(...paths.records.map((p) => Number(p.source_amount)));
  if (!Number.isFinite(best)) throw new Error("Nobody sells that many test dollars right now. Ask for fewer.");
  steps.push(
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: (best * 1.05).toFixed(7),
      destination: us,
      destAsset: USDC,
      destAmount: missing.toFixed(7),
      path: [],
    }),
  );
}
if (steps.length === 0) console.log(`${us} is ready`);
else console.log(`${us} has XLM and at least $${wanted.toFixed(2)}: ${link(await send(key, ...steps))}`);
