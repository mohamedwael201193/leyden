import { checkReceipt } from '@leyden/pay';
import { useQuery } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Check, X, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';

import { config } from '../lib/config';
import { ago, sats } from '../lib/format';
import { paidMs, stepOf, useLatest } from '../lib/live';
import { WRONG_LETTER } from '../lib/recorded';

/** Asks the live contract to read a bill with one wrong letter. True only if it says that the letter is wrong. */
async function refusesWrongLetter(): Promise<boolean> {
  const r = await fetch(config.rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'simulateTransaction', params: { transaction: WRONG_LETTER } }),
    signal: AbortSignal.timeout(12_000),
  });
  const { result } = (await r.json()) as { result?: { error?: string } };
  return /Error\(Contract, #41\)/.test(result?.error ?? '');
}

/** What happened before the first press: the last shop that was paid, and a forgery that the contract has just refused. */
export function LiveProof() {
  const still = useReducedMotion();
  const latest = useLatest(5);
  const last = latest.data?.find((p) => p.state === 'claimed' && stepOf(p, 'shop_paid')?.secret);
  const fits = useQuery({ queryKey: ['hero', last?.hash], queryFn: () => checkReceipt(stepOf(last!, 'shop_paid')!.secret!, last!.hash), enabled: !!last, staleTime: Infinity });
  const refused = useQuery({ queryKey: ['wrong-letter'], queryFn: refusesWrongLetter, staleTime: Infinity, retry: 1 });
  const ms = last ? paidMs(last) : null;
  const arrive = { initial: still ? false : { opacity: 0, y: -8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } } as const;
  const paid = last && fits.data;
  // The card is there from the start, so nothing on the first screen moves when the answers come.
  const waiting = [latest.isLoading || (!!last && fits.isLoading), refused.isLoading];
  if (!paid && !refused.data && !waiting.some(Boolean)) return null;
  return (
    <ul className="live" aria-label="What this page has checked while it opened" aria-busy={waiting.some(Boolean)}>
      {paid ? (
        <motion.li key="paid" {...arrive}>
          <Link to={`/app/payments/${last.hash}`}>
            <i className="is-paid" aria-hidden>
              <Check size={20} strokeWidth={3.2} />
            </i>
            <span>
              <b className="num">
                {sats(last.sats)} arrived {ago(last.updatedAt)}
                {ms ? `, in ${Math.round(ms / 1000)} s` : ''}
              </b>
              Receipt checked by your browser
            </span>
            <ArrowRight size={19} aria-hidden />
          </Link>
        </motion.li>
      ) : (
        waiting[0] && <Wait text="Asking for the last payment" />
      )}
      {refused.data ? (
        <motion.li key="refused" {...arrive}>
          <a href="#read">
            <i className="is-refused" aria-hidden>
              <X size={20} strokeWidth={3.2} />
            </i>
            <span>
              <b>A bill with one wrong letter was refused</b>
              By the live contract, on this visit
            </span>
            <ArrowRight size={19} aria-hidden />
          </a>
        </motion.li>
      ) : (
        waiting[1] && <Wait text="Handing the contract a forged bill" />
      )}
    </ul>
  );
}

function Wait({ text }: { text: string }) {
  return (
    <li className="live__wait">
      <i aria-hidden>
        <Zap size={18} fill="currentColor" strokeWidth={0} />
      </i>
      <span>
        <b>{text}</b>
        <span className="wait-bar" />
      </span>
    </li>
  );
}
