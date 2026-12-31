import { prepareCall, quantumArg, quantumKey, sendAndWait, signPermission, type AccountSigner, type AllowanceState, type Permission, type QuantumKey, type SmartPayer } from '@leyden/pay';
import { Account, Address, Asset, Contract, hash, Horizon, Keypair, nativeToScVal, Operation, rpc, scValToNative, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

import { config } from './config';
import { jar } from './jar';
import { askPasskey, fromBase64Url, proves, toBase64Url } from './webauthn';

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
/** Signs only the birth of these accounts and is no part of them afterwards. Its key is public by design. */
const MIDWIFE = 'GAAH4OT36RRCCAGKARGPN2HLHT2NOBVFHO4GUHA6CF7UKQ4MMV24WQ4N';
/** The rule every new account starts with: this one passkey may do everything. */
const OWNER_RULE = 0;
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const PUBLIC_KEY_BYTES = 65;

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
const loadCeremony = () => import('@simplewebauthn/browser');

let opened: Promise<InstanceType<Awaited<ReturnType<typeof loadKit>>['SmartAccountKit']>> | null = null;
/** Resolves once the fee account exists. Set while a new account is being made. */
let feesReady: Promise<unknown> = Promise.resolve();

function kit() {
  opened ??= Promise.all([loadKit(), loadCeremony()]).then(([{ SmartAccountKit, IndexedDBStorage }, { startRegistration, startAuthentication }]) => {
    const k = new SmartAccountKit({
      // Some devices make a second secret later only if they were told so at the birth of the passkey.
      webAuthn: {
        startRegistration: ({ optionsJSON }) => startRegistration({ optionsJSON: { ...optionsJSON, extensions: { ...optionsJSON.extensions, prf: {} } as typeof optionsJSON.extensions } }),
        startAuthentication,
      },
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
  const early: Promise<void>[] = [];
  let account: PasskeyAccount;
  try {
    const k = await kit();
    const stop = k.events.on('credentialCreated', ({ credential }) => {
      onStep('open');
      // The address is known from the first touch, so the dollars set out at once and do not wait for the account.
      // A guest has one key for both, and one key can only send one thing at a time.
      if (!guest) early.push(bought.then(() => moveDollars(bank, credential.contractId)).catch(() => undefined));
    });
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
  await Promise.all(early);
  // Moves whatever is still outside. Usually nothing. An account without dollars is open all the same.
  await moveDollars(bank, account.address);
  // The test network's exchange or its faucet is sometimes too busy. Nobody should find an empty account because of that.
  for (let i = 0; i < 3 && (await dollarsOf(account.address).catch(() => 1)) === 0; i++) {
    await jar.server.getAccount(bank.publicKey()).catch(() => friendbot(bank.publicKey()));
    await swap(bank).catch(() => undefined);
    await moveDollars(bank, account.address).catch(() => undefined);
  }
  helpers = null;
  save(account);
  onStep('ready');
  return account;
}

/** The account's address follows from the passkey alone, so no directory is needed to find it. */
export function addressOf(credentialId: Uint8Array): string {
  const place = new xdr.ContractIdPreimageFromAddress({ address: new Address(MIDWIFE).toScAddress(), salt: hash(credentialId) });
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({ networkId: hash(new TextEncoder().encode(config.passphrase)), contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(place) }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

/** The contract itself said no. Any other trouble means that nobody has answered. */
class SaidNo extends Error {}

async function read(address: string, name: string, ...args: xdr.ScVal[]): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(NOBODY, '0'), { fee: '100', networkPassphrase: config.passphrase }).addOperation(new Contract(address).call(name, ...args)).setTimeout(60).build();
  const seen = await jar.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(seen)) throw new SaidNo('Stellar did not show this account. Please try again.');
  if (!seen.result) throw new Error('Stellar did not show this account. Please try again.');
  return scValToNative(seen.result.retval);
}

export type Rule = { id: number; name: string; signers: [string, string, Uint8Array][]; signer_ids: number[]; policies: string[]; valid_until?: number | null };
export const looksLikeAllowance = (r: Rule) => r.policies.length === 1 && r.policies[0] === config.allowance && r.signers.length === 1 && r.signers[0]![1] === config.allowance;

/** What an allowance permits, and only if it pays through our own jar. With another contract in that place it could empty the account. */
export async function allowanceOf(address: string, r: Rule): Promise<AllowanceState | null> {
  if (!looksLikeAllowance(r)) return null;
  const state = await jar.allowance({ account: address, allowance: config.allowance, rule: r.id });
  return state?.jar === config.jar ? state : null;
}

const MOST_RULES = 600;
/** Every rule of an account. Numbers are given out once and never again, so there may be gaps. */
export async function rulesOf(address: string): Promise<Rule[]> {
  const count = (await read(address, 'get_context_rules_count')) as number;
  const rules: Rule[] = [];
  const gap = (e: unknown) => {
    if (e instanceof SaidNo) return null;
    throw e;
  };
  for (let from = 0; rules.length < count && from < MOST_RULES; from += 6) {
    const some = await Promise.all(Array.from({ length: 6 }, (_, i) => read(address, 'get_context_rule', nativeToScVal(from + i, { type: 'u32' })).catch(gap)));
    rules.push(...(some.filter(Boolean) as Rule[]));
  }
  // One that we have not seen could belong to anybody.
  if (rules.length !== count) throw new Error('Stellar did not show every rule of this account. Please try again.');
  return rules;
}

/** The second key of an account, where its owner has added one: its name on the ledger and its number in the rule. */
export type SecondKey = { name: Uint8Array; id: number };
type Owner = { key: Uint8Array; second: SecondKey | null };

/**
 * Reads who may open an account, from the ledger itself: exactly one passkey owns it, perhaps together with a quantum-safe
 * key, without extra policies, and every other rule is an allowance.
 * Anything else is not an account that Leyden made, and it is left alone.
 */
async function ownerOf(address: string, credentialId: Uint8Array): Promise<Owner> {
  const code = await jar.server.getContractWasmByContractId(address).then((w) => hash(w)).catch(() => null);
  if (!code) throw new Error('This passkey has no Leyden account on the test network.');
  if (Array.from(code, (b) => b.toString(16).padStart(2, '0')).join('') !== CODE) throw new Error('This account runs other code than Leyden expects.');
  const rules = await rulesOf(address);
  const { signers, policies, signer_ids: ids } = rules.find((r) => r.id === OWNER_RULE) ?? { signers: [], policies: [], signer_ids: [] };
  const at = signers.findIndex((s) => s[1] === CHECKER);
  const [kind, checker, key] = signers[at] ?? [];
  // All keys of a rule have to sign together. So a second one makes the account stronger, and never weaker.
  const other = signers.findIndex((s) => s[0] === 'External' && s[1] === config.quantum && s[2].length === 32);
  const count = other === -1 ? 1 : 2;
  const mine = key && key.length === PUBLIC_KEY_BYTES + credentialId.length && credentialId.every((b, i) => key[PUBLIC_KEY_BYTES + i] === b);
  // The owner may have given allowances. Their keys can pay bills up to a limit and cannot change the account.
  const others = await Promise.all(rules.filter((r) => r.id !== OWNER_RULE).map((r) => allowanceOf(address, r)));
  if (others.includes(null) || signers.length !== count || policies.length !== 0 || kind !== 'External' || checker !== CHECKER || !mine) throw new Error('This account has other owners than this passkey.');
  return { key: Uint8Array.from(key), second: other === -1 ? null : { name: Uint8Array.from(signers[other]![2]), id: ids[other]! } };
}

/** Signs in on a browser that does not know the account yet: the passkey names it, and the ledger confirms the owner. */
export async function findPasskey(): Promise<PasskeyAccount> {
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const answer = await askPasskey(challenge);
    const address = addressOf(answer.id);
    const { key } = await ownerOf(address, answer.id);
    if (!(await proves(answer, challenge, key.slice(0, PUBLIC_KEY_BYTES)))) throw new Error('The passkey did not prove that this account is yours.');
    if (!feeKey()) {
      const fees = Keypair.random();
      await friendbot(fees.publicKey());
      localStorage.setItem(FEES, fees.secret());
    }
    const account = { address, credentialId: toBase64Url(answer.id) };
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

/** The owner's passkey, as the account's contract wants it to sign. */
async function owner(account: PasskeyAccount): Promise<AccountSigner> {
  const id = fromBase64Url(account.credentialId);
  const { key, second } = await ownerOf(account.address, id);
  /** Made by the passkey in the same touch, used once and never kept. */
  let made: QuantumKey | null = null;
  return {
    account: account.address,
    ...(second
      ? {
          also: [
            {
              signer: quantumArg(config.quantum, second.name),
              sign: (digest: Uint8Array) => {
                if (!made || made.name.some((b, i) => b !== second.name[i])) throw new Error('This device did not give the second key of the account. Use the device on which you added it.');
                return made.sign(digest);
              },
            },
          ],
        }
      : {}),
    rule: OWNER_RULE,
    signer: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('External'), new Address(CHECKER).toScVal(), xdr.ScVal.scvBytes(key)]),
    sign: async (digest) => {
      const a = await askPasskey(digest, id, second ? QUESTION : undefined);
      if (second && a.extra) made = await quantumKey(config.quantum, a.extra);
      const part = (name: string, value: Uint8Array) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: xdr.ScVal.scvBytes(value) });
      return xdr.ScVal.scvMap([part('authenticator_data', a.authenticatorData), part('client_data', a.clientData), part('signature', a.signature)]).toXDR();
    },
  };
}

/** What we ask a passkey so that it makes the 32 bytes behind the quantum-safe key. Never changed, or the key would change. */
const QUESTION = hash(new TextEncoder().encode('Leyden, quantum-safe owner key, 1'));

export const secondKeyOf = async (account: PasskeyAccount): Promise<SecondKey | null> => (await ownerOf(account.address, fromBase64Url(account.credentialId))).second;

/**
 * Adds the quantum-safe key. The first touch makes it, the second one approves it. From then on the account opens only with
 * both signatures, and one touch gives both.
 */
export async function addSecondKey(account: PasskeyAccount): Promise<string> {
  let extra: Uint8Array | null;
  try {
    ({ extra } = await askPasskey(crypto.getRandomValues(new Uint8Array(32)), fromBase64Url(account.credentialId), QUESTION));
  } catch (e) {
    throw plain(e);
  }
  if (!extra) throw new Error('This passkey cannot make a second secret. Passkeys kept by Apple or Google can. Nothing was changed.');
  const { signer } = await quantumKey(config.quantum, extra);
  const add = new Contract(account.address).call('add_signer', nativeToScVal(OWNER_RULE, { type: 'u32' }), signer);
  return (await asOwner(account, add, { contract: account.address, function: 'add_signer' })).tx;
}

/** Takes it away again. This needs both signatures, too. */
export async function dropSecondKey(account: PasskeyAccount, key: SecondKey): Promise<string> {
  const drop = new Contract(account.address).call('remove_signer', nativeToScVal(OWNER_RULE, { type: 'u32' }), nativeToScVal(key.id, { type: 'u32' }));
  return (await asOwner(account, drop, { contract: account.address, function: 'remove_signer' })).tx;
}

/** What the library needs to pay from a contract account: who pays the fee, and how the owner gives permission. */
export function smartPayer(account: PasskeyAccount): SmartPayer {
  const fees = feePayer();
  if (!fees) throw new Error('This browser has no account to pay the network fee. Sign in again.');
  return {
    feePayer: fees,
    signAuth: async (entry) => {
      try {
        const [who, { sequence }] = await Promise.all([owner(account), jar.server.getLatestLedger()]);
        // About eight minutes: long enough to touch a sensor, too short to be useful to anybody later.
        return await signPermission(entry, who, config.passphrase, sequence + 100);
      } catch (e) {
        throw plain(e);
      }
    },
  };
}

/** One call that the owner approves with a touch, for example a new allowance. Returns the transaction and its answer. */
export async function asOwner(account: PasskeyAccount, operation: xdr.Operation, permission: Permission): Promise<{ tx: string; value: unknown }> {
  const smart = smartPayer(account);
  const t = await prepareCall(jar.server, {
    source: await jar.server.getAccount(smart.feePayer),
    operation,
    networkPassphrase: config.passphrase,
    validUntil: (await jar.now()) + 120,
    permission,
    smart: { address: account.address, signAuth: smart.signAuth },
  });
  const tx = await sendAndWait(jar.server, TransactionBuilder.fromXDR(signAsFeePayer(t.toXDR()), config.passphrase) as typeof t);
  // Several machines answer for this address, and one can still be a ledger behind the one that said yes.
  const seen = await jar.server.pollTransaction(tx, { attempts: 20 });
  return { tx, value: seen.status === rpc.Api.GetTransactionStatus.SUCCESS && seen.returnValue ? scValToNative(seen.returnValue) : null };
}
