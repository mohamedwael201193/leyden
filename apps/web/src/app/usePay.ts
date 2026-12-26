import { checkQuote, checkReceipt, decodeInvoice, dollarsToMsat, invoiceFrom, openAddress, readCode, toHex, type Bid, type Invoice, type Payment, type PayTarget, type Quote } from '@leyden/pay';

import { useCallback, useRef, useState } from 'react';

import { TransactionBuilder } from '@stellar/stellar-sdk';

import { nowSeconds, syncClock } from '../lib/clock';
import { config, provider } from '../lib/config';
import { jar } from '../lib/jar';
import { stepOf } from '../lib/live';
import { marketPrice } from '../lib/market';
import { askOthers, clientOf, isOurs } from '../lib/providers';
import { reach } from '../lib/reach';
import { findMine, keep } from '../lib/memory';
import { payFromTab, tabPriceFor, type MyTab } from '../lib/tab';
import { useWallet } from './wallet';

export type Phase = 'code' | 'reading' | 'amount' | 'tab' | 'tabbing' | 'tabpaid' | 'price' | 'signing' | 'locking' | 'locked' | 'accepted' | 'claiming' | 'done' | 'waiting' | 'refunding' | 'returned' | 'stopped';
export type Priced = { invoice: Invoice; quote: Quote; percent: number; market: number; check?: string; silent: boolean; to?: PayTarget; /** Whose price this is. */ by: string; /** Why it is not our own provider's. */ instead?: string };

/** A payment from the open tab: no transaction, and under a second. */
export type FromTab = { invoice: Invoice; tab: MyTab; stroops: string; market: number; check?: string; to?: PayTarget; paid?: { stroops: string; seconds: number; secret: string; at: number } };

const say = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Nothing was sent.');

/** The whole payment as one honest state machine: every phase starts from a real answer, never from a timer. */
export function usePay() {
  const wallet = useWallet();
  const [phase, setPhase] = useState<Phase>('code');
  const [priced, setPriced] = useState<Priced | null>(null);
  const [target, setTarget] = useState<PayTarget | null>(null);
  const [fromTab, setFromTab] = useState<FromTab | null>(null);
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
    setTarget(null);
    setFromTab(null);
    setPayment(null);
    setProblem(null);
    setVerified(null);
    setHomeTx(null);
    setStarted(0);
    setEnded(0);
    setShopAt(0);
  }, []);

  const read = useCallback(async (text: string, options: { check?: string; silent?: boolean; to?: PayTarget; not?: string[]; /** Not from the tab, even if one is open. */ jar?: boolean } = {}) => {
    setProblem(null);
    setPhase('reading');
    try {
      const invoice = decodeInvoice(text);
      const market = marketPrice();
      market.catch(() => undefined);
      // An open tab is the faster way. The provider pays an invoice only once, so this has to be decided before a quote.
      const small = options.silent || options.jar || options.not ? null : await tabPriceFor(invoice.text);
      if (small) {
        setFromTab({ invoice, ...small, market: await market, check: options.check, to: options.to });
        setPhase('tab');
        return;
      }
      const not = options.not ?? [];
      let [by, instead]: [string, string | undefined] = [config.api, undefined];
      let quote: Quote;
      try {
        if (not.includes(config.api)) throw new Error('It did not answer the last time.');
        quote = options.silent ? await provider.rehearsal(invoice.text) : await provider.quote(invoice.text);
      } catch (e) {
        // Our provider cannot do it. The ledger knows the others, and the best honest price of theirs will do.
        const best = options.silent ? undefined : (await askOthers(invoice, await market, not).catch(() => null))?.bids[0];
        if (!best) throw e;
        [quote, by, instead] = [best.quote, best.provider.url, say(e)];
      }
      await syncClock();
      const seen = checkQuote(invoice, quote, await market, Math.floor(nowSeconds()));
      if (!seen.ok) throw new Error(seen.problems.map((p) => p.message).join(' '));
      setPriced({ invoice, quote, percent: seen.percent, market: await market, check: options.check, silent: !!options.silent, to: options.to, by, instead });
      setPhase('price');
    } catch (e) {
      setProblem(say(e));
      setPhase(options.to ? 'amount' : 'code');
    }
  }, []);

  const payTab = useCallback(async () => {
    if (!fromTab) return;
    setProblem(null);
    setPhase('tabbing');
    try {
      const paid = await payFromTab(fromTab.tab, fromTab.invoice.text, fromTab.stroops);
      setFromTab({ ...fromTab, paid: { ...paid, at: Date.now() } });
      setPhase('tabpaid');
    } catch (e) {
      setProblem(say(e));
      setPhase('tab');
    }
  }, [fromTab]);

  /** Somebody else's price for the same invoice, picked by the person from the list. */
  const choose = useCallback((bid: Bid) => {
    setProblem(null);
    setPriced((p) => p && { ...p, quote: bid.quote, percent: bid.check.percent ?? 0, by: bid.provider.url, instead: undefined });
  }, []);

  /** Anything a shop may show: an invoice goes straight to its price, an address first needs an amount. */
  const open = useCallback(
    async (text: string) => {
      setProblem(null);
      try {
        const code = readCode(text);
        if (code.kind === 'invoice') return await read(code.text);
        setPhase('reading');
        setTarget(await openAddress(code, reach));
        setPhase('amount');
      } catch (e) {
        setProblem(say(e));
        setPhase('code');
      }
    },
    [read],
  );

  /** The receiver's own service makes the invoice, and this browser checks it before anyone gets a price. */
  const payAddress = useCallback(
    async (to: PayTarget, stroops: string) => {
      setProblem(null);
      setPhase('reading');
      try {
        const { invoice, verify } = await invoiceFrom(to, dollarsToMsat(stroops, await marketPrice()), reach);
        await read(invoice.text, { check: verify ?? undefined, to });
      } catch (e) {
        setProblem(say(e));
        setPhase('amount');
      }
    },
    [read],
  );

  const buyFromShop = useCallback(
    async (stroops: string, item: 'flat_whites' | 'espresso', silent = false) => {
      setProblem(null);
      setPhase('reading');
      try {
        const shop = await provider.shopInvoice({ stroops, item });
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
    const { quote, invoice, by } = priced;
    const provider = clientOf(by);
    const payer = wallet.address;
    setProblem(null);
    setPhase('signing');
    let signed: string;
    let acceptAt: number;
    try {
      const built = await jar.buildLock(payer, quote, invoice.text, wallet.smart);
      signed = await wallet.sign(built.xdr);
      acceptAt = built.acceptBy;
    } catch (e) {
      setProblem(say(e));
      setPhase('price');
      return;
    }
    // Remembered before it leaves, so a closed tab still finds its way back to these dollars.
    const lockTx = toHex(TransactionBuilder.fromXDR(signed, config.passphrase).hash());
    keep({ quote, payer, lockTx, acceptBy: acceptAt, check: priced.check, memo: priced.to ? `To ${priced.to.name}` : (priced.invoice.description ?? ''), at: Math.floor(nowSeconds()), silent: priced.silent, ...(isOurs(by) ? {} : { by }) });
    setAcceptBy(acceptAt);
    setStarted(Date.now());
    setPhase('locking');
    try {
      await jar.sendLock(signed);
    } catch (e) {
      // A lost answer does not mean a lost lock. The ledger decides.
      const seen = await jar.readLock(quote.hash, payer).catch(() => null);
      if (seen?.state !== 'waiting' && seen?.state !== 'accepted') {
        setProblem(`${say(e)} Nothing was locked.`);
        setPhase('price');
        return;
      }
    }
    void wallet.refresh();
    if (priced.silent) {
      setPhase('waiting');
      return;
    }
    setPhase('locked');
    const control = new AbortController();
    stop.current = control;
    try {
      setPayment(await provider.pay(quote.id, payer));
    } catch {
      // The provider also finds the lock on its own, so keep following.
    }
    try {
      for await (const p of provider.follow(quote.hash, control.signal)) {
        setPayment(p);
        if (p.state === 'accepted') setPhase('accepted');
        if (p.state === 'shop_paid') setPhase('claiming');
        if (stepOf(p, 'shop_paid')) setShopAt((t) => t || Date.now());
        const secret = stepOf(p, 'shop_paid')?.secret;
        if (p.state === 'claimed') {
          // "Paid" only when this browser checked the receipt and the ledger agrees.
          const fits = !!secret && (await checkReceipt(secret, quote.hash));
          const onLedger = (await jar.readLock(quote.hash, payer).catch(() => null))?.state === 'paid';
          setVerified(fits);
          setEnded(Date.now());
          if (fits && onLedger) setPhase('done');
          else {
            setProblem('The provider reports a payment, but the receipt does not check out in this browser. Open the payment to see what the ledger says.');
            setPhase('stopped');
          }
        } else if (secret) setVerified(await checkReceipt(secret, quote.hash));
        if (p.state === 'returned' && (await jar.readLock(quote.hash, payer).catch(() => null))?.state === 'owed') {
          setProblem(p.error ?? 'Your account did not take the dollars back. Open the payment to send them home.');
          setPhase('stopped');
        } else if (p.state === 'returned') {
          setHomeTx(stepOf(p, 'returned')?.tx ?? null);
          setEnded(Date.now());
          setPhase('returned');
        }
        if (p.state === 'failed') {
          setProblem(p.error ?? 'The provider stopped. Open the payment to see where the dollars are.');
          setPhase('stopped');
        }
      }
    } catch (e) {
      if (!control.signal.aborted) {
        setProblem(say(e));
        setPhase('stopped');
      }
    }
    void wallet.refresh();
  }, [priced, wallet]);

  const sendHome = useCallback(async () => {
    if (!priced || !wallet.sender) return;
    const { hash } = priced.quote;
    setProblem(null);
    setPhase('refunding');
    try {
      const { xdr } = await jar.refund(hash, wallet.address!, wallet.sender);
      const tx = await jar.sendRefund(await wallet.sign(xdr));
      stop.current?.abort();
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

  return { phase, priced, target, fromTab, payTab, payment, problem, started, ended, shopAt, verified, homeTx, acceptBy, read, open, payAddress, buyFromShop, choose, lock, sendHome, reset };
}
export type Pay = ReturnType<typeof usePay>;
