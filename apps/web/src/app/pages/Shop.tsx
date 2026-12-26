import type { ShopInvoice } from '@leyden/pay';
import { motion } from 'framer-motion';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { nowSeconds } from '../../lib/clock';
import { provider } from '../../lib/config';
import { dollars } from '../../lib/format';
import { useStatus } from '../../lib/live';
import { shopSaysPaid } from '../../lib/shop';
import { Borrowed } from '../parts/Borrowed';
import { DemoPay } from '../parts/DemoPay';
import { CopyButton, QrCode } from '../parts/Qr';
import { Ring, useNow } from '../parts/Ring';
import { Sales } from '../parts/Sales';
import { WalletStep } from '../parts/SignIn';
import { useReceive } from '../useReceive';
import { useWallet } from '../wallet';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

/** A shop's till. The shop's own one ends in the shopkeeper's Stellar wallet, the demo one in somebody else's. */
export function ShopPage() {
  const [params, setParams] = useSearchParams();
  const demo = params.get('till') === 'demo';
  return (
    <div className="till-page">
      <header className="head">
        <h1>{demo ? 'Demo shop' : 'Your till'}</h1>
        <p>
          {demo
            ? 'Pay this one with Leyden from another phone. What it earns pays our demo customer.'
            : 'Type a price. A Lightning wallet on the Mutinynet test network pays it, and you get dollars on Stellar.'}
        </p>
      </header>
      <div className="tabs" role="tablist" aria-label="Which till">
        <button type="button" role="tab" aria-selected={!demo} onClick={() => setParams({})}>
          Your till
        </button>
        <button type="button" role="tab" aria-selected={demo} onClick={() => setParams({ till: 'demo' })}>
          Demo shop
        </button>
      </div>
      {demo ? <DemoTill /> : <OwnTill />}
    </div>
  );
}

function OwnTill() {
  const wallet = useWallet();
  const flow = useReceive();
  const down = useStatus().data;
  const { phase, offer } = flow;
  if (!wallet.address) {
    return (
      <section className="card till-wallet">
        <WalletStep />
      </section>
    );
  }
  if (wallet.kind === 'allowance') {
    return (
      <section className="card till-wallet">
        <Borrowed />
      </section>
    );
  }
  if (wallet.balance?.usdc === null) return <LineFirst />;
  const moving = phase === 'held' || phase === 'locked' || phase === 'claiming';
  return (
    <div className="till-desk">
      <div className={`till is-${phase === 'done' ? 'paid' : 'open'}`}>
        {phase === 'done' && offer ? (
          <Paid stroops={offer.stroops} note={flow.heldAt ? `In your wallet after ${((flow.doneAt - flow.heldAt) / 1000).toFixed(1)} s` : 'In your wallet'} onNext={flow.reset} />
        ) : phase === 'invoice' && offer ? (
          <div className="till__code">
            <h2 className="num">{dollars(offer.stroops)}</h2>
            <QrCode text={offer.invoice} label="Lightning code for this sale" />
            <p>Scan with a Lightning wallet on Mutinynet</p>
            <DemoPay offer={offer} />
            <div className="row">
              <CopyButton text={offer.invoice} />
              <Ring until={offer.expiresAt} total={600} label="This code ends in" size={72} />
            </div>
          </div>
        ) : moving && offer ? (
          <div className="till__code" role="status">
            <h2 className="num">{dollars(offer.stroops)}</h2>
            <p>{phase === 'held' ? 'The customer paid. The dollars are on their way into the jar.' : phase === 'locked' ? 'Your dollars are in the jar.' : wallet.kind === 'own' ? 'Approve in your wallet, and the jar pays you.' : 'Opening the jar with your secret.'}</p>
            {flow.problem && (
              <>
                <p className="problem" role="alert">
                  {flow.problem}
                </p>
                <button type="button" className="btn" onClick={flow.retry}>
                  Open the jar again
                </button>
              </>
            )}
          </div>
        ) : ['expired', 'returned', 'failed'].includes(phase) ? (
          <div className="till__code" role="status">
            <h2>No sale</h2>
            <p>{phase === 'expired' ? 'Nobody paid this code in time.' : phase === 'returned' ? 'The dollars were not taken in time, so the customer got the payment back.' : (flow.receipt?.error ?? 'This payment stopped.')}</p>
            <button type="button" className="btn" onClick={flow.reset}>
              Next customer
            </button>
          </div>
        ) : (
          <Keypad busy={phase === 'asking' ? 'Making the code' : null} problem={flow.problem ?? (down && !down.ready ? down.reason : null)} blocked={!!down && !down.ready} onCharge={(s) => void flow.ask(s)} />
        )}
      </div>
      <Sales key={phase} scope="today" address={wallet.address} />
    </div>
  );
}

function LineFirst() {
  const wallet = useWallet();
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <section className="card till-wallet">
      <div className="stack">
        <h2>Your account needs a USDC line first</h2>
        <p>Stellar accounts accept a token only after they say so. One transaction opens the line and swaps 50 test XLM for test USDC.</p>
        <button type="button" className="btn" disabled={!!wallet.busy} onClick={() => wallet.topUp().catch((e) => setProblem(e instanceof Error ? e.message : 'The wallet did not answer.'))}>
          {wallet.busy ?? 'Open the USDC line'}
        </button>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    </section>
  );
}

function DemoTill() {
  const [bill, setBill] = useState<(ShopInvoice & { stroops: string; at: number }) | null>(null);
  const [state, setState] = useState<'idle' | 'asking' | 'open' | 'paid'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const ask = async (stroops: string) => {
    setState('asking');
    setProblem(null);
    try {
      setBill({ ...(await provider.shopInvoice({ stroops })), stroops, at: nowSeconds() });
      setState('open');
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The shop’s wallet did not answer.');
      setState('idle');
    }
  };
  const again = useCallback(() => {
    setBill(null);
    setState('idle');
  }, []);
  useEffect(() => {
    if (state !== 'open' || !bill) return;
    const t = setInterval(async () => {
      // Straight to the shop's own wallet. The provider is not asked.
      if (await shopSaysPaid(bill.check).catch(() => false)) setState('paid');
    }, 1500);
    return () => clearInterval(t);
  }, [state, bill]);
  return (
    <div className={`till is-${state}`}>
      {state === 'paid' && bill ? (
        <Paid stroops={bill.stroops} onNext={again} />
      ) : state === 'open' && bill ? (
        <div className="till__code">
          <h2 className="num">{dollars(bill.stroops)}</h2>
          <QrCode text={bill.invoice} />
          <p>
            Scan to pay <Waited since={bill.at} />
          </p>
          <div className="row">
            <CopyButton text={bill.invoice} />
            <button type="button" className="btn btn--line btn--sm" onClick={again}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <Keypad busy={state === 'asking' ? 'Asking the shop’s wallet' : null} problem={problem} onCharge={(s) => void ask(s)} />
      )}
    </div>
  );
}

function Keypad({ busy, problem, blocked, onCharge }: { busy: string | null; problem: string | null; blocked?: boolean; onCharge: (stroops: string) => void }) {
  const [typed, setTyped] = useState('2.00');
  const [fresh, setFresh] = useState(true);
  const limits = useStatus().data?.limits;
  const [least, most] = [Number(limits?.minStroops ?? 5_000_000) / 100_000, Number(limits?.maxStroops ?? 250_000_000) / 100_000];
  const cents = Math.round(Number(typed || '0') * 100);
  const fits = cents >= least && cents <= most;
  const press = (k: string) => {
    setTyped((t) => {
      const now = fresh ? '' : t;
      if (k === '⌫') return now.slice(0, -1);
      if (k === '.' && now.includes('.')) return now;
      if (/\.\d\d$/.test(now) || now.length > 5) return now;
      return now + k;
    });
    setFresh(false);
  };
  return (
    <>
      <output className="till__sum num" aria-label="Amount">
        ${typed || '0'}
      </output>
      <div className="till__keys">
        {KEYS.map((k) => (
          <button key={k} type="button" onClick={() => press(k)} aria-label={k === '⌫' ? 'Delete' : k}>
            {k}
          </button>
        ))}
      </div>
      <button type="button" className="btn till__go" disabled={!fits || !!busy || blocked} onClick={() => onCharge(String(cents * 100_000))}>
        {busy ?? (fits ? `Charge ${dollars(String(cents * 100_000))}` : `Between ${dollars(String(least * 100_000))} and ${dollars(String(most * 100_000))}`)}
      </button>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function Paid({ stroops, note, onNext }: { stroops: string; note?: string; onNext: () => void }) {
  return (
    <div className="till__paid" role="status">
      <svg viewBox="0 0 120 120" width="150" height="150" aria-hidden>
        <motion.circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" strokeWidth="8" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.6 }} />
        <motion.path d="M36 62 L53 79 L86 43" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.45, delay: 0.4 }} />
      </svg>
      <h2>Paid</h2>
      <p className="num">{dollars(stroops)}</p>
      {note && <span className="till__note">{note}</span>}
      <button type="button" className="btn btn--line" onClick={onNext}>
        Next customer
      </button>
    </div>
  );
}

function Waited({ since }: { since: number }) {
  return <span className="num">{Math.max(0, Math.floor(useNow(1000) - since))} s</span>;
}
