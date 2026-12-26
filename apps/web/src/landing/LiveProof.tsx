import { checkReceipt } from '@leyden/pay';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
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
  const last = useLatest(5).data?.find((p) => p.state === 'claimed' && stepOf(p, 'shop_paid')?.secret);
  const fits = useQuery({ queryKey: ['hero', last?.hash], queryFn: () => checkReceipt(stepOf(last!, 'shop_paid')!.secret!, last!.hash), enabled: !!last, staleTime: Infinity });
  const refused = useQuery({ queryKey: ['wrong-letter'], queryFn: refusesWrongLetter, staleTime: Infinity, retry: 1 });
  const ms = last ? paidMs(last) : null;
  if (!(last && fits.data) && !refused.data) return null;
  return (
    <ul className="live" aria-label="What this page has checked while it opened">
      {last && fits.data && (
        <li>
          <Check size={20} strokeWidth={3} aria-hidden />
          <Link to={`/app/payments/${last.hash}`}>
            <b>
              {sats(last.sats)} arrived {ago(last.updatedAt)}
              {ms ? `, in ${Math.round(ms / 1000)} s` : ''}
            </b>
            <span>Your browser has checked its receipt.</span>
          </Link>
        </li>
      )}
      {refused.data && (
        <li>
          <Check size={20} strokeWidth={3} aria-hidden />
          <a href="#read">
            <b>A bill with one wrong letter was refused</b>
            <span>By the live contract, while this page opened.</span>
          </a>
        </li>
      )}
    </ul>
  );
}
