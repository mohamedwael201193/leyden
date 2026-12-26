import { checkQuote, checkReceipt, decodeInvoice, dollarsToMsat, invoiceFrom, LedgerError, oldBill, openAddress, ProviderError, readCode, toHex, type Bid, type Invoice, type Payment, type PayTarget, type Quote } from '@leyden/pay';

import { useCallback, useEffect, useRef, useState } from 'react';

import { TransactionBuilder } from '@stellar/stellar-sdk';

import { nowSeconds, syncClock } from '../lib/clock';
import { config, provider } from '../lib/config';
import { jar } from '../lib/jar';
import { stepOf } from '../lib/live';
import { marketPrice } from '../lib/market';
import { askOthers, clientOf, findPayment, isOurs } from '../lib/providers';
import { reach } from '../lib/reach';
import { findMine, followed, keep, openOnes, type Mine } from '../lib/memory';
import { payFromTab, tabPriceFor, type MyTab } from '../lib/tab';
import { useWallet } from './wallet';

export type Phase = 'code' | 'reading' | 'amount' | 'tab' | 'tabbing' | 'tabpaid' | 'price' | 'signing' | 'locking' | 'locked' | 'accepted' | 'claiming' | 'done' | 'waiting' | 'refunding' | 'returned' | 'stopped';
export type Priced = { invoice: Invoice; quote: Quote; percent: number; market: number; check?: string; silent: boolean; to?: PayTarget; /** Whose price this is. */ by: string; /** Why it is not our own provider's. */ instead?: string; /** The contract had no price to compare it with, and the person has been told. */ unchecked?: boolean; /** What the person has read about an old bill. */ old?: string | null };

/** A payment from the open tab: no transaction, and under a second. */
export type FromTab = { invoice: Invoice; tab: MyTab; stroops: string; market: number; check?: string; to?: PayTarget; old?: string | null; paid?: { stroops: string; seconds: number; secret: string; at: number } };

/** After so many seconds a transaction is on the ledger, or can no longer get there. */
const LANDS = 80;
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
  /** The receipt of a bill that somebody has already paid. */
  const [paidBefore, setPaidBefore] = useState<string | null>(null);
  const [started, setStarted] = useState(0);
  const [ended, setEnded] = useState(0);
  const [shopAt, setShopAt] = useState(0);
  const [verified, setVerified] = useState<boolean | null>(null);
  const [homeTx, setHomeTx] = useState<string | null>(null);
  const [acceptBy, setAcceptBy] = useState(0);
  /** This page was not there when it began, so it knows the times only from the provider's list, in whole seconds. */
  const [resumed, setResumed] = useState(false);
  const stop = useRef<AbortController | null>(null);

  const refreshWallet = useRef(wallet.refresh);
  refreshWallet.current = wallet.refresh;
  /** Whoever leaves the page lets go of the payment, and the bar on the other pages looks after it. */
  const mineNow = useRef<string | null>(null);
  mineNow.current = priced?.quote.hash ?? null;
  useEffect(
    () => () => {
      stop.current?.abort();
      if (mineNow.current) followed.delete(mineNow.current);
    },
    [],
  );

  const reset = useCallback(() => {
    stop.current?.abort();
    if (mineNow.current) followed.delete(mineNow.current);
    setPhase('code');
    setPriced(null);
    setTarget(null);
    setFromTab(null);
    setPayment(null);
    setProblem(null);
    setPaidBefore(null);
    setVerified(null);
    setHomeTx(null);
    setStarted(0);
    setEnded(0);
    setShopAt(0);
    setResumed(false);
  }, []);

  const read = useCallback(async (text: string, options: { check?: string; silent?: boolean; to?: PayTarget; not?: string[]; /** Not from the tab, even if one is open. */ jar?: boolean } = {}) => {
    setProblem(null);
    setPaidBefore(null);
    setPhase('reading');
    try {
      const invoice = decodeInvoice(text);
      const market = marketPrice();
      market.catch(() => undefined);
      // An open tab is the faster way. The provider pays an invoice only once, so this has to be decided before a quote.
      const small = options.silent || options.jar || options.not ? null : await tabPriceFor(invoice.text);
      if (small) {
        setFromTab({ invoice, ...small, market: await market, check: options.check, to: options.to, old: oldBill(invoice, nowSeconds()) });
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
        if (e instanceof ProviderError && e.code === 'already_paid') {
          if (await findPayment(invoice.hash).catch(() => null)) setPaidBefore(invoice.hash);
          throw e;
        }
        // Our provider cannot do it. The ledger knows the others, and the best honest price of theirs will do.
        const best = options.silent ? undefined : (await askOthers(invoice, await market, not).catch(() => null))?.bids[0];
        if (!best) throw e;
        [quote, by, instead] = [best.quote, best.provider.url, say(e)];
      }
      await syncClock();
      const seen = checkQuote(invoice, quote, await market, Math.floor(nowSeconds()));
      if (!seen.ok) throw new Error(seen.problems.map((p) => p.message).join(' '));
      setPriced({ invoice, quote, percent: seen.percent, market: await market, check: options.check, silent: !!options.silent, to: options.to, by, instead, old: oldBill(invoice, nowSeconds()) });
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
      const paid = await payFromTab(fromTab.tab, fromTab.invoice.text, fromTab.stroops, !!fromTab.old);
      setFromTab({ ...fromTab, paid: { ...paid, at: Date.now() } });
      setPhase('tabpaid');
    } catch (e) {
      // It has grown old while the page was open.
      if (e instanceof ProviderError && e.code === 'old_bill') setFromTab({ ...fromTab, old: oldBill(fromTab.invoice) });
      else setProblem(say(e));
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

  /** Follows a payment whose dollars are in the jar, until they have left it. */
  const follow = useCallback(async (quote: Quote, by: string, payer: string, again = false) => {
    const provider = clientOf(by);
    const control = new AbortController();
    stop.current = control;
    followed.add(quote.hash);
    const over = () => {
      const mine = findMine(quote.hash);
      if (mine) keep({ ...mine, over: true });
    };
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
        const reached = stepOf(p, 'shop_paid')?.at;
        if (reached) setShopAt((t) => t || (again ? reached * 1000 : Date.now()));
        const secret = stepOf(p, 'shop_paid')?.secret;
        if (p.state === 'claimed') {
          // "Paid" only when this browser checked the receipt and the ledger agrees.
          const fits = !!secret && (await checkReceipt(secret, quote.hash));
          const onLedger = (await jar.readLock(quote.hash, payer).catch(() => null))?.state === 'paid';
          setVerified(fits);
          setEnded(Date.now());
          if (fits && onLedger) {
            over();
            setPhase('done');
          } else {
            setProblem('The provider reports a payment, but the receipt does not check out in this browser. Open the payment to see what the ledger says.');
            setPhase('stopped');
          }
        } else if (secret) setVerified(await checkReceipt(secret, quote.hash));
        if (p.state === 'returned' && (await jar.readLock(quote.hash, payer).catch(() => null))?.state === 'owed') {
          setProblem(p.error ?? 'Your account did not take the dollars back. Open the payment to send them home.');
          setPhase('stopped');
        } else if (p.state === 'returned') {
          over();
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
    } finally {
      followed.delete(quote.hash);
    }
    void refreshWallet.current();
  }, []);

  /** After a reload: the ledger says whether there is still something in the jar, and the payment goes on where it was. */
  const resume = useCallback(
    async (m: Mine) => {
      const { hash } = m.quote;
      followed.add(hash);
      const by = m.by ?? config.api;
      const show = () => {
        setResumed(true);
        setPriced({ invoice: decodeInvoice(m.invoice!), quote: m.quote, percent: 0, market: 0, check: m.check, silent: !!m.silent, by });
        setAcceptBy(m.acceptBy);
        setStarted(m.at * 1000);
      };
      let seen = await jar.readLock(hash, m.payer).catch(() => null);
      const early = !seen && !!m.invoice && idle.current && nowSeconds() - m.at < LANDS;
      if (early) {
        // The page went away in the very moment in which the dollars left. They are on the ledger soon, or never.
        show();
        setPhase('locking');
        while (!seen && nowSeconds() - m.at < LANDS) {
          await new Promise((done) => setTimeout(done, 2500));
          if (mineNow.current !== hash) return;
          seen = await jar.readLock(hash, m.payer).catch(() => null);
        }
        if (!seen) {
          reset();
          setProblem('The last payment did not reach the ledger, so your dollars are still in your wallet.');
          return;
        }
      }
      const open = seen?.state === 'waiting' || seen?.state === 'accepted';
      // Whoever has begun something new in the meantime is not pulled back, and neither is anybody to a payment of yesterday.
      if (!m.invoice || !seen || !(early || idle.current) || (!open && (m.silent || nowSeconds() - m.at > 600))) {
        followed.delete(hash);
        return;
      }
      show();
      setAcceptBy(seen.acceptBy);
      if (m.silent) {
        setPhase('waiting');
        return;
      }
      setPhase(seen.state === 'accepted' ? 'accepted' : 'locked');
      await follow(m.quote, by, m.payer, true);
    },
    [follow, reset],
  );
  const idle = useRef(true);
  idle.current = phase === 'code' && !priced;
  const looked = useRef<string | null>(null);
  useEffect(() => {
    if (!wallet.address || looked.current === wallet.address) return;
    looked.current = wallet.address;
    const last = openOnes(wallet.address, nowSeconds()).find((m) => m.invoice && !followed.has(m.quote.hash));
    if (last) void resume(last);
  }, [wallet.address, resume]);

  const lock = useCallback(async () => {
    if (!priced || !wallet.address) return;
    const { quote, invoice, by } = priced;
    const payer = wallet.address;
    setProblem(null);
    setPhase('signing');
    let signed: string;
    let acceptAt: number;
    try {
      const built = await jar.buildLock(payer, quote, invoice.text, wallet.smart, { withoutPrice: !!priced.unchecked, nobodyHasPaid: !!priced.old });
      signed = await wallet.sign(built.xdr);
      acceptAt = built.acceptBy;
    } catch (e) {
      // Not a dead end, but nobody signs without that check before the page has said so.
      if (e instanceof LedgerError && e.code === 'no_price') setPriced({ ...priced, unchecked: true });
      else if (e instanceof LedgerError && e.code === 'old_bill') setPriced({ ...priced, old: e.message });
      else setProblem(say(e));
      setPhase('price');
      return;
    }
    // Remembered before it leaves, so a closed tab still finds its way back to these dollars.
    const lockTx = toHex(TransactionBuilder.fromXDR(signed, config.passphrase).hash());
    keep({ quote, payer, lockTx, acceptBy: acceptAt, check: priced.check, memo: priced.to ? `To ${priced.to.name}` : (priced.invoice.description ?? ''), at: Math.floor(nowSeconds()), silent: priced.silent, invoice: invoice.text, ...(isOurs(by) ? {} : { by }) });
    followed.add(quote.hash);
    setAcceptBy(acceptAt);
    setStarted(Date.now());
    setPhase('locking');
    try {
      await jar.sendLock(signed);
    } catch (e) {
      // A lost answer does not mean a lost lock. The ledger decides.
      const seen = await jar.readLock(quote.hash, payer).catch(() => null);
      if (seen?.state !== 'waiting' && seen?.state !== 'accepted') {
        followed.delete(quote.hash);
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
    await follow(quote, by, payer);
  }, [priced, wallet, follow]);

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
      if (mine) keep({ ...mine, refundTx: tx, over: true });
      followed.delete(hash);
      setHomeTx(tx);
      setEnded(Date.now());
      setPhase('returned');
      void wallet.refresh();
    } catch (e) {
      // Anyone may send them home, so somebody else can have been faster.
      const seen = await jar.readLock(hash, wallet.address!).catch(() => null);
      if (seen?.state === 'returned') {
        const mine = findMine(hash);
        if (mine) keep({ ...mine, over: true });
        followed.delete(hash);
        setEnded(Date.now());
        setPhase('returned');
        void wallet.refresh();
        return;
      }
      setProblem(say(e));
      setPhase('waiting');
    }
  }, [priced, wallet]);

  return { phase, priced, target, fromTab, payTab, payment, problem, paidBefore, started, ended, shopAt, resumed, verified, homeTx, acceptBy, read, open, payAddress, buyFromShop, choose, lock, sendHome, reset };
}
export type Pay = ReturnType<typeof usePay>;
