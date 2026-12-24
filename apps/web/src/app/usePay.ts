import { checkQuote, checkReceipt, decodeInvoice, type Invoice, type Payment, type Quote } from '@leyden/pay';
import { useCallback, useRef, useState } from 'react';

import { jar, provider } from '../lib/config';
import { stepOf } from '../lib/live';
import { marketPrice } from '../lib/market';
import { findMine, keep } from '../lib/memory';
import { useWallet } from './wallet';

export type Phase = 'code' | 'reading' | 'price' | 'signing' | 'locking' | 'locked' | 'accepted' | 'claiming' | 'done' | 'waiting' | 'refunding' | 'returned' | 'stopped';
export type Priced = { invoice: Invoice; quote: Quote; percent: number; market: number; check?: string; silent: boolean };

const say = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Nothing was sent.');

/** The whole payment as one honest state machine: every phase starts from a real answer, never from a timer. */
export function usePay() {
  const wallet = useWallet();
  const [phase, setPhase] = useState<Phase>('code');
  const [priced, setPriced] = useState<Priced | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [started, setStarted] = useState(0);
  const [ended, setEnded] = useState(0);
  const [shopAt, setShopAt] = useState(0);
  const [verified, setVerified] = useState<boolean | null>(null);
  const [homeTx, setHomeTx] = useState<string | null>(null);
  const [acceptBy, setAcceptBy] = useState(0);
  const stop = useRef<AbortController | null>(null);

  const reset = useCallback(() => {
    stop.current?.abort();
    setPhase('code');
    setPriced(null);
    setPayment(null);
    setProblem(null);
    setVerified(null);
    setHomeTx(null);
    setStarted(0);
    setEnded(0);
    setShopAt(0);
  }, []);

  const read = useCallback(async (text: string, options: { check?: string; silent?: boolean } = {}) => {
    setProblem(null);
    setPhase('reading');
    try {
      const invoice = decodeInvoice(text);
      const [quote, market] = await Promise.all([options.silent ? provider.rehearsal(invoice.text) : provider.quote(invoice.text), marketPrice()]);
      const seen = checkQuote(invoice, quote, market);
      if (!seen.ok) throw new Error(seen.problems.map((p) => p.message).join(' '));
      setPriced({ invoice, quote, percent: seen.percent, market, check: options.check, silent: !!options.silent });
      setPhase('price');
    } catch (e) {
      setProblem(say(e));
      setPhase('code');
    }
  }, []);

  const buyFromShop = useCallback(
    async (stroops: string, silent = false) => {
      setProblem(null);
      setPhase('reading');
      try {
        const shop = await provider.shopInvoice({ stroops });
        await read(shop.invoice, { check: shop.check, silent });
      } catch (e) {
        setProblem(say(e));
        setPhase('code');
      }
    },
    [read],
  );

  const lock = useCallback(async () => {
    if (!priced || !wallet.address) return;
    const { quote } = priced;
    setProblem(null);
    setPhase('signing');
    try {
      const built = await jar.buildLock(wallet.address, quote);
      const signed = await wallet.sign(built.xdr);
      setStarted(Date.now());
      setPhase('locking');
      const lockTx = await jar.sendLock(signed);
      keep({ quote, payer: wallet.address, lockTx, acceptBy: built.acceptBy, check: priced.check, memo: priced.invoice.description ?? '', at: Math.floor(Date.now() / 1000), silent: priced.silent });
      setAcceptBy(built.acceptBy);
      void wallet.refresh();
      if (priced.silent) {
        setPhase('waiting');
        return;
      }
      setPhase('locked');
      const control = new AbortController();
      stop.current = control;
      setPayment(await provider.pay(quote.id, wallet.address));
      for await (const p of provider.follow(quote.hash, control.signal)) {
        setPayment(p);
        if (p.state === 'accepted') setPhase('accepted');
        if (p.state === 'shop_paid') setPhase('claiming');
        if (stepOf(p, 'shop_paid')) setShopAt((t) => t || Date.now());
        const secret = stepOf(p, 'shop_paid')?.secret;
        if (secret) setVerified(await checkReceipt(secret, quote.hash));
        if (p.state === 'claimed') {
          setEnded(Date.now());
          setPhase('done');
        }
        if (p.state === 'returned') {
          setHomeTx(stepOf(p, 'returned')?.tx ?? null);
          setEnded(Date.now());
          setPhase('returned');
        }
        if (p.state === 'failed') {
          setProblem(p.error ?? 'The provider stopped. Your dollars are still in the jar and will come back.');
          setPhase('stopped');
        }
      }
      void wallet.refresh();
    } catch (e) {
      setProblem(say(e));
      setPhase((now) => (now === 'signing' ? 'price' : 'stopped'));
    }
  }, [priced, wallet]);

  const sendHome = useCallback(async () => {
    if (!priced || !wallet.address) return;
    const { hash } = priced.quote;
    setProblem(null);
    setPhase('refunding');
    try {
      const { xdr } = await jar.refund(hash, wallet.address);
      const tx = await jar.sendRefund(await wallet.sign(xdr));
      const mine = findMine(hash);
      if (mine) keep({ ...mine, refundTx: tx });
      setHomeTx(tx);
      setEnded(Date.now());
      setPhase('returned');
      void wallet.refresh();
    } catch (e) {
      setProblem(say(e));
      setPhase('waiting');
    }
  }, [priced, wallet]);

  return { phase, priced, payment, problem, started, ended, shopAt, verified, homeTx, acceptBy, read, buyFromShop, lock, sendHome, reset };
}
export type Pay = ReturnType<typeof usePay>;
