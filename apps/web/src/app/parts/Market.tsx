import type { Bid, NoBid } from '@leyden/pay';
import { useState } from 'react';

import { config } from '../../lib/config';
import { dollars, short } from '../../lib/format';
import { askOthers, isOurs, isOurSecond, placeOf } from '../../lib/providers';
import type { Pay } from '../usePay';

/**
 * Everybody on the ledger can offer a price for the same invoice. The list opens only when somebody wants to see it:
 * a stranger's offer never takes the first place by itself.
 */
export function Market({ flow }: { flow: Pay }) {
  const { invoice, market, by, quote, instead } = flow.priced!;
  const [state, setState] = useState<'shut' | 'asking' | 'none' | { bids: Bid[]; others: NoBid[] }>('shut');
  const [own] = useState(isOurs(by) ? quote : null);
  const ask = async () => {
    setState('asking');
    const seen = await askOthers(invoice, market).catch(() => null);
    setState(seen ?? 'none');
  };
  if (typeof state !== 'object') {
    return (
      <div className="market">
        <button type="button" className="link" disabled={state === 'asking'} onClick={() => void ask()}>
          {state === 'asking' ? 'Asking everybody on the ledger' : state === 'none' ? 'The ledger did not answer. Ask again' : 'Ask the other providers for their price'}
        </button>
      </div>
    );
  }
  return (
    <div className="market">
      <ul aria-label="Prices of all providers">
        <li className={isOurs(by) ? 'is-on' : ''}>
          <div>
            <b>{placeOf(config.api)}</b>
            <span>{own ? 'The provider we run' : (instead ?? 'It gave no price')}</span>
          </div>
          {own && <b className="num">{dollars(own.stroops)}</b>}
          {!own ? null : isOurs(by) ? <em>Chosen</em> : <button type="button" className="link" onClick={() => void flow.read(invoice.text, { check: flow.priced!.check, to: flow.priced!.to })}>Choose</button>}
        </li>
        {state.bids.map((b) => (
          <li key={b.provider.address} className={by === b.provider.url ? 'is-on' : ''}>
            <div>
              <b>{placeOf(b.provider.url)}</b>
              <span>
                {isOurSecond(b.provider.url) && 'Also ours, without a Lightning node. '}
                {dollars(String(b.provider.bond))} bond, {b.provider.broken === 0 ? 'no broken promise' : `${b.provider.broken} broken promises`}
              </span>
            </div>
            <b className="num">{dollars(b.quote.stroops)}</b>
            {by === b.provider.url ? <em>Chosen</em> : <button type="button" className="link" onClick={() => flow.choose(b)}>Choose</button>}
          </li>
        ))}
        {state.others.map((o) => (
          <li key={o.provider.address}>
            <div>
              <b>{o.provider.url.startsWith('http') ? placeOf(o.provider.url) : short(o.provider.address, 5, 5)}</b>
              <span>{o.reason}</span>
            </div>
          </li>
        ))}
      </ul>
      {state.bids.length + state.others.length === 0 && <p className="small">Nobody else is on the ledger right now. Anybody can join with a bond of one dollar.</p>}
    </div>
  );
}
