import type { SmartPayer } from '@leyden/pay';
import { Horizon, Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { config } from '../lib/config';
import { buildSwap, createPasskey, dollarsOf, feePayer, findPasskey as find, forgetPasskey, friendbot, savedPasskey, signAsFeePayer, smartPayer, topUpPasskey, type Step } from '../lib/passkey';

const TEST = 'leyden.testwallet';
const OWN = 'leyden.ownwallet';
/** Which of the wallets it is, so that a reload asks the same one. */
const OWN_KIND = 'leyden.ownwallet.kind';
const horizon = new Horizon.Server(config.horizon);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export type Balance = { usdc: number | null; xlm: number };
type Wallet = {
  kind: 'test' | 'own' | 'passkey' | null;
  /** Whose dollars move. An ordinary account (G...), or a contract account (C...) for a passkey. */
  address: string | null;
  /** Who sends the transactions and pays the network fee. The same account, except for a passkey. */
  sender: string | null;
  /** Set for a passkey account: how it gives permission to lock its dollars. */
  smart: SmartPayer | undefined;
  balance: Balance | null;
  /** What the wallet is doing right now, in words. */
  busy: string | null;
  /** Where the opening of a passkey account is. */
  step: Step | null;
  makePasskey: () => Promise<void>;
  findPasskey: () => Promise<void>;
  makeTest: () => Promise<void>;
  connect: (wallet: Choice) => Promise<void>;
  /** Stops waiting for a wallet that does not answer. */
  stopWaiting: () => void;
  topUp: () => Promise<void>;
  forget: () => void;
  refresh: () => Promise<void>;
  sign: (xdr: string) => Promise<string>;
};

const Ctx = createContext<Wallet | null>(null);
export const useWallet = () => useContext(Ctx)!;

async function readBalance(address: string): Promise<Balance> {
  if (address.startsWith('C')) {
    const fees = feePayer();
    const [usdc, account] = await Promise.all([dollarsOf(address), fees ? horizon.loadAccount(fees).catch(() => null) : null]);
    return { usdc, xlm: Number(account?.balances.find((b) => b.asset_type === 'native')?.balance ?? 0) };
  }
  const account = await horizon.loadAccount(address);
  let usdc: number | null = null;
  let xlm = 0;
  for (const b of account.balances) {
    if (b.asset_type === 'native') xlm = Number(b.balance);
    if ('asset_code' in b && b.asset_code === 'USDC' && b.asset_issuer === config.usdcIssuer) usdc = Number(b.balance);
  }
  return { usdc, xlm };
}

export type Choice = { id: string; name: string; icon: string; url: string; here: boolean };

const kit = async () => {
  const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
    import('@creit.tech/stellar-wallets-kit/sdk'),
    import('@creit.tech/stellar-wallets-kit/modules/utils'),
    import('@creit.tech/stellar-wallets-kit/types'),
  ]);
  StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
  const chosen = localStorage.getItem(OWN_KIND);
  if (chosen) StellarWalletsKit.setWallet(chosen);
  return StellarWalletsKit;
};

/** Every wallet we can talk to, the ones this browser already has first. */
export async function walletChoices(): Promise<Choice[]> {
  const all = await (await kit()).refreshSupportedWallets();
  return all.map((w) => ({ id: w.id, name: w.name, icon: w.icon, url: w.url, here: w.isAvailable })).sort((a, b) => Number(b.here) - Number(a.here));
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [passkey, setPasskey] = useState(savedPasskey);
  const [secret, setSecret] = useState(() => localStorage.getItem(TEST));
  const [own, setOwn] = useState(() => localStorage.getItem(OWN));
  const [balance, setBalance] = useState<Balance | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Counts the questions to wallets, so that a late answer to an old one is ignored. */
  const asked = useRef(0);
  const [step, setStep] = useState<Step | null>(null);
  const kind = passkey ? 'passkey' : secret ? 'test' : own ? 'own' : null;
  const address = useMemo(() => passkey?.address ?? (secret ? Keypair.fromSecret(secret).publicKey() : own), [passkey, secret, own]);
  const sender = passkey ? feePayer() : address;
  const smart = useMemo(() => (passkey ? smartPayer(passkey) : undefined), [passkey]);

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      setBalance(await readBalance(address));
    } catch (e) {
      // Only a missing account means empty. Any other trouble keeps the last known balance.
      const status = (e as { response?: { status?: number } })?.response?.status;
      if (status === 404 || (e as Error)?.name === 'NotFoundError') setBalance({ usdc: null, xlm: 0 });
    }
  }, [address]);

  useEffect(() => {
    setBalance(null);
    void refresh();
    const t = setInterval(() => void refresh(), 20_000);
    return () => clearInterval(t);
  }, [refresh]);

  /** Signs the transaction itself. For a passkey account that is only the fee; its permission was signed before. */
  const sign = useCallback(
    async (xdr: string) => {
      if (passkey) return signAsFeePayer(xdr);
      if (secret) {
        const tx = TransactionBuilder.fromXDR(xdr, config.passphrase);
        tx.sign(Keypair.fromSecret(secret));
        return tx.toXDR();
      }
      if (!own) throw new Error('Open a wallet first.');
      const { signedTxXdr } = await (await kit()).signTransaction(xdr, { address: own, networkPassphrase: config.passphrase });
      return signedTxXdr;
    },
    [passkey, secret, own],
  );

  /** Only one account is open at a time. */
  const enter = useCallback((next: { passkey?: ReturnType<typeof savedPasskey>; secret?: string; own?: string }) => {
    if (!next.passkey) forgetPasskey();
    if (next.secret) localStorage.setItem(TEST, next.secret);
    else localStorage.removeItem(TEST);
    if (next.own) localStorage.setItem(OWN, next.own);
    else localStorage.removeItem(OWN);
    setPasskey(next.passkey ?? null);
    setSecret(next.secret ?? null);
    setOwn(next.own ?? null);
  }, []);

  const makePasskey = useCallback(async () => {
    try {
      const account = await createPasskey(secret ? Keypair.fromSecret(secret) : null, setStep);
      // Long enough to see that it worked.
      await pause(1100);
      enter({ passkey: account });
      // The finished picture stays while the page moves on.
      setTimeout(() => setStep(null), 500);
    } catch (e) {
      setStep(null);
      throw e;
    }
  }, [secret, enter]);

  const findPasskey = useCallback(async () => {
    setBusy('Looking for your account');
    try {
      enter({ passkey: await find() });
      setTimeout(() => setBusy(null), 500);
    } catch (e) {
      setBusy(null);
      throw e;
    }
  }, [enter]);

  const makeTest = useCallback(async () => {
    try {
      setBusy('Opening an account');
      const pair = Keypair.random();
      await friendbot(pair.publicKey());
      setBusy('Getting test dollars');
      const tx = await buildSwap(pair.publicKey());
      tx.sign(pair);
      await horizon.submitTransaction(tx);
      enter({ secret: pair.secret() });
    } finally {
      setBusy(null);
    }
  }, [enter]);

  const connect = useCallback(async (wallet: Choice) => {
    const mine = ++asked.current;
    setBusy(`Waiting for ${wallet.name}`);
    try {
      const k = await kit();
      k.setWallet(wallet.id);
      const { address: theirs } = await k.fetchAddress();
      if (mine !== asked.current) return;
      localStorage.setItem(OWN_KIND, wallet.id);
      enter({ own: theirs });
    } catch (e) {
      if (mine === asked.current) throw e;
    } finally {
      if (mine === asked.current) setBusy(null);
    }
  }, [enter]);
  const stopWaiting = useCallback(() => {
    asked.current++;
    setBusy(null);
  }, []);

  const topUp = useCallback(async () => {
    if (!address) return;
    setBusy('Getting test dollars');
    try {
      if (passkey) await topUpPasskey(passkey.address);
      else await horizon.submitTransaction(TransactionBuilder.fromXDR(await sign((await buildSwap(address)).toXDR()), config.passphrase));
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [address, passkey, sign, refresh]);

  const forget = useCallback(() => {
    enter({});
    setBalance(null);
  }, [enter]);

  const value = useMemo<Wallet>(
    () => ({ kind, address, sender, smart, balance, busy, step, makePasskey, findPasskey, makeTest, connect, stopWaiting, topUp, forget, refresh, sign }),
    [kind, address, sender, smart, balance, busy, step, makePasskey, findPasskey, makeTest, connect, stopWaiting, topUp, forget, refresh, sign],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
