import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Info } from 'lucide-react';
import { Link } from 'react-router-dom';

import { config, contractLink } from '../../lib/config';
import { ago, dollars, sats, seconds, short } from '../../lib/format';
import { paidMs, useLatest, useStatus } from '../../lib/live';
import { isOurSecond, listed, placeOf } from '../../lib/providers';
import { Count } from '../../ui/Count';
import { Broken } from '../parts/Market';
import { Chip, Note } from '../parts/Note';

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
  if (isLoading) return <div className="stack is-loading" aria-busy="true" aria-label="Loading">{[150, 190, 260].map((h) => <div key={h} className="card is-blank" style={{ height: h }}><span className="wait-bar" /><span className="wait-bar" /></div>)}</div>;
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
  const lines = [5_000, 10_000, 20_000, 40_000].filter((ms) => ms < top);
  const receive = s.canReceiveSats ?? 0;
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
          <p>{latest?.[0] ? `The last payment finished ${ago(latest[0].updatedAt)}.` : (s.reason ?? 'It pays any code within its limits.')}</p>
          {!s.ready && s.reason && latest?.[0] && <p>{s.reason}</p>}
        </div>
        <Link className="btn" to="/app">
          Pay a code
        </Link>
        <Channel send={s.canSendSats} receive={receive} worth={room} />
      </div>
      <dl className="card strip">
        <div>
          <dt>Shops paid</dt>
          <dd>
            <Count to={s.totals.paid} format={(n) => Math.round(n).toLocaleString('en-US')} />
          </dd>
          <dd>{dollars(s.totals.stroops)} from jars</dd>
        </div>
        {s.tab && (
          <div>
            <dt>Bought from tabs</dt>
            <dd>
              <Count to={s.tab.purchases} format={(n) => Math.round(n).toLocaleString('en-US')} />
            </dd>
            <dd>{s.tab.medianMs ? `${dollars(s.tab.stroops)}, ${seconds(s.tab.medianMs)} each on its side` : dollars(s.tab.stroops)}</dd>
          </div>
        )}
        <div>
          <dt>Received from Lightning</dt>
          <dd>
            <Count to={s.totals.received ?? 0} format={(n) => Math.round(n).toLocaleString('en-US')} />
          </dd>
          <dd>{dollars(s.totals.receivedStroops ?? '0')} to receivers</dd>
        </div>
        <div>
          <dt>Sent back</dt>
          <dd>
            <Count to={s.totals.returned} format={(n) => Math.round(n).toLocaleString('en-US')} />
          </dd>
          <dd>{s.totals.rehearsed === undefined ? 'Rehearsed refunds not counted' : `and ${s.totals.rehearsed.toLocaleString('en-US')} rehearsed refunds`}</dd>
        </div>
        <div>
          <dt>In its own wallet</dt>
          <dd className="num">{held ? `$${held.usdc.toFixed(2)}` : <span className="wait-bar" />}</dd>
          <dd className="num">{held ? `${Math.round(held.xlm).toLocaleString('en-US')} XLM for network fees` : 'Reading the ledger'}</dd>
        </div>
        <Note icon={Info}>All of it is test money, and our own tests are included.</Note>
      </dl>
      <section className="card pace">
        <header>
          <h2>Seconds from lock to paid shop</h2>
          {s.totals.medianMs && <Chip tone="is-now">Half take less than {seconds(s.totals.medianMs)}</Chip>}
        </header>
        {times.length ? (
          <div className="pace__plot">
            {lines.map((ms) => (
              <span key={ms} className="pace__line num" style={{ bottom: `${(ms / top) * 100}%` }} aria-hidden>
                {ms / 1000}
              </span>
            ))}
            <div className="bars" role="group" aria-label={`The last ${times.length} payments took between ${seconds(Math.min(...times.map((t) => t.ms)))} and ${seconds(top)}`}>
              {times.map((t, i) => (
                <Link key={t.hash} to={`/app/payments/${t.hash}`} aria-label={`${seconds(t.ms)}, open this payment`} style={{ height: `${Math.max(8, (t.ms / top) * 100)}%` }}>
                  <span className="num">{(t.ms / 1000).toFixed(0)}</span>
                  {i === times.length - 1 && <em>Latest</em>}
                </Link>
              ))}
            </div>
          </div>
        ) : (
          <p>The first payment will appear here.</p>
        )}
      </section>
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
    </div>
  );
}

/** What the provider can still move, as one tube: what it can send on the left, what it can take in on the right. */
function Channel({ send, receive, worth }: { send: number; receive: number; worth: number | null }) {
  const all = send + receive;
  if (!all) return null;
  return (
    <div className="channel" role="img" aria-label={`It can still send ${sats(send)} and receive ${sats(receive)}`}>
      <span>
        Can send <b className="num">{sats(send)}</b>
        {worth !== null && <span className="num">, about ${worth.toLocaleString('en-US')}</span>}
      </span>
      {receive > 0 && (
        <span>
          Can receive <b className="num">{sats(receive)}</b>
        </span>
      )}
      <i aria-hidden>
        <i style={{ width: `${(send / all) * 100}%` }} />
      </i>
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
        Anybody can put themselves on this list with a bond of a dollar or more. The contract keeps the list and the bonds. A provider that promises, and then neither pays nor gives the dollars back within 48 hours, loses a tenth of the payment to the payer.
      </p>
      {isError && <p className="problem">The ledger did not answer.</p>}
      <table className="everybody">
        <thead>
          <tr>
            <th scope="col">Provider</th>
            <th scope="col">Bond</th>
            <th scope="col">Tied now</th>
            <th scope="col">Its word</th>
          </tr>
        </thead>
        <tbody>
          {(data ?? []).map((p) => (
            <tr key={p.address}>
              <th scope="row">
                <b>{/^https?:/.test(p.url) ? placeOf(p.url) : short(p.address, 6, 6)}</b>
                <a className="chip chip--link mono" href={`https://stellar.expert/explorer/testnet/account/${p.address}`} target="_blank" rel="noreferrer">
                  {short(p.address, 5, 5)} <ArrowUpRight size={16} aria-hidden />
                </a>
                {p.address === ours ? <Chip tone="is-now">This one</Chip> : isOurSecond(p.url) && <Chip>Also ours, without a Lightning node</Chip>}
              </th>
              <td className="num" data-name="Bond">
                {dollars(p.bond)}
              </td>
              <td className="num" data-name="Tied now">
                {dollars(p.tied)}
              </td>
              <td>
                <Broken n={p.broken} />
              </td>
            </tr>
          ))}
          {!data && !isError && (
            <tr>
              <td colSpan={4}>
                <span className="wait-bar" />
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="row">
        <a className="link" href={`${config.repo}/blob/main/docs/PROVIDER.md`} target="_blank" rel="noreferrer">
          Run your own, with or without a Lightning node <ArrowUpRight size={17} aria-hidden />
        </a>
      </div>
    </section>
  );
}
