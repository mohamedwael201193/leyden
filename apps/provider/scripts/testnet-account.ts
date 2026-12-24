// Prepares the provider's own account on the test network: XLM for fees and permission to hold USDC.
// Reads PROVIDER_SECRET from the environment and prints only the public address.
import { Keypair } from "@stellar/stellar-sdk";
import { fund, link, send, trustUsdc } from "./testnet.ts";

const secret = process.env.PROVIDER_SECRET;
if (!secret) throw new Error("Set PROVIDER_SECRET first");
const key = Keypair.fromSecret(secret);
await fund(key.publicKey());
const tx = await send(key, trustUsdc());
console.log(`${key.publicKey()} has XLM and can hold USDC: ${link(tx)}`);
