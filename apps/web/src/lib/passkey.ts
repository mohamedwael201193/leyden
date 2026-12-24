import { sendAndWait, type SmartPayer } from '@leyden/pay';
import { Asset, Contract, Horizon, Keypair, nativeToScVal, Operation, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

import { config } from './config';
import { jar } from './jar';

/**
 * An account on Stellar that a fingerprint, a face or a device PIN opens. It is a contract account (OpenZeppelin's
 * smart account, through Stellar's own Smart Account Kit): no seed phrase, no extension, nothing to install.
 *
 * A contract account cannot send transactions, so somebody else has to and pays the network fee. Here that is a
 * second, ordinary account that this browser makes for itself and that holds only free test XLM. It can never move
 * the owner's dollars. We chose this over a fee service on purpose: a service would see the secret of an incoming
 * payment before the ledger does.
 */
export type PasskeyAccount = { address: string; credentialId: string };

const ACCOUNT = 'leyden.passkey';
const FEES = 'leyden.feepayer';
/** The account code (stellar-accounts v0.8.0) and the passkey checker that the kit's authors deployed. */
const CODE = 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1';
const CHECKER = 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';
/** The rule every new account starts with: this one passkey may do everything. */
const OWNER_RULE = 0;

const usdc = new Asset('USDC', config.usdcIssuer);
const horizon = new Horizon.Server(config.horizon);

export const passkeysWork = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext;

export const savedPasskey = (): PasskeyAccount | null => {
  try {
    return JSON.parse(localStorage.getItem(ACCOUNT) ?? 'null') as PasskeyAccount | null;
  } catch {
    return null;
  }
};
const save = (a: PasskeyAccount) => localStorage.setItem(ACCOUNT, JSON.stringify(a));
/** The passkey itself stays on the device. Signing in again finds the same account. */
export const forgetPasskey = () => localStorage.removeItem(ACCOUNT);

const feeKey = (): Keypair | null => {
  const s = localStorage.getItem(FEES);
  return s ? Keypair.fromSecret(s) : null;
};
export const feePayer = () => feeKey()?.publicKey() ?? null;
export function signAsFeePayer(text: string): string {
  const key = feeKey();
  if (!key) throw new Error('This browser has no account to pay the network fee. Sign in again.');
  const tx = TransactionBuilder.fromXDR(text, config.passphrase);
  tx.sign(key);
  return tx.toXDR();
}

export async function friendbot(address: string): Promise<void> {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error('The test network did not open an account. Please try again.');
}

async function send(key: Keypair, operation: xdr.Operation): Promise<string> {
  const draft = new TransactionBuilder(await jar.server.getAccount(key.publicKey()), { fee: '100000', networkPassphrase: config.passphrase }).addOperation(operation).setTimeout(90).build();
  const tx = await jar.server.prepareTransaction(draft);
  tx.sign(key);
  return sendAndWait(jar.server, tx);
}

/** Swaps an account's test XLM for Circle's test dollars on Stellar's own exchange. */
export async function buildSwap(address: string) {
  const account = await horizon.loadAccount(address);
  const open = account.balances.some((b) => 'asset_code' in b && b.asset_code === 'USDC' && b.asset_issuer === config.usdcIssuer);
  const t = new TransactionBuilder(account, { fee: '100000', networkPassphrase: config.passphrase });
  if (!open) t.addOperation(Operation.changeTrust({ asset: usdc }));
  t.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: '50', destination: address, destAsset: usdc, destMin: '5', path: [] }));
  return t.setTimeout(120).build();
}

const stroopsOf = async (address: string): Promise<bigint> => {
  const { balances } = await horizon.loadAccount(address);
  const line = balances.find((b) => 'asset_code' in b && b.asset_code === 'USDC' && b.asset_issuer === config.usdcIssuer);
  return line ? BigInt(line.balance.replace('.', '')) : 0n;
};

/** Sends every test dollar of an ordinary account to the passkey account. */
async function moveDollars(from: Keypair, to: string): Promise<void> {
  const all = await stroopsOf(from.publicKey());
  if (all === 0n) return;
  const args = [nativeToScVal(from.publicKey(), { type: 'address' }), nativeToScVal(to, { type: 'address' }), nativeToScVal(all, { type: 'i128' })];
  await send(from, new Contract(config.usdc).call('transfer', ...args));
}

async function swap(key: Keypair): Promise<void> {
  const tx = await buildSwap(key.publicKey());
  tx.sign(key);
  await horizon.submitTransaction(tx);
}

/** Loaded ahead of time, because a browser shows the fingerprint prompt only right after a press. */
export const loadKit = () => import('smart-account-kit');

let opened: Promise<InstanceType<Awaited<ReturnType<typeof loadKit>>['SmartAccountKit']>> | null = null;
/** Resolves once the fee account exists. Set while a new account is being made. */
let feesReady: Promise<unknown> = Promise.resolve();

function kit() {
  opened ??= loadKit().then(({ SmartAccountKit, IndexedDBStorage }) => {
    const k = new SmartAccountKit({
      rpcUrl: config.rpc,
      networkPassphrase: config.passphrase,
      accountWasmHash: CODE,
      webauthnVerifierAddress: CHECKER,
      rpName: 'Leyden',
      storage: new IndexedDBStorage(),
      sessionExpiryMs: 365 * 86_400_000,
      timeoutInSeconds: 90,
      // Never contacted: the next lines replace the kit's fee service with this browser's own fee account.
      relayerUrl: `${location.origin}/not-used`,
    });
    if (!k.relayer) throw new Error('The passkey kit has changed.');
    k.relayer.send = async (func, auth) => {
      await feesReady;
      const key = feeKey();
      if (!key) return { success: false, error: 'There is no account to pay the network fee.' };
      const entries = auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, 'base64'));
      const hash = await send(key, Operation.invokeHostFunction({ func: xdr.HostFunction.fromXDR(func, 'base64'), auth: entries }));
      return { success: true, hash };
    };
    return k;
  });
  return opened;
}

/** Turns the browser's words about a passkey into ours. */
function plain(e: unknown): Error {
  const name = (e as Error)?.name;
  const cause = (e as { cause?: { name?: string } })?.cause?.name;
  if ([name, cause].includes('NotAllowedError') || [name, cause].includes('AbortError')) return new Error('You closed the prompt, so nothing happened. Try again when you are ready.');
  if ([name, cause].includes('NotSupportedError')) return new Error('This device has no fingerprint, face or PIN set up. Try without signing in, or connect a wallet.');
  if ([name, cause].includes('InvalidStateError')) return new Error('This device already has a Leyden passkey. Use "I have an account" instead.');
  return e instanceof Error ? e : new Error('The passkey did not work. Please try again.');
}

export type Step = 'touch' | 'open' | 'dollars' | 'ready';

/** The two ordinary accounts behind a new passkey account: one pays its fees, one buys its first test dollars. */
type Helpers = { fees: Keypair; bank: Keypair; opened: Promise<void>; bought: Promise<void> };
let helpers: Helpers | null = null;

/** Starts them early, when somebody is about to press the button. Doing it twice changes nothing. */
export function prepareHelpers(): Helpers {
  if (helpers) return helpers;
  const [fees, bank] = [Keypair.random(), Keypair.random()];
  const made: Helpers = { fees, bank, opened: friendbot(fees.publicKey()), bought: friendbot(bank.publicKey()).then(() => swap(bank)) };
  // Awaited later, if at all. A refusal means starting over next time.
  for (const p of [made.opened, made.bought]) p.catch(() => (helpers = null));
  return (helpers = made);
}

/**
 * Makes a passkey and the account it opens. With a guest's key, the guest's test dollars move in and that key goes
 * on to pay the fees.
 */
export async function createPasskey(guest: Keypair | null, onStep: (s: Step) => void): Promise<PasskeyAccount> {
  const { fees, bank, opened: ready, bought }: Helpers = guest ? { fees: guest, bank: guest, opened: Promise.resolve(), bought: Promise.resolve() } : prepareHelpers();
  localStorage.setItem(FEES, fees.secret());
  feesReady = ready;
  onStep('touch');
  let account: PasskeyAccount;
  try {
    const k = await kit();
    const stop = k.events.on('credentialCreated', () => onStep('open'));
    try {
      const made = await k.createWallet('Leyden', 'Leyden', { autoSubmit: true, authenticatorSelection: { residentKey: 'required' } });
      if (!made.submitResult?.success) throw new Error('The test network did not open your account. Please try again.');
      account = { address: made.contractId, credentialId: made.credentialId };
    } finally {
      if (typeof stop === 'function') stop();
    }
  } catch (e) {
    throw plain(e);
  }
  onStep('dollars');
  await bought;
  await moveDollars(bank, account.address);
  helpers = null;
  save(account);
  onStep('ready');
  return account;
}

/** Signs in on a browser that does not know the account yet. The passkey says which one it is. */
export async function findPasskey(): Promise<PasskeyAccount> {
  try {
    const found = await (await kit()).connectWallet({ prompt: true });
    if (!found) throw new Error('No Leyden account was found for this passkey.');
    const account = { address: found.contractId, credentialId: found.credentialId };
    if (!feeKey()) {
      const key = Keypair.random();
      await friendbot(key.publicKey());
      localStorage.setItem(FEES, key.secret());
    }
    save(account);
    return account;
  } catch (e) {
    throw plain(e);
  }
}

/** More test dollars for a passkey account, bought by the fee account. */
export async function topUpPasskey(address: string): Promise<void> {
  const key = feeKey();
  if (!key) throw new Error('This browser has no account to pay the network fee. Sign in again.');
  await swap(key);
  await moveDollars(key, address);
}

export async function dollarsOf(address: string): Promise<number> {
  const { balanceEntry } = await jar.server.getSACBalance(address, usdc, config.passphrase);
  return balanceEntry ? Number(balanceEntry.amount) / 1e7 : 0;
}

/** The account wants to know the rule for every call the permission covers: the lock, and the transfer inside it. */
function callsIn(entry: string): number {
  const count = (i: xdr.SorobanAuthorizedInvocation): number => 1 + i.subInvocations.reduce((n, x) => n + count(x), 0);
  return count(xdr.SorobanAuthorizationEntry.fromXDR(entry, 'base64').rootInvocation);
}

/** What the library needs to pay from a contract account: who pays the fee, and how the owner gives permission. */
export function smartPayer(account: PasskeyAccount): SmartPayer {
  const fees = feePayer();
  if (!fees) throw new Error('This browser has no account to pay the network fee. Sign in again.');
  return {
    feePayer: fees,
    signAuth: async (entry) => {
      try {
        const k = await kit();
        if (k.contractId !== account.address) await k.connectWallet({ credentialId: account.credentialId, contractId: account.address });
        return await k.signAuthEntry(entry, { contextRuleIds: Array.from({ length: callsIn(entry) }, () => OWNER_RULE) });
      } catch (e) {
        throw plain(e);
      }
    },
  };
}
