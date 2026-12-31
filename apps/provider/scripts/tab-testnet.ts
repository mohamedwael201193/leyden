// Opens a tab, buys many small things over Lightning from somebody else's wallet, and settles all of it in one transaction.
// Real transactions on the Stellar test network, real payments on the Mutinynet Lightning network. Usage:
//   pnpm demo:tab [how many] [sats for each] [file for the receipts]
import { invoiceFrom, newTabSecret, openAddress, ProviderClient, readCode, TabDesk, tabId, TabWallet } from "@leyden/pay";
import type { TabKey } from "@leyden/pay";
import { writeFileSync } from "node:fs";
import { Networks, rpc } from "@stellar/stellar-sdk";
import { link, newPayer, PROVIDER_URL, RPC_URL, server, spotPrice, TAB, USDC } from "./testnet.ts";

const many = Number(process.argv[2] ?? 25);
const sats = Number(process.argv[3] ?? 21);
const file = process.argv[4];
const shop = process.env.SHOP_ADDRESS ?? "refund@lnurl.mutinynet.com";
const DOLLAR = 10_000_000n;
const dollars = (stroops: bigint): string => `$${(Number(stroops) / 1e7).toFixed(4)}`;
const middle = (all: number[]): number => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;

/** What a transaction has cost its sender, and how much room it takes on the ledger. */
async function costOf(tx: string): Promise<{ xlm: number; bytes: number }> {
  const seen = await server.pollTransaction(tx, { attempts: 20 });
  if (seen.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("the transaction is not there");
  return { xlm: Number(seen.resultXdr.feeCharged) / 1e7, bytes: Buffer.from(seen.envelopeXdr.toXdr("base64"), "base64").length };
}

const provider = new ProviderClient(PROVIDER_URL);
const status = await provider.status();
if (status.tab?.contract !== TAB) throw new Error("this provider keeps no tabs in this contract");
const price = await spotPrice();
const { key } = await newPayer("40");
const me = key.publicKey();
const desk = new TabDesk({ rpcUrl: RPC_URL, networkPassphrase: Networks.TESTNET, contract: TAB, token: USDC.contractId(Networks.TESTNET) });

const tab: TabKey = { contract: TAB, networkPassphrase: Networks.TESTNET, url: PROVIDER_URL, secret: newTabSecret() };
const id = tabId(tab.secret);
const open = await desk.open(me, status.provider, id, DOLLAR, 86_400);
open.transaction.sign(key);
const opened = await desk.send(open.transaction.toXdr());
console.log(`One dollar is on a tab.   ${link(opened)}`);

const address = readCode(shop);
if (address.kind === "invoice") throw new Error("SHOP_ADDRESS must be a Lightning address");
const place = await openAddress(address);
const wallet = new TabWallet(tab);
const took: number[] = [];
/** Hash, secret, and where the receiver's own service says whether it was paid. */
const receipts: [string, string, string | null][] = [];
for (let n = 1; n <= many; n++) {
  // The shop makes a new invoice for every purchase, and this program reads it itself before it signs.
  const { invoice, verify } = await invoiceFrom(place, BigInt(sats) * 1000n);
  const bought = await wallet.buy(invoice.text, DOLLAR / 10n, price);
  took.push(bought.seconds);
  receipts.push([bought.hash, bought.secret, verify]);
  console.log(`${String(n).padStart(3)}  ${String(bought.sats)} sats to ${shop} for ${dollars(bought.stroops)} in ${bought.seconds.toFixed(1)} s, receipt ${bought.secret.slice(0, 12)}…`);
}

const end = await wallet.finish();
if (end.tx === null) throw new Error("the tab is not closed yet");
const [first, last] = [await costOf(opened), await costOf(end.tx)];
const spent = wallet.state?.spent ?? 0n;
console.log(`Settled in one transaction.   ${link(end.tx)}`);
console.log(`${String(many)} purchases, ${dollars(spent)} spent, ${dollars(DOLLAR - spent)} back in the account.`);
console.log(`Middle time ${middle(took).toFixed(1)} s, slowest ${Math.max(...took).toFixed(1)} s.`);
console.log(`Two transactions: ${String(first.bytes + last.bytes)} bytes and ${(first.xlm + last.xlm).toFixed(4)} XLM together, ${((first.bytes + last.bytes) / many).toFixed(0)} bytes a purchase.`);
if (file !== undefined) {
  writeFileSync(file, `${JSON.stringify({ open: opened, close: end.tx, payer: me, count: many, sats, middle: middle(took), slowest: Math.max(...took), receipts }, null, 1)}\n`);
}
