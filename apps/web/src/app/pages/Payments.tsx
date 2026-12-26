import { type Lock, checkReceipt } from '@leyden/pay';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Check, Hourglass, Landmark, Undo2, X } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import { Pins } from '../../figures/Pins';
import { txLink } from '../../lib/config';
import { jarOf } from '../../lib/jar';
import { ago, clock, day, dollars, sats, short } from '../../lib/format';
import { paidMs, stepOf, useLatest } from '../../lib/live';
import { allMine, findMine, keep, type Mine } from '../../lib/memory';
import { findPayment, isOurs, placeOf } from '../../lib/providers';
import { Address, Hex, Note } from '../parts/Note';
import { useNow } from '../parts/Ring';
import { Sales } from '../parts/Sales';
import { openedAt, savedTab, settledTabs, type SettledTab } from '../../lib/tab';
import { useWallet } from '../wallet';

/** The visitor's own browser does this, and the pins show how each digit falls into place. */
const hashOf = (hex: string) => (/^[0-9a-f]{64}$/i.test(hex) ? bytesToHex(sha256(hexToBytes(hex))) : '0'.repeat(64));

const WORD: Record<Lock['state'], [string, string]> = { waiting: ['Waiting', 'is-wait'], accepted: ['Being paid', 'is-wait'], paid: ['Paid', 'is-ok'], returned: ['Came back', 'is-back'], owed: ['Waits for you', 'is-wait'] };

export function PaymentsPage() {
  const [params, setParams] = useSearchParams();
  const everyone = params.get('of') === 'everyone';
  const received = params.get('of') === 'received';
  const wallet = useWallet();
  return (
    <div>
      <header className="head">
        <h1>Payments</h1>
        <p>{everyone ? 'The latest payments this provider finished, straight from its record.' : received ? 'What this account received here, each with the transaction that paid it.' : 'What this browser paid, and the tabs that it bought from.'}</p>
      </header>
      <div className="tabs" role="tablist" aria-label="Whose payments">
        <button type="button" role="tab" aria-selected={!everyone && !received} onClick={() => setParams({})}>
          Paid
        </button>
        <button type="button" role="tab" aria-selected={received} onClick={() => setParams({ of: 'received' })}>
          Received
        </button>
        <button type="button" role="tab" aria-selected={everyone} onClick={() => setParams({ of: 'everyone' })}>
          Everyone
        </button>
      </div>
      {everyone ? <Everyone /> : received ? <Sales scope="all" address={wallet.address ?? ''} /> : <MineList />}
    </div>
  );
}

/** The tab that is open now, and those that are settled. */
function myTabs(): (SettledTab & { open: boolean })[] {
  const now = savedTab();
  const settled = settledTabs().map((t) => ({ ...t, open: false }));
  return now && now.closeTx == null ? [{ ...now, at: openedAt(now), open: true }, ...settled] : settled;
}

function MineList() {
  const [list] = useState(() => [...allMine().map((m) => ({ at: m.at, key: m.quote.hash, row: <MineRow mine={m} /> })), ...myTabs().map((t) => ({ at: t.at, key: t.openTx, row: <TabRow tab={t} /> }))].sort((a, b) => b.at - a.at));
  if (!list.length) {
    return (
      <div className="card empty">
        <h2>No payments yet</h2>
        <p>Your first one takes less than half a minute.</p>
        <Link className="btn" to="/app">
          Pay a code
        </Link>
      </div>
    );
  }
  return (
    <ul className="card list">
      {list.map(({ key, row }) => (
        <Fragment key={key}>{row}</Fragment>
      ))}
    </ul>
  );
}

/** Many purchases in one row: on the ledger they are one, too. */
function TabRow({ tab }: { tab: SettledTab & { open: boolean } }) {
  const inside = (
    <>
      <Sign tone={tab.open ? 'is-wait' : 'is-ok'} />
      <span className="list__what">
        <b>
          A tab, {tab.count} {tab.count === 1 ? 'purchase' : 'purchases'}
        </b>
        <span>{ago(tab.at)}</span>
      </span>
      <span className={`tag ${tab.open ? 'is-wait' : 'is-ok'}`}>{tab.open ? 'Open' : 'Settled'}</span>
      <b className="num list__sum">{dollars(tab.spent, 4)}</b>
    </>
  );
  return (
    <li>
      {tab.open ? (
        <Link to="/app/tab">
          {inside}
          <ArrowRight size={20} aria-hidden />
        </Link>
      ) : (
        <a href={txLink(tab.closeTx || tab.openTx)} target="_blank" rel="noreferrer">
          {inside}
          <ArrowUpRight size={20} aria-hidden />
        </a>
      )}
    </li>
  );
}

/** The state as a sign at the head of the row, so a list can be read without its words. */
function Sign({ tone }: { tone: string }) {
  return (
    <span className={`list__sign ${tone}`} aria-hidden>
      {tone === 'is-ok' ? <Check size={21} strokeWidth={3} /> : tone === 'is-back' ? <Undo2 size={20} strokeWidth={2.6} /> : tone === 'is-none' ? <X size={20} strokeWidth={2.8} /> : <Hourglass size={19} strokeWidth={2.4} />}
    </span>
  );
}

const useLock = (mine: Mine) => useQuery({ queryKey: ['lock', mine.quote.hash, mine.payer], queryFn: () => jarOf(mine).readLock(mine.quote.hash, mine.payer), refetchInterval: (q) => (q.state.data && ['paid', 'returned'].includes(q.state.data.state) ? false : 6_000) });

function MineRow({ mine }: { mine: Mine }) {
  const { data: lock, isLoading, isError } = useLock(mine);
  const [word, tone] = lock ? WORD[lock.state] : [isLoading ? 'Reading' : isError ? 'No answer' : 'Never sent', lock === null ? 'is-none' : ''];
  return (
    <li>
      <Link to={`/app/payments/${mine.quote.hash}`}>
        <Sign tone={tone} />
        <span className="list__what">
          <b>
            <Address text={mine.memo || 'Lightning payment'} />
          </b>
          <span>{ago(mine.at)}</span>
        </span>
        <span className={`tag ${tone}`}>{word}</span>
        <b className="num list__sum">{dollars(mine.quote.stroops)}</b>
        <ArrowRight size={20} aria-hidden />
      </Link>
    </li>
  );
}

function Everyone() {
  const { data, isLoading, isError, refetch } = useLatest(20);
  if (isLoading) return <div className="card list is-loading" aria-busy="true" aria-label="Loading payments">{[0, 1, 2, 3].map((i) => <span key={i} className="wait-bar" />)}</div>;
  if (isError || !data) {
    return (
      <div className="card empty" role="alert">
        <h2>The provider did not answer</h2>
        <button type="button" className="btn" onClick={() => void refetch()}>
          Ask again
        </button>
      </div>
    );
  }
  if (!data.length) return <div className="card empty"><h2>Nobody has paid yet</h2><Link className="btn" to="/app">Be the first</Link></div>;
  return (
    <ul className="card list">
      {data.map((p) => (
        <li key={p.hash}>
          <Link to={`/app/payments/${p.hash}`}>
            <Sign tone={p.state === 'claimed' ? 'is-ok' : 'is-back'} />
            <span className="list__what">
              <b>{p.memo || 'Lightning payment'}</b>
              <span className="num">
                {ago(p.updatedAt)}
                {p.state === 'claimed' && paidMs(p) ? `, in ${Math.round(paidMs(p)! / 1000)} s` : ''}
              </span>
            </span>
            <span className={`tag ${p.state === 'claimed' ? 'is-ok' : 'is-back'}`}>{p.state === 'claimed' ? 'Paid' : 'Came back'}</span>
            <b className="num list__sum">{dollars(p.stroops)}</b>
            <ArrowRight size={20} aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const STEP: Record<string, string> = { locked: 'Dollars went into the jar', accepted: 'Provider promised to pay', shop_paid: 'Shop was paid over Lightning', claimed: 'Secret opened the jar', returned: 'Dollars came back' };

/** "to name@shop.com", "for two flat whites", or just how it travelled. */
const what = (memo: string | undefined) => (!memo || memo === 'Lightning payment' ? 'over Lightning' : memo.startsWith('To ') ? `to ${memo.slice(3)}` : `for ${memo.toLowerCase()}`);

export function ReceiptPage() {
  const hash = (useParams().hash ?? '').toLowerCase();
  const ok = /^[0-9a-f]{64}$/.test(hash);
  const mine = findMine(hash);
  const found = useQuery({ queryKey: ['payment', hash], queryFn: () => findPayment(hash, mine?.by), enabled: ok, retry: false, refetchInterval: (q) => (q.state.data && ['claimed', 'returned'].includes(q.state.data.payment.state) ? false : 4_000) });
  const payment = { data: found.data?.payment };
  // Several people can have dollars in the jar for one invoice, so the ledger wants to know whose.
  const payer = mine?.payer ?? payment.data?.payer ?? null;
  const lock = useQuery({ queryKey: ['lock', hash, payer], queryFn: () => jarOf(mine).readLock(hash, payer!), enabled: ok && !!payer, refetchInterval: 6_000 });
  const node = lock.data?.bill?.node;
  const proof = useQuery({ queryKey: ['proof', hash, node], queryFn: () => jarOf(mine).receipt(hash, node!), enabled: !!node && lock.data?.state === 'paid' });
  const secret = payment.data && stepOf(payment.data, 'shop_paid')?.secret;
  const fits = useQuery({ queryKey: ['fits', hash, secret], queryFn: () => checkReceipt(secret!, hash), enabled: !!secret });
  if (!ok || (found.isFetched && !payment.data && (!payer || (lock.isFetched && !lock.data)))) {
    return (
      <div className="card empty">
        <h1>No payment under this address</h1>
        <p>Check the link. A receipt&rsquo;s address is the invoice&rsquo;s own hash.</p>
        <Link className="btn" to="/app/payments">
          All payments
        </Link>
      </div>
    );
  }
  const stroops = lock.data?.amount ?? payment.data?.stroops ?? mine?.quote.stroops ?? '0';
  const state = lock.data ? WORD[lock.data.state] : null;
  return (
    <div>
      <nav className="crumbs" aria-label="Where you are">
        <Link to="/app/payments">Payments</Link> <span aria-hidden>/</span> <span className="mono">{short(hash, 6, 6)}</span>
      </nav>
      <header className="head">
        <h1>
          {dollars(stroops)} <Address text={what(mine?.memo || payment.data?.memo)} />
        </h1>
        {state && <span className={`tag ${state[1]}`}>{state[0]}</span>}
      </header>
      <div className="receipt">
        <section className="card receipt__steps">
          <h2>What happened</h2>
          <ol className="line">
            {(payment.data?.steps ?? []).map((s, i, all) => (
              <Post key={s.name} name={s.name} when={i === 0 ? at(s.at) : after(s.at - all[i - 1]!.at)} tx={s.tx} />
            ))}
            {!payment.data && mine && <Post name="locked" when={at(mine.at)} tx={mine.lockTx} />}
            {mine?.refundTx && !payment.data?.steps.some((s) => s.name === 'returned') && <Post name="returned" tx={mine.refundTx} />}
          </ol>
          {lock.data && <TakeBack lock={lock.data} hash={hash} mine={mine} done={() => void lock.refetch()} />}
        </section>
        <section className="card receipt__proof">
          <h2>The proof</h2>
          {secret ? (
            <>
              <p className={`verdict ${fits.data ? 'is-ok' : fits.isFetched ? 'is-bad' : ''}`} role="status">
                {fits.data ? <Check size={24} strokeWidth={3} aria-hidden /> : <X size={24} strokeWidth={3} aria-hidden />}
                {fits.data ? 'Your browser hashed the secret, and it fits this invoice.' : 'This secret does not fit the invoice.'}
              </p>
              <Pins lock={hash} tried={hashOf(secret)} />
              <dl className={`fit ${fits.data ? 'is-ok' : ''}`}>
                <div>
                  <dt>Secret from the shop</dt>
                  <dd>
                    <Hex text={secret} />
                  </dd>
                </div>
                <div className="fit__by" aria-hidden>
                  <span>SHA-256</span>
                </div>
                <div>
                  <dt>Invoice hash</dt>
                  <dd>
                    <Hex text={hash} />
                  </dd>
                </div>
              </dl>
              {node && (
                <dl className="facts">
                  <div>
                    <dt>Lightning node that signed the bill</dt>
                    <dd>
                      <Hex text={node} />
                    </dd>
                  </div>
                </dl>
              )}
            </>
          ) : (
            <p>The shop has not given a secret for this one, so the jar never opened for the provider.</p>
          )}
          {proof.data && (
            <Note icon={Landmark} name="The contract keeps this receipt.">
              This node gave out the secret of its bill at {clock(proof.data.at)} on {day(proof.data.at)}. Any other contract can ask for it.
            </Note>
          )}
          {payment.data && (
            <dl className="facts is-row">
              <div>
                <dt>Shop received</dt>
                <dd className="num">{sats(payment.data.sats)}</dd>
              </div>
              <div>
                <dt>From the jar</dt>
                <dd className="num">{dollars(stroops)}</dd>
              </div>
              {found.data && !isOurs(found.data.url) && (
                <div>
                  <dt>Paid by</dt>
                  <dd className="wrap-any">{placeOf(found.data.url)}</dd>
                </div>
              )}
            </dl>
          )}
        </section>
      </div>
    </div>
  );
}

const at = (unix: number) => new Date(unix * 1000).toLocaleTimeString('en-GB');
const after = (s: number) => (s < 1 ? 'less than a second later' : `${Math.round(s)} ${Math.round(s) === 1 ? 'second' : 'seconds'} later`);

/** One thing that happened, and the transaction that proves it. */
function Post({ name, when, tx }: { name: string; when?: string; tx?: string }) {
  return (
    <li>
      <span aria-hidden>{name === 'returned' ? <Undo2 size={18} strokeWidth={3} /> : <Check size={18} strokeWidth={3} />}</span>
      <div>
        <b>{STEP[name]}</b>
        {when && <span className="num">{when}</span>}
      </div>
      {tx && (
        <a className="chip chip--link mono" href={txLink(tx)} target="_blank" rel="noreferrer" aria-label={`Transaction ${short(tx, 4, 4)}`}>
          {short(tx, 4, 4)} <ArrowUpRight size={16} aria-hidden />
        </a>
      )}
    </li>
  );
}

function TakeBack({ lock, hash, mine, done }: { lock: Lock; hash: string; mine: Mine | undefined; done: () => void }) {
  const wallet = useWallet();
  const now = useNow(1000);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (lock.state === 'paid' || lock.state === 'returned') return null;
  // The provider let go of them, but the payer's account did not take them. They can go home at any time.
  const owed = lock.state === 'owed';
  const opens = owed ? 0 : (lock.state === 'waiting' ? lock.acceptBy : lock.refundAt) + 4;
  const open = now >= opens;
  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const { xdr } = await jarOf(mine).refund(hash, lock.payer, wallet.sender!);
      const tx = await jarOf(mine).sendRefund(await wallet.sign(xdr));
      if (mine) keep({ ...mine, refundTx: tx });
      done();
      void wallet.refresh();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'The refund did not go through. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="takeback">
      <p>{owed ? 'The payer’s account did not take these dollars. Once it can hold USDC again, anyone can send them home.' : open ? 'The wait is over. Anyone can send these dollars back to the payer.' : `The dollars can come back from ${new Date(opens * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.`}</p>
      <button type="button" className="btn" disabled={!open || busy || !wallet.address} onClick={() => void go()}>
        <Undo2 size={20} aria-hidden /> {busy ? 'Sending it back' : 'Send it back'}
      </button>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
