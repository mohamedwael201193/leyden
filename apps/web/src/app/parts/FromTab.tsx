import { History } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { dollars, sats, short } from '../../lib/format';
import { receiverSaysPaid } from '../../lib/shop';
import { Deal, Problem } from '../pages/Pay';
import type { Pay } from '../usePay';
import { Note } from './Note';
import { Printer } from './Printer';

/** Under a dollar, four places say more than two. */
const exact = (stroops: string) => dollars(stroops, BigInt(stroops) < 10_000_000n ? 4 : 2);
const satsOf = (msat: bigint | null) => Number(((msat ?? 0n) + 999n) / 1000n);

/** The price of an invoice while a tab is open. The jar stays one press away. */
export function TabPrice({ flow }: { flow: Pay }) {
  const { invoice, tab, stroops, market, to, check, old } = flow.fromTab!;
  const fair = (Number(invoice.msat) / 1e11) * market * 1e7;
  const over = Number(stroops) - fair;
  const left = BigInt(tab.amount) - BigInt(tab.spent) - BigInt(stroops);
  const busy = flow.phase === 'tabbing';
  const rows: [string, string][] = [
    ['Above the market', over / fair > 0.025 ? `${exact(String(Math.max(0, Math.round(over))))}, for the way` : `${((over / fair) * 100).toFixed(1)}%, fee inside`],
    ['On the ledger', 'Nothing, until the tab closes'],
    ['Left on the tab afterwards', dollars(left)],
  ];
  return (
    <div className="stack">
      <h2 className="num">{exact(stroops)}</h2>
      <p className="price__to">
        <b className="num">{sats(satsOf(invoice.msat))}</b> to <span className="wrap-any">{to ? to.name : `the shop${invoice.description ? `, for ${invoice.description.toLowerCase()}` : ''}`}</span>
      </p>
      <Deal rows={rows} />
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={() => void flow.payTab()}>
          {busy ? 'Paying the shop' : old ? 'Nobody has paid it, so pay' : 'Pay from your tab'}
        </button>
        <button type="button" className="btn btn--line" disabled={busy} onClick={flow.reset}>
          Cancel
        </button>
      </div>
      {old && (
        <Note icon={History} name="Has anybody paid this already?">
          {old}
        </Note>
      )}
      <button type="button" className="link" disabled={busy} onClick={() => void flow.read(invoice.text, { check, to, jar: true })}>
        Pay it through the jar instead, on the ledger
      </button>
      <Problem text={flow.problem} />
    </div>
  );
}

export function TabPaid({ flow }: { flow: Pay }) {
  const { invoice, paid, to, check } = flow.fromTab!;
  const [said, setSaid] = useState<'ask' | 'asking' | 'paid' | 'unpaid' | 'no'>('ask');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const who = to ? to.name : 'The shop’s wallet';
  const ask = async () => {
    setSaid('asking');
    try {
      setSaid((await receiverSaysPaid(check!, invoice.text)) ? 'paid' : 'unpaid');
    } catch {
      setSaid('no');
    }
  };
  return (
    <div className="stack">
      <h2 ref={title} tabIndex={-1}>
        Paid in {paid!.seconds.toFixed(1)} seconds
      </h2>
      <p>From your tab, without a transaction. Your signature counts only with the {to ? 'receiver' : 'shop'}&rsquo;s own secret, and this browser has checked it.</p>
      {check && (
        <div className={`ask ${said === 'paid' ? 'is-ok' : ''}`}>
          <div>
            <b>{said === 'paid' ? `${who} says: paid` : said === 'unpaid' ? `${who} says: not paid yet` : said === 'no' ? `${who} did not answer` : 'Do not take our word for it'}</b>
            <span>
              {to ? 'That address' : 'The service that holds this wallet'} is run by somebody else.{' '}
              {said === 'paid' && (
                <a className="link" href={check} target="_blank" rel="noreferrer">
                  Read its answer
                </a>
              )}
            </span>
          </div>
          {said !== 'paid' && (
            <button type="button" className="btn btn--line btn--sm" onClick={() => void ask()} disabled={said === 'asking'}>
              {said === 'asking' ? 'Asking' : to ? 'Ask them' : 'Ask the shop'}
            </button>
          )}
        </div>
      )}
      <div className="row">
        <button type="button" className="btn" onClick={flow.reset}>
          Pay another
        </button>
        <Link className="btn btn--line" to="/app/tab">
          See your tab
        </Link>
      </div>
    </div>
  );
}

export function TabPaper({ flow }: { flow: Pay }) {
  const { invoice, paid, to } = flow.fromTab!;
  return (
    <Printer
      heading={to?.name ?? (invoice.description || 'Lightning payment')}
      sub={new Date(paid!.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
      stamp="Paid"
      lines={[
        [to ? 'They received' : 'Shop received', sats(satsOf(invoice.msat))],
        ['You paid', exact(paid!.stroops)],
        ['It took', `${paid!.seconds.toFixed(1)} s`],
        ['Secret', short(paid!.secret, 6, 6)],
        ['Checked here', 'It fits'],
      ]}
    />
  );
}
