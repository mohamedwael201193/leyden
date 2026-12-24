import { Download, ExternalLink } from 'lucide-react';

import { txLink } from '../../lib/config';
import { clock, day, dollars, sats } from '../../lib/format';
import { salesCsv, taken, type Kept } from '../../lib/receiving';

const startOfDay = () => new Date().setHours(0, 0, 0, 0) / 1000;

function save(rows: Kept[]) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([salesCsv(rows)], { type: 'text/csv' }));
  link.download = `leyden-sales-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** What this browser received, each line with the ledger transaction that paid it. */
export function Sales({ scope, address }: { scope: 'today' | 'all'; address: string }) {
  const rows = taken(address).filter((k) => scope === 'all' || k.at >= startOfDay());
  const total = rows.reduce((sum, k) => sum + BigInt(k.offer.stroops), 0n);
  return (
    <section className="card sales" aria-label={scope === 'today' ? 'Sales today' : 'Received'}>
      <header>
        <div>
          <h2>{scope === 'today' ? 'Today' : 'Received so far'}</h2>
          <p>
            {rows.length === 0 ? 'Each sale appears here with its transaction on Stellar.' : `${rows.length} ${rows.length === 1 ? 'payment' : 'payments'}, already in your wallet as USDC.`}
          </p>
        </div>
        {rows.length > 0 && <b className="num sales__sum">{dollars(total)}</b>}
      </header>
      {rows.length > 0 && (
        <>
          <ul>
            {rows.map((k) => (
              <li key={k.offer.hash}>
                <span className="num">{scope === 'today' ? clock(k.at) : `${day(k.at)}, ${clock(k.at)}`}</span>
                <b className="num">{dollars(k.offer.stroops)}</b>
                <span className="num sales__sats">{sats(k.offer.sats)}</span>
                <a className="link" href={txLink(k.claimTx!)} target="_blank" rel="noreferrer">
                  Transaction <ExternalLink size={15} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn--line btn--sm" onClick={() => save(rows)}>
            <Download size={18} aria-hidden /> Save as CSV
          </button>
        </>
      )}
    </section>
  );
}
