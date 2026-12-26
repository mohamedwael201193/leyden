// What an AI agent sees, without an AI: this script opens a tab with a new account, starts the real server (MCP) with nothing but
// the key of that tab, and calls its tools. Real payments on the test networks. The shop is the demo shop of this repository.
//   pnpm demo:agent
import { newTabSecret, ProviderClient, TabDesk, tabId } from "@leyden/pay";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Networks } from "@stellar/stellar-sdk";
import { fileURLToPath } from "node:url";
import { link, newPayer, PROVIDER_URL, RPC_URL, TAB, USDC } from "../../../apps/provider/scripts/testnet.ts";

const { key } = await newPayer("40");
const { provider } = await new ProviderClient(PROVIDER_URL).status();
const desk = new TabDesk({ rpcUrl: RPC_URL, networkPassphrase: Networks.TESTNET, contract: TAB, token: USDC.contractId(Networks.TESTNET) });
const secret = newTabSecret();
const open = await desk.open(key.publicKey(), provider, tabId(secret), 10_000_000n, 86_400);
open.transaction.sign(key);
console.log(`A person puts one dollar on a tab: ${link(await desk.send(open.transaction.toXdr()))}`);
console.log("The agent gets the key of the tab. It has no account on Stellar and no coins.\n");

const client = new Client({ name: "demo", version: "1.0.0" });
const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
await client.connect(new StdioClientTransport({ command: process.execPath, args: [main], env: { ...(process.env as Record<string, string>), LEYDEN_ALLOWANCE: "", LEYDEN_TAB: JSON.stringify({ tab: TAB, provider: PROVIDER_URL, secret }) } }));

async function use(name: string, args: Record<string, unknown> = {}): Promise<void> {
  const answer = await client.callTool({ name, arguments: args }, undefined, { timeout: 90_000 });
  const text = (answer.content as { text: string }[])[0]?.text ?? "";
  // Invoices and secrets are long, and nobody reads them here.
  const short = text.replace(/\s+/g, " ").replace(/(ln[a-z0-9]{12})[a-z0-9]{60,}/g, "$1…").replace(/([0-9a-f]{8})[0-9a-f]{56}/g, "$1…");
  console.log(`> ${name} ${JSON.stringify(args)}\n  ${answer.isError === true ? "refused: " : ""}${short}\n`);
}

await use("allowance");
await use("buy_from_web", { url: `${PROVIDER_URL}/api/richard/29`, most_dollars: 0.02 });
await use("buy_from_web", { url: `${PROVIDER_URL}/api/richard/30`, most_dollars: 0.02 });
await use("pay_address", { address: "refund@lnurl.mutinynet.com", dollars: 0.05, most_dollars: 0.06 });
await use("buy_from_web", { url: `${PROVIDER_URL}/api/richard/31`, most_dollars: 0.001 });
await use("pay_address", { address: "refund@lnurl.mutinynet.com", dollars: 5, most_dollars: 6 });
await use("allowance");
await client.close();
