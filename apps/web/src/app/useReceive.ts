import { checkOffer, isReceiptFinal, newSecret, toHex, whyNotTake, type Offer, type Receipt } from '@leyden/pay';
import { TransactionBuilder } from '@stellar/stellar-sdk';
import { useCallback, useEffect, useRef, useState } from 'react';

import { nowSeconds, syncClock } from '../lib/clock';
import { config, provider } from '../lib/config';
import { jar } from '../lib/jar';
import { marketPrice } from '../lib/market';
import { findKept, keepReceipt, openKept, type Kept } from '../lib/receiving';
import { useWallet } from './wallet';

export type Phase = 'amount' | 'asking' | 'invoice' | 'held' | 'locked' | 'claiming' | 'done' | 'returned' | 'expired' | 'failed';

const say = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Nothing was taken.');

const PHASE: Record<Receipt['state'], Phase> = {
  invoiced: 'invoice', held: 'held', locked: 'locked', opened: 'done', settled: 'done', returning: 'locked', returned: 'returned', expired: 'expired', failed: 'failed',
};

/** Receiving as one state machine. The browser keeps the secret and shows it only to the jar, in the claim that pays it. */
export function useReceive() {
  const wallet = useWallet();
  // Always the newest wallet, without starting anything again when its balance changes.
  const purse = useRef(wallet);
  purse.current = wallet;
  const [phase, setPhase] = useState<Phase>('amount');
  const [kept, setKept] = useState<Kept | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [heldAt, setHeldAt] = useState(0);
  const [doneAt, setDoneAt] = useState(0);
  const stop = useRef<AbortController | null>(null);
  const claiming = useRef(false);

  const reset = useCallback(() => {
    stop.current?.abort();
    setPhase('amount');
    setKept(null);
    setReceipt(null);
    setProblem(null);
    setPercent(null);
    setHeldAt(0);
    setDoneAt(0);
  }, []);

  /** Opens the jar with the secret, once the ledger shows our dollars in it and there is time. */
  const claim = useCallback(
    async (k: Kept) => {
      if (claiming.current) return;
      claiming.current = true;
      setProblem(null);
      try {
        const [lock, ledgerNow] = await Promise.all([jar.readLock(k.offer.hash, k.offer.provider), jar.now()]);
        if (lock?.state === 'paid') {
          // An earlier claim of ours landed, for example just before this page was closed.
          keepReceipt({ ...k, done: true });
          setDoneAt((t) => t || Date.now());
          setPhase('done');
          return;
        }
        const why = whyNotTake(lock, k.offer, ledgerNow);
        if (why) throw new Error(why);
        // Asked before the secret leaves this browser. A claim that cannot land would still have shown it.
        if (!(await jar.takesDollars(k.offer.payee))) throw new Error('Your account cannot take USDC right now. Open a USDC line in your wallet, and then take the dollars.');
        setPhase('claiming');
        const built = await jar.claim(k.secret, k.offer.provider, purse.current.sender ?? k.offer.payee, lock?.acceptBy);
        const signed = await purse.current.sign(built.xdr);
        const claimTx = toHex(TransactionBuilder.fromXDR(signed, config.passphrase).hash());
        const next = { ...k, claimTx };
        keepReceipt(next);
        setKept(next);
        try {
          await jar.sendClaim(signed);
        } catch (e) {
          // A lost answer does not mean a lost claim. The ledger decides.
          if ((await jar.readLock(k.offer.hash, k.offer.provider).catch(() => null))?.state !== 'paid') {
            keepReceipt({ ...next, claimTx: undefined });
            setKept({ ...next, claimTx: undefined });
            throw e;
          }
        }
        keepReceipt({ ...next, done: true });
        setDoneAt(Date.now());
        setPhase('done');
        void purse.current.refresh();
      } catch (e) {
        // Declined or failed: the dollars still wait in the jar, so show the time left and offer another try.
        setPhase((p) => (p === 'claiming' ? 'locked' : p));
        setProblem(say(e));
      } finally {
        claiming.current = false;
      }
    },
    [],
  );

  const follow = useCallback(
    async (k: Kept) => {
      stop.current?.abort();
      const control = new AbortController();
      stop.current = control;
      try {
        for await (const r of provider.followReceipt(k.offer.hash, control.signal)) {
          setReceipt(r);
          if (r.steps.some((s) => s.name === 'held')) setHeldAt((t) => t || Date.now());
          const seen = PHASE[r.state];
          if (r.state === 'locked') {
            setPhase((p) => (p === 'claiming' ? p : 'locked'));
            void claim(findKept(k.offer.hash) ?? k);
          } else if (seen === 'done') {
            // The provider saw the claim. Only the ledger may say the dollars arrived.
            if ((await jar.readLock(k.offer.hash, k.offer.provider).catch(() => null))?.state === 'paid') {
              keepReceipt({ ...(findKept(k.offer.hash) ?? k), done: true });
              setDoneAt((t) => t || Date.now());
              setPhase('done');
            }
          } else if (isReceiptFinal(r.state)) {
            keepReceipt({ ...(findKept(k.offer.hash) ?? k), done: true });
            setPhase(seen);
          } else setPhase((p) => (p === 'claiming' ? p : seen));
        }
      } catch (e) {
        if (!control.signal.aborted) setProblem(`${say(e)} Reload the page to follow the payment again.`);
      }
    },
    [claim],
  );

  const ask = useCallback(
    async (stroops: string) => {
      // With somebody's allowance open, the address is theirs, and so would be everything that comes in.
      if (!wallet.address || wallet.kind === 'allowance') return;
      setProblem(null);
      setPhase('asking');
      try {
        const { secret, hash } = await newSecret();
        const asked = { hash, stroops, payee: wallet.address };
        const [offer, market, status] = await Promise.all([provider.receive(asked), marketPrice(), provider.status()]);
        await syncClock();
        const seen = checkOffer(offer, asked, market, { nodeId: status.nodeId ?? null, contract: config.jar, token: config.usdc }, Math.floor(nowSeconds()));
        if (!seen.ok) throw new Error(seen.problems.map((p) => p.message).join(' '));
        const k: Kept = { secret, offer, at: Math.floor(nowSeconds()) };
        keepReceipt(k);
        setKept(k);
        setPercent(seen.percent);
        setPhase('invoice');
        void follow(k);
      } catch (e) {
        setProblem(say(e));
        setPhase('amount');
      }
    },
    [wallet.address, wallet.kind, follow],
  );

  // A closed tab picks up where it was: the secret is still here, and so may be the dollars in the jar.
  useEffect(() => {
    const k = openKept(nowSeconds());
    if (!k || k.offer.payee !== wallet.address) return;
    setKept(k);
    setPhase('invoice');
    void follow(k);
    return () => stop.current?.abort();
  }, [wallet.address, follow]);

  return { phase, kept, offer: kept?.offer ?? null, receipt, percent, problem, heldAt, doneAt, ask, reset, retry: () => kept && void claim(kept) };
}

export type Receive = ReturnType<typeof useReceive>;
export type { Offer };
