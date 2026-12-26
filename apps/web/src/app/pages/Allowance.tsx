import { useQuery } from '@tanstack/react-query';
import { Bot, ChevronDown, Eye, KeyRound, ReceiptText, ScanSearch, Send, ShieldAlert, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { LimitJar } from '../../figures/LimitJar';
import { give, given, linkOf, readLink, takeAway, type Held } from '../../lib/allowances';
import { dollars, short } from '../../lib/format';
import { jar } from '../../lib/jar';
import { savedPasskey } from '../../lib/passkey';
import { Chip, Note } from '../parts/Note';
import { CopyButton, QrCode } from '../parts/Qr';
import { KeepIt, WalletStep } from '../parts/SignIn';
import { useWallet } from '../wallet';
import { Problem } from './Pay';

const LIMITS = ['10000000', '50000000', '200000000'];
const say = (e: unknown) => (e instanceof Error ? e.message : 'That did not work. Please try again.');

/** The owner's side: give a key that can only pay bills, see what it spent, take it away. */
export function AllowancePage() {
  const w = useWallet();
  const [made, setMade] = useState<Held | null>(null);
  const list = useQuery({ queryKey: ['given', w.address], queryFn: () => given(w.address!), enabled: w.kind === 'passkey', refetchInterval: 20_000 });
  return (
    <div>
      <header className="head">
        <h1>Give an allowance</h1>
        <p>A key for a program, a child or a colleague. It pays Lightning bills from your account up to a limit each day, and can do nothing else.</p>
      </header>
      <div className="receipt">
        <section className="card receipt__steps" aria-live="polite">
          {w.kind !== 'passkey' ? <NeedFinger /> : made ? <HandOver held={made} done={() => setMade(null)} /> : <Give onMade={(h) => { setMade(h); void list.refetch(); }} />}
        </section>
        <section className="card receipt__proof">
          {w.kind === 'passkey' && list.data?.length ? (
            <>
              <h2>Given by this account</h2>
              <ul className="given">
                {list.data.map((g) => (
                  <GivenRow key={g.rule} g={g} done={() => void list.refetch()} />
                ))}
              </ul>
            </>
          ) : (
            <>
              <h2>What such a key can do</h2>
              <div className="can">
                <div className="can__jar">
                  <LimitJar left={1n} limit={1n} />
                </div>
                <div>
                  <h3>It can</h3>
                  <ul>
                    <li>Pay a bill that a shop&rsquo;s own Lightning node has signed</li>
                    <li>Only at a price that the contract has compared with the market</li>
                  </ul>
                  <h3>It cannot</h3>
                  <ul className="is-no">
                    <li>Take more than the limit, whatever it pays</li>
                    <li>Raise the limit, or give the key to others</li>
                    <li>Touch anything else in your account</li>
                  </ul>
                </div>
              </div>
              <Note icon={ShieldAlert} name="If somebody steals the key:">
                they can pay a bill of their own with it, up to the limit of one day, and never more. A contract on Stellar keeps these rules.
              </Note>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function NeedFinger() {
  const w = useWallet();
  if (!w.address) return <WalletStep />;
  return (
    <div className="stack">
      <h2>This needs a fingerprint account</h2>
      <p>Only an account that is a contract can give out keys with limits. It opens with your fingerprint, your face or your device&rsquo;s PIN.</p>
      {w.kind === 'test' ? (
        <KeepIt />
      ) : (
        <button type="button" className="btn" onClick={w.forget}>
          Open one
        </button>
      )}
    </div>
  );
}

function Give({ onMade }: { onMade: (h: Held) => void }) {
  const [limit, setLimit] = useState(LIMITS[1]!);
  const [name, setName] = useState('');
  const [bill, setBill] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setProblem(null);
    try {
      // The contract reads the shop's node out of one of its bills, so nobody has to copy a key by hand.
      const shops = bill.trim() ? [(await jar.readBill(bill.trim().replace(/^lightning:/i, '').toLowerCase())).node] : [];
      onMade(await give(savedPasskey()!, name.trim() || 'Allowance', limit, shops));
    } catch (e) {
      setProblem(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <h2>How much each day?</h2>
      <div className="amounts" role="group" aria-label="Limit for a day">
        {LIMITS.map((a) => (
          <button key={a} type="button" aria-pressed={limit === a} className={limit === a ? 'is-on' : ''} onClick={() => setLimit(a)}>
            <b className="num">{dollars(a, 0)}</b>
          </button>
        ))}
      </div>
      <div className="paste paste--one">
        <label htmlFor="who">Who is it for?</label>
        <div>
          <input id="who" value={name} onChange={(e) => setName(e.target.value)} maxLength={20} placeholder="Shopping agent" autoComplete="off" />
        </div>
      </div>
      <details className="given__only">
        <summary>
          Only for one Lightning node <ChevronDown size={20} aria-hidden />
        </summary>
        <div className="paste paste--one">
          <label htmlFor="shop">A bill of the shop</label>
          <p>The key then pays only bills of the same node. A shop with its own node is alone there, and one with a wallet service shares it with others.</p>
          <div>
            <input id="shop" value={bill} onChange={(e) => setBill(e.target.value)} placeholder="lntbs…" spellCheck={false} autoComplete="off" />
          </div>
        </div>
      </details>
      <button className="btn" disabled={busy}>
        <KeyRound size={20} aria-hidden /> {busy ? 'Waiting for your touch and the ledger' : `Give ${dollars(limit, 0)} a day`}
      </button>
      <Problem text={problem} />
    </form>
  );
}

function HandOver({ held, done }: { held: Held; done: () => void }) {
  const [agent, setAgent] = useState(false);
  const { name, ...key } = held;
  const setup = JSON.stringify({ mcpServers: { leyden: { command: 'node', args: ['packages/agent/dist/main.js'], env: { LEYDEN_ALLOWANCE: JSON.stringify(key) } } } }, null, 2);
  const link = linkOf(held);
  return (
    <div className="stack">
      <h2>{name} can pay now</h2>
      <Note icon={Eye} name="Shown once.">
        Whoever has this key can spend the allowance, and nothing beyond it.
      </Note>
      <div className="tabs" role="tablist" aria-label="Who gets it">
        <button type="button" role="tab" aria-selected={!agent} onClick={() => setAgent(false)}>
          A person
        </button>
        <button type="button" role="tab" aria-selected={agent} onClick={() => setAgent(true)}>
          <Bot size={19} aria-hidden /> An AI agent
        </button>
      </div>
      {agent ? (
        <>
          <p>For any agent that speaks the Model Context Protocol. It gets four tools:</p>
          <p className="chips">
            <Chip icon={Wallet}>What is left</Chip>
            <Chip icon={ScanSearch}>Read a bill</Chip>
            <Chip icon={ReceiptText}>Pay a bill</Chip>
            <Chip icon={Send}>Pay an address</Chip>
          </p>
          <pre className="cmd given__setup" tabIndex={0}>
            <code>{setup.replace(held.secret, `${held.secret.slice(0, 5)}…`)}</code>
          </pre>
        </>
      ) : (
        <>
          <QrCode text={link} exact label="A link that hands over the allowance" className="given__qr" />
          <a className="link" href={link} target="_blank" rel="noreferrer">
            Or open it in a new tab and pay with it
          </a>
        </>
      )}
      <div className="row">
        <CopyButton key={String(agent)} text={agent ? setup : link} label={agent ? 'Copy the settings' : 'Copy the link'} className="btn" />
        <button type="button" className="btn btn--line" onClick={done}>
          Done
        </button>
      </div>
    </div>
  );
}

function GivenRow({ g, done }: { g: Awaited<ReturnType<typeof given>>[number]; done: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const end = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await takeAway(savedPasskey()!, g.rule);
      done();
    } catch (e) {
      setProblem(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <li>
      <div className="given__jar">{g.state && <LimitJar left={g.state.left} limit={g.state.limit} />}</div>
      <div>
        <h3>{g.name}</h3>
        {g.state ? (
          <>
            <p className="given__left num">
              <b>{dollars(g.state.left)}</b> of {dollars(g.state.limit, 0)} left today
            </p>
            <p className="chips">
              <Chip>{dollars(g.state.spent)} spent</Chip>
              {g.state.shops.length > 0 && <Chip>For one node</Chip>}
            </p>
          </>
        ) : (
          <p>Not one of ours. Take it away.</p>
        )}
        <button type="button" className="btn btn--line btn--sm" disabled={busy} onClick={() => void end()}>
          {busy ? 'Taking it' : 'Take it away'}
        </button>
      </div>
      <Problem text={problem} />
    </li>
  );
}

/** The other side: somebody opens the link they were given. */
export function SpendPage() {
  const { hash } = useLocation();
  const go = useNavigate();
  const w = useWallet();
  const [held] = useState(() => readLink(hash));
  // The key leaves the address bar at once, so that it is on no screenshot.
  useEffect(() => {
    if (hash) history.replaceState(history.state, '', '/app/spend');
  }, [hash]);
  const state = useQuery({ queryKey: ['held', held?.account, held?.rule], queryFn: () => jar.allowance(held!), enabled: !!held });
  if (!held || (state.isFetched && !state.data)) {
    return (
      <div className="card empty">
        <h1>{held ? 'This allowance has ended' : 'This link is not complete'}</h1>
        <p>{held ? 'The owner of the account has taken it away.' : 'Ask for the whole link again, or scan the code once more.'}</p>
        <Link className="btn" to="/app">
          Pay with your own wallet
        </Link>
      </div>
    );
  }
  return (
    <div className="card empty lost">
      <div>
        <h1>{state.data ? `${dollars(state.data.limit, 0)} a day for you` : 'Reading your allowance'}</h1>
        <p>Somebody lets you pay Lightning bills from their account.</p>
        <dl className="facts is-row">
          <div>
            <dt>Left today</dt>
            <dd className="num">{state.data ? dollars(state.data.left) : <span className="wait-bar" />}</dd>
          </div>
          <div>
            <dt>From the account</dt>
            <dd className="mono">{short(held.account, 4, 4)}</dd>
          </div>
        </dl>
        <button
          type="button"
          className="btn"
          disabled={!state.data}
          onClick={() => {
            w.useAllowance(held);
            void go('/app');
          }}
        >
          Pay with it
        </button>
        {w.address && <Note icon={Wallet}>Your own wallet stays in this browser and comes back when you remove the allowance.</Note>}
      </div>
      <div className="lost__jar">
        <LimitJar left={state.data?.left ?? 0n} limit={state.data?.limit ?? 1n} label={state.data ? `A jar with what is left today: ${dollars(state.data.left)} of ${dollars(state.data.limit, 0)}` : 'A jar'} />
      </div>
    </div>
  );
}
