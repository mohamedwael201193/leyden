import type { Offer } from '@leyden/pay';
import { Coffee } from 'lucide-react';
import { useState } from 'react';

import { provider } from '../../lib/config';
import { dollars } from '../../lib/format';
import { useStatus } from '../../lib/live';

/** The mint keeps a few sats back for the route. */
const ROUTE_SATS = 40;

/** Lets a visitor without a Lightning wallet see a code being paid: real test sats, from a wallet at a public mint. */
export function DemoPay({ offer }: { offer: Offer }) {
  const demo = useStatus().data?.demo;
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  if (!demo) return null;
  if (BigInt(offer.stroops) > BigInt(demo.maxStroops)) return <p className="small">Our demo customer pays codes up to {dollars(demo.maxStroops)}. For this one, use a Lightning wallet.</p>;
  if (demo.sats < offer.sats + ROUTE_SATS) return <p className="small">Our demo customer has spent its test coins. It earns more whenever someone buys a coffee on the Pay page.</p>;
  const pay = async () => {
    setState('sending');
    setProblem(null);
    try {
      await provider.demoPay(offer.hash);
      setState('sent');
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The demo customer did not answer.');
      setState('idle');
    }
  };
  return (
    <div className="demo-pay">
      <button type="button" className="btn" disabled={state !== 'idle'} onClick={() => void pay()}>
        <Coffee size={19} aria-hidden /> {state === 'idle' ? 'Let our demo customer pay it' : state === 'sending' ? 'Asking the demo customer' : 'The payment is on its way'}
      </button>
      <p className="small">It spends what the demo shop earned, from a wallet at a public Lightning mint.</p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
