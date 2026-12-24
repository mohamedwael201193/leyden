import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { config } from '../lib/config';

const TEST = 'leyden.testwallet';
const OWN = 'leyden.ownwallet';
const USDC = new Asset('USDC', config.usdcIssuer);
const horizon = new Horizon.Server(config.horizon);

export type Balance = { usdc: number | null; xlm: number };
type Wallet = {
  kind: 'test' | 'own' | null;
  address: string | null;
  balance: Balance | null;
  /** What the wallet is doing right now, in words. */
  busy: string | null;
  makeTest: () => Promise<void>;
  connect: () => Promise<void>;
  topUp: () => Promise<void>;
  forget: () => void;
  refresh: () => Promise<void>;
  sign: (xdr: string) => Promise<string>;
};

const Ctx = createContext<Wallet | null>(null);
export const useWallet = () => useContext(Ctx)!;

async function readBalance(address: string): Promise<Balance> {
  const account = await horizon.loadAccount(address);
  let usdc: number | null = null;
  let xlm = 0;
  for (const b of account.balances) {
    if (b.asset_type === 'native') xlm = Number(b.balance);
    if ('asset_code' in b && b.asset_code === 'USDC' && b.asset_issuer === config.usdcIssuer) usdc = Number(b.balance);
  }
  return { usdc, xlm };
}

/** Swaps test XLM for Circle's test dollars on Stellar's own exchange, and opens the trustline if needed. */
async function buildTopUp(address: string) {
  const [account, balance] = await Promise.all([horizon.loadAccount(address), readBalance(address)]);
  const t = new TransactionBuilder(account, { fee: '100000', networkPassphrase: config.passphrase });
  if (balance.usdc === null) t.addOperation(Operation.changeTrust({ asset: USDC }));
  t.addOperation(Operation.pathPaymentStrictSend({ sendAsset: Asset.native(), sendAmount: '50', destination: address, destAsset: USDC, destMin: '5', path: [] }));
  return t.setTimeout(120).build();
}

const kit = async () => {
  const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
    import('@creit.tech/stellar-wallets-kit/sdk'),
    import('@creit.tech/stellar-wallets-kit/modules/utils'),
    import('@creit.tech/stellar-wallets-kit/types'),
  ]);
  StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
  return StellarWalletsKit;
};

export function WalletProvider({ children }: { children: ReactNode }) {
  const [secret, setSecret] = useState(() => localStorage.getItem(TEST));
  const [own, setOwn] = useState(() => localStorage.getItem(OWN));
  const [balance, setBalance] = useState<Balance | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const kind = secret ? 'test' : own ? 'own' : null;
  const address = useMemo(() => (secret ? Keypair.fromSecret(secret).publicKey() : own), [secret, own]);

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

  const sign = useCallback(
    async (xdr: string) => {
      if (secret) {
        const tx = TransactionBuilder.fromXDR(xdr, config.passphrase);
        tx.sign(Keypair.fromSecret(secret));
        return tx.toXDR();
      }
      if (!own) throw new Error('Connect a wallet first.');
      const { signedTxXdr } = await (await kit()).signTransaction(xdr, { address: own, networkPassphrase: config.passphrase });
      return signedTxXdr;
    },
    [secret, own],
  );

  const makeTest = useCallback(async () => {
    try {
      setBusy('Opening an account');
      const pair = Keypair.random();
      const r = await fetch(`https://friendbot.stellar.org/?addr=${pair.publicKey()}`, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error('The test network did not open an account. Please try again.');
      setBusy('Getting test dollars');
      const tx = await buildTopUp(pair.publicKey());
      tx.sign(pair);
      await horizon.submitTransaction(tx);
      localStorage.setItem(TEST, pair.secret());
      localStorage.removeItem(OWN);
      setOwn(null);
      setSecret(pair.secret());
    } finally {
      setBusy(null);
    }
  }, []);

  const connect = useCallback(async () => {
    setBusy('Waiting for your wallet');
    try {
      const { address: a } = await (await kit()).authModal();
      localStorage.setItem(OWN, a);
      localStorage.removeItem(TEST);
      setSecret(null);
      setOwn(a);
    } finally {
      setBusy(null);
    }
  }, []);

  const topUp = useCallback(async () => {
    if (!address) return;
    setBusy('Getting test dollars');
    try {
      const tx = await buildTopUp(address);
      await horizon.submitTransaction(TransactionBuilder.fromXDR(await sign(tx.toXDR()), config.passphrase));
      await refresh();
    } finally {
      setBusy(null);
    }
  }, [address, sign, refresh]);

  const forget = useCallback(() => {
    localStorage.removeItem(TEST);
    localStorage.removeItem(OWN);
    setSecret(null);
    setOwn(null);
    setBalance(null);
  }, []);

  const value = useMemo<Wallet>(() => ({ kind, address, balance, busy, makeTest, connect, topUp, forget, refresh, sign }), [kind, address, balance, busy, makeTest, connect, topUp, forget, refresh, sign]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
