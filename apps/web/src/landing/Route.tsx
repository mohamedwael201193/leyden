import { Count } from '../ui/Count';
import { Reveal } from '../ui/Reveal';
import { txLink } from '../lib/config';
import { ago, dollars, seconds } from '../lib/format';
import { stepOf, useLatest, useStatus } from '../lib/live';

export function Route() {
  const status = useStatus().data;
  const last = useLatest(20).data?.find((p) => p.state === 'claimed');
  const claim = last && stepOf(last, 'claimed')?.tx;
  return (
    <section className="route" aria-labelledby="route-title">
      <div className="wrap">
        <h2 id="route-title" className="route__line">
          <span className="route__logo is-usdc">
            <img src="/logos/usdc.svg" alt="" width="64" height="64" />
          </span>{' '}
          Dollars on{' '}
          <span className="route__logo is-stellar">
            <img src="/logos/stellar.svg" alt="" width="64" height="64" />
          </span>{' '}
          Stellar can pay a shop that only knows{' '}
          <span className="route__logo is-btc">
            <img src="/logos/btc.svg" alt="" width="64" height="64" />
          </span>{' '}
          Lightning.
        </h2>
        <Reveal className="route__facts">
          <dl>
            <div>
              <dt>Test payments finished</dt>
              <dd>{status ? <Count to={status.totals.paid} format={(n) => Math.round(n).toLocaleString('en-US')} /> : <span className="wait-bar" />}</dd>
            </div>
            <div>
              <dt>From lock to paid shop</dt>
              <dd>{status?.totals.medianMs ? <Count to={status.totals.medianMs} format={seconds} /> : <span className="wait-bar" />}</dd>
            </div>
            {status?.tab?.medianMs != null && (
              <div>
                <dt>From an open tab</dt>
                <dd>
                  <Count to={status.tab.medianMs} format={seconds} />
                </dd>
              </div>
            )}
            <div>
              <dt>{status?.tab ? 'Fee, 2 sats at least' : 'Fee'}</dt>
              <dd>{status ? <Count to={status.limits.feeBps / 100} format={(n) => `${n.toFixed(n % 1 ? 1 : 0)}%`} /> : <span className="wait-bar" />}</dd>
            </div>
          </dl>
          {last && claim && (
            <p>
              The last one paid {dollars(last.stroops)} {ago(last.updatedAt)}.{' '}
              <a className="link" href={txLink(claim)} target="_blank" rel="noreferrer">
                See it on Stellar
              </a>
            </p>
          )}
        </Reveal>
      </div>
    </section>
  );
}
