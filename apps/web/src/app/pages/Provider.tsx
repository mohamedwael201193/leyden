import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';

import { config, contractLink } from '../../lib/config';
import { ago, dollars, sats, seconds, short } from '../../lib/format';
import { paidMs, useLatest, useStatus } from '../../lib/live';
import { isOurSecond, listed, placeOf } from '../../lib/providers';
import { Count } from '../../ui/Count';

const useHeld = (address: string | undefined) =>
  useQuery({
    queryKey: ['held', address],
    enabled: !!address,
    refetchInterval: 30_000,
    queryFn: async () => {
      const r = await fetch(`${config.horizon}/accounts/${address}`);
      if (!r.ok) throw new Error('no answer');
      const j = (await r.json()) as { balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }[] };
      return {
        usdc: Number(j.balances.find((b) => b.asset_code === 'USDC' && b.asset_issuer === config.usdcIssuer)?.balance ?? 0),
        xlm: Number(j.balances.find((b) => b.asset_type === 'native')?.balance ?? 0),
      };
    },
  });

export function ProviderPage() {
  const { data: s, isLoading, isError, refetch } = useStatus();
  const latest = useLatest(20).data;
  const held = useHeld(s?.provider).data;
  if (isLoading) return <div className="board" aria-busy="true" aria-label="Loading">{[0, 1, 2, 3].map((i) => <div key={i} className="card tile"><span className="wait-bar" /></div>)}</div>;
  if (isError || !s) {
    return (
      <div className="card empty" role="alert">
        <h1>The provider does not answer</h1>
        <p>Open payments stay in the jar. After the deadline anyone can send them home, and they can only go to the payer.</p>
        <button type="button" className="btn" onClick={() => void refetch()}>
          Ask again
        </button>
      </div>
    );
  }
  const room = s.price ? Math.floor((s.canSendSats / 1e8) * Number(s.price.usdPerBtc)) : null;
  const times = (latest ?? []).map((p) => ({ hash: p.hash, ms: paidMs(p) })).filter((x): x is { hash: string; ms: number } => x.ms !== null).slice(0, 16).reverse();
  const top = Math.max(1, ...times.map((t) => t.ms));
  return (
    <div>
      <header className="head">
        <h1>Provider, live</h1>
        <p>It pays the shops and is repaid from the jar. Anyone can run one.</p>
      </header>
      <div className={`card state ${s.ready ? 'is-ok' : 'is-bad'}`} role="status">
        <span className="state__lamp" aria-hidden />
        <div>
          <h2>{s.ready ? 'Ready to pay' : 'Not paying right now'}</h2>
          <p>{s.ready ? `It can still send ${sats(s.canSendSats)}${room !== null ? `, about $${room.toLocaleString('en-US')}` : ''}${s.canReceiveSats ? `, and receive ${sats(s.canReceiveSats)}` : ''}.` : s.reason}</p>
        </div>
        <Link className="btn" to="/app">
          Pay a code
        </Link>
      </div>
      <div className="board">
        <div className="card tile">
          <h2>Payments finished</h2>
          <b>
            <Count to={s.totals.paid} format={(n) => Math.round(n).toLocaleString('en-US')} />
          </b>
          <span>{dollars(s.totals.stroops)} in test dollars, our own tests included</span>
        </div>
        <div className="card tile">
          <h2>Sent back</h2>
          <b>
            <Count to={s.totals.returned} format={(n) => Math.round(n).toLocaleString('en-US')} />
          </b>
          <span>Failed payments. Refunds you rehearse are not counted</span>
        </div>
        <div className="card tile">
          <h2>Received from Lightning</h2>
          <b>
            <Count to={s.totals.received ?? 0} format={(n) => Math.round(n).toLocaleString('en-US')} />
          </b>
          <span>{dollars(s.totals.receivedStroops ?? '0')} into receivers&rsquo; wallets</span>
        </div>
        <div className="card tile is-wide">
          <h2>Seconds from lock to paid shop</h2>
          {times.length ? (
            <>
              <div className="bars" role="img" aria-label={`The last ${times.length} payments took between ${seconds(Math.min(...times.map((t) => t.ms)))} and ${seconds(top)}`}>
                {times.map((t) => (
                  <Link key={t.hash} to={`/app/payments/${t.hash}`} title={seconds(t.ms)} style={{ height: `${Math.max(8, (t.ms / top) * 100)}%` }}>
                    <span className="num">{(t.ms / 1000).toFixed(0)}</span>
                  </Link>
                ))}
              </div>
              <span>{s.totals.medianMs ? `Half of all payments take less than ${seconds(s.totals.medianMs)}` : ''}</span>
            </>
          ) : (
            <span>The first payment will appear here.</span>
          )}
        </div>
        <div className="card tile">
          <h2>In its own wallet</h2>
          <b className="num">{held ? `$${held.usdc.toFixed(2)}` : '…'}</b>
          <span className="num">{held ? `${Math.round(held.xlm).toLocaleString('en-US')} XLM for network fees` : 'Reading the ledger'}</span>
        </div>
      </div>
      <section className="card rules">
        <h2>The rules it keeps</h2>
        <dl className="facts is-row">
          <div>
            <dt>One payment</dt>
            <dd className="num">
              {dollars(s.limits.minStroops)} to {dollars(s.limits.maxStroops, 0)}
            </dd>
          </div>
          <div>
            <dt>Its fee</dt>
            <dd className="num">{s.limits.feeBps / 100}%</dd>
          </div>
          <div>
            <dt>Must promise within</dt>
            <dd className="num">{s.limits.acceptSeconds / 60} minutes</dd>
          </div>
          <div>
            <dt>Bitcoin price</dt>
            <dd className="num" title={s.price ? `${s.price.sources.join(' and ')} agree` : 'Quotes are paused'}>
              {s.price ? `$${Math.round(Number(s.price.usdPerBtc)).toLocaleString('en-US')}` : 'No price'}
            </dd>
          </div>
          <div>
            <dt>Last way back</dt>
            <dd className="num">{s.limits.refundSeconds / 3600} hours</dd>
          </div>
        </dl>
        <div className="row">
          <a className="link" href={contractLink} target="_blank" rel="noreferrer">
            Contract {short(s.contract, 5, 5)} <ArrowUpRight size={17} aria-hidden />
          </a>
          <a className="link" href={`https://stellar.expert/explorer/testnet/account/${s.provider}`} target="_blank" rel="noreferrer">
            Provider {short(s.provider, 5, 5)} <ArrowUpRight size={17} aria-hidden />
          </a>
        </div>
      </section>
      <Everybody ours={s.provider} />
      {latest?.[0] && <p className="quiet">The last payment finished {ago(latest[0].updatedAt)}.</p>}
    </div>
  );
}

/** The list that the contract keeps. A wallet needs no other directory. */
function Everybody({ ours }: { ours: string }) {
  const { data, isError } = useQuery({ queryKey: ['listed'], queryFn: listed, refetchInterval: 60_000 });
  return (
    <section className="card rules">
      <h2>Everybody who can pay</h2>
      <p>
        Anybody can put themselves on this list with a bond of a dollar or more. The contract keeps the list and the bonds. A provider that promises and does not deliver loses a tenth of the payment to the payer.
      </p>
      {isError && <p>The ledger did not answer.</p>}
      <ul className="market__all">
        {(data ?? []).map((p) => (
          <li key={p.address}>
            <div>
              <b>{/^https?:/.test(p.url) ? placeOf(p.url) : short(p.address, 6, 6)}</b>
              <a className="link" href={`https://stellar.expert/explorer/testnet/account/${p.address}`} target="_blank" rel="noreferrer">
                {short(p.address, 5, 5)}
              </a>
              {p.address === ours ? <em>This one</em> : isOurSecond(p.url) && <em>Also ours, without a Lightning node</em>}
            </div>
            <span className="num">{dollars(p.bond)} bond</span>
            <span className="num">{dollars(p.tied)} tied to open promises</span>
            <span className="num">{p.broken === 0 ? 'No broken promise' : `${p.broken} broken promises`}</span>
          </li>
        ))}
      </ul>
      <div className="row">
        <a className="link" href={`${config.repo}/blob/main/docs/PROVIDER.md`} target="_blank" rel="noreferrer">
          Run your own, with or without a Lightning node <ArrowUpRight size={17} aria-hidden />
        </a>
      </div>
    </section>
  );
}
