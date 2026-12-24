import type { ShopInvoice } from '@leyden/pay';
import { motion } from 'framer-motion';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';

import { provider } from '../../lib/config';
import { dollars } from '../../lib/format';
import { useStatus } from '../../lib/live';
import { shopSaysPaid } from '../../lib/shop';
import { nowSeconds } from '../../lib/clock';
import { useNow } from '../parts/Ring';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'];

/** A shop's till. Open it on one phone and pay it from another. */
export function ShopPage() {
  const [typed, setTyped] = useState('4.00');
  const [fresh, setFresh] = useState(true);
  const [bill, setBill] = useState<(ShopInvoice & { stroops: string; at: number }) | null>(null);
  const [state, setState] = useState<'idle' | 'asking' | 'open' | 'paid'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const limits = useStatus().data?.limits;
  const [least, most] = [Number(limits?.minStroops ?? 5_000_000) / 100_000, Number(limits?.maxStroops ?? 250_000_000) / 100_000];
  const cents = Math.round(Number(typed || '0') * 100);
  const fits = cents >= least && cents <= most;

  const press = (k: string) => {
    setProblem(null);
    setTyped((t) => {
      const now = fresh ? '' : t;
      setFresh(false);
      if (k === '⌫') return now.slice(0, -1);
      if (k === '.' && now.includes('.')) return now;
      if (/\.\d\d$/.test(now) || now.length > 5) return now;
      return now + k;
    });
  };
  const ask = async () => {
    setState('asking');
    setProblem(null);
    try {
      const stroops = String(cents * 100_000);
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
    setFresh(true);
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
    <div className="till-page">
      <header className="head">
        <h1>Shop screen</h1>
        <p>Open this on a second phone, or let a friend scan it. The wallet behind it belongs to an independent test service.</p>
      </header>
      <div className={`till is-${state}`}>
        {state === 'paid' && bill ? (
          <div className="till__paid" role="status">
            <svg viewBox="0 0 120 120" width="150" height="150" aria-hidden>
              <motion.circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" strokeWidth="8" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.6 }} />
              <motion.path d="M36 62 L53 79 L86 43" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.45, delay: 0.4 }} />
            </svg>
            <h2>Paid</h2>
            <p className="num">{dollars(bill.stroops)}</p>
            <button type="button" className="btn btn--line" onClick={again}>
              Next customer
            </button>
          </div>
        ) : state === 'open' && bill ? (
          <div className="till__code">
            <h2 className="num">{dollars(bill.stroops)}</h2>
            <Code text={bill.invoice} />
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
            <button type="button" className="btn till__go" disabled={!fits || state === 'asking'} onClick={() => void ask()}>
              {state === 'asking' ? 'Asking the shop’s wallet' : fits ? `Charge ${dollars(String(cents * 100_000))}` : `Between ${dollars(String(least * 100_000))} and ${dollars(String(most * 100_000))}`}
            </button>
            {problem && (
              <p className="problem" role="alert">
                {problem}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Waited({ since }: { since: number }) {
  return <span className="num">{Math.max(0, Math.floor(useNow(1000) - since))} s</span>;
}

function Code({ text }: { text: string }) {
  const { modules } = QRCode.create(text.toUpperCase(), { errorCorrectionLevel: 'L' });
  const n = modules.size;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (modules.get(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return (
    <svg className="till__qr" viewBox={`-3 -3 ${n + 6} ${n + 6}`} role="img" aria-label="Lightning code to scan" shapeRendering="crispEdges">
      <rect x="-3" y="-3" width={n + 6} height={n + 6} fill="#fff" />
      <path d={d} fill="#17202b" />
    </svg>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn btn--sm"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      }}
    >
      {done ? 'Copied' : 'Copy the code'}
    </button>
  );
}
