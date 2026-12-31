// Helpers for throwaway accounts on the Stellar test network. Keys stay in memory.
import { LedgerError, sendAndWait } from "@leyden/pay";
import { Asset, Keypair, Networks, Operation, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import type { xdr } from "@stellar/stellar-sdk";

export const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
export const server = new rpc.Server(RPC_URL);
export const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
/** The jar and the provider that are live now. Point both somewhere else to test your own. */
export const JAR = process.env.JAR_CONTRACT ?? "CASIBNORODA3LW6LE32VKPWM64UAUWBBEENU6J3S2QDYN3MQHOF56P7H";
/** Keeps tabs for small purchases, `contracts/tab`. */
export const TAB = process.env.TAB_CONTRACT ?? "CCC3LOBZF234XBURTT6AILI4N7EQNCLWRRJCQIRQLU6PHSCXMEPN6ZPK";
/** The contract behind allowances, `contracts/allowance`. */
export const ALLOWANCE = process.env.ALLOWANCE_CONTRACT ?? "CCT6XQFLCFDBNRK7TOEMOKSOJYUCXMBWAMMDWJ5F7PZTXIQCWCEQ6ZTU";
export const PROVIDER_URL = process.env.PROVIDER_URL ?? (await openRoad());
/** Some networks cannot reach the provider's host. The site passes the same requests on. */
async function openRoad(): Promise<string> {
  const [straight, side] = ["https://leyden-provider.onrender.com", "https://leyden-pay.vercel.app/provider"] as const;
  const open = (url: string): Promise<boolean> => fetch(`${url}/healthz`, { signal: AbortSignal.timeout(8_000) }).then((r) => r.ok, () => false);
  return (await open(straight)) || !(await open(side)) ? straight : side;
}
export const link = (tx: string): string => `https://stellar.expert/explorer/testnet/tx/${tx}`;

/** Asks the test network's faucet for XLM unless the account is already there. */
export async function fund(address: string): Promise<void> {
  const known = await server.getAccount(address).catch(() => null);
  if (known) return;
  const answer = await fetch(`https://friendbot.stellar.org/?addr=${address}`);
  if (!answer.ok) throw new Error(`the faucet answered ${answer.status}`);
  for (let i = 0; i < 20; i++) {
    if (await server.getAccount(address).catch(() => null)) return;
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error("the new account did not appear");
}

export async function send(key: Keypair, ...operations: xdr.Operation[]): Promise<string> {
  const builder = new TransactionBuilder(await server.getAccount(key.publicKey()), {
    fee: "10000",
    networkPassphrase: Networks.TESTNET,
  });
  for (const o of operations) builder.addOperation(o);
  const tx = builder.setTimeout(60).build();
  tx.sign(key);
  return sendAndWait(server, tx);
}

export const trustUsdc = (): xdr.Operation => Operation.changeTrust({ asset: USDC });

/** The market price, asked by this script itself. */
export async function spotPrice(): Promise<string> {
  const answer = (await (await fetch("https://api.coinbase.com/v2/prices/BTC-USD/spot")).json()) as { data: { amount: string } };
  return answer.data.amount;
}

/** A new payer with Circle's test USDC, bought with free XLM on the test network's own exchange. */
export async function newPayer(xlm: string): Promise<{ key: Keypair; tx: string }> {
  const key = Keypair.random();
  await fund(key.publicKey());
  const buy = Operation.pathPaymentStrictSend({
    sendAsset: Asset.native(),
    sendAmount: xlm,
    destination: key.publicKey(),
    destAsset: USDC,
    destMin: "0.5",
    path: [],
  });
  try {
    return { key, tx: await send(key, trustUsdc(), buy) };
  } catch (e) {
    if (e instanceof LedgerError) throw new Error(`could not buy test USDC: ${e.message}`, { cause: e });
    throw e;
  }
}
