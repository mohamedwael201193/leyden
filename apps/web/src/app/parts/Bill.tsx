import type { Invoice } from '@leyden/pay';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';

import { partsOf, type Part } from '../../lib/bill';
import { contractLink } from '../../lib/config';
import { clock, sats, short } from '../../lib/format';
import { jar } from '../../lib/jar';

/** The shop's bill as the contract itself reads it. Every line on the right comes from the ledger, not from us. */
export function Bill({ invoice }: { invoice: Invoice }) {
  const { text } = invoice;
  const seen = useQuery({ queryKey: ['bill', text], queryFn: () => jar.readBill(text), staleTime: Infinity, retry: 2 });
  const b = seen.data;
  // The browser has read it too. If the two ever disagreed, nobody should pay.
  const same = b && b.hash === invoice.hash && b.node === invoice.payee && b.msat === invoice.msat && b.endsAt === invoice.expiresAt;
  const lines: { kind: Part['kind']; name: string; value: string }[] = b
    ? [
        { kind: 'amount', name: 'The shop gets', value: sats(Number(b.msat) / 1000) },
        { kind: 'hash', name: 'Only this secret opens the jar', value: short(b.hash, 8, 8) },
        { kind: 'ends', name: 'The bill runs out at', value: clock(b.endsAt) },
        { kind: 'signature', name: 'Signed by the shop’s node', value: short(b.node, 8, 8) },
      ]
    : [];
  return (
    <div className="bill">
      <h2>{b ? 'The contract has read the bill' : seen.isError ? 'The contract did not answer' : 'The contract is reading the bill'}</h2>
      <p className="bill__text" aria-label="The invoice, letter by letter">
        {partsOf(text).map((p, i) => (
          <span key={i} className={`is-${p.kind}${b ? ' is-read' : ''}`}>
            {p.text}
          </span>
        ))}
      </p>
      <dl className="bill__lines" aria-busy={seen.isLoading}>
        {b
          ? lines.map((l, i) => (
              <motion.div key={l.name} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.12 * i, duration: 0.3 }}>
                <dt>
                  <i className={`is-${l.kind}`} aria-hidden /> {l.name}
                </dt>
                <dd className="num">{l.value}</dd>
              </motion.div>
            ))
          : [0, 1, 2, 3].map((i) => <span key={i} className={seen.isError ? 'bill__none' : 'wait-bar'} />)}
      </dl>
      <p className="bill__foot">
        {b && same ? (
          <>
            <Check size={19} aria-hidden /> Your browser reads the same. <a className="link" href={contractLink} target="_blank" rel="noreferrer">See the contract</a>
          </>
        ) : b ? (
          'Your browser reads something else. Do not pay this.'
        ) : seen.isError ? (
          'It reads the bill again before it takes any dollars.'
        ) : (
          'It takes the shop’s signature apart on the ledger, so nobody in between can change what you pay for.'
        )}
      </p>
    </div>
  );
}
