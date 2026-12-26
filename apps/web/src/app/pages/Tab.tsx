import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Coins, Bot, ChevronDown, ExternalLink, Hourglass, Pause, Play, ShieldCheck, Timer, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Slate } from '../../figures/Slate';
import { TabWire } from '../../figures/TabWire';
import { nowSeconds } from '../../lib/clock';
import { txLink } from '../../lib/config';
import { clock, day, dollars, plain } from '../../lib/format';
import { useStatus } from '../../lib/live';
import { askLine, buyLine, desk, earlierTab, keepTab, openTab, passOf, savedTab, shopSize, TAB_CHANGED, walletOf, type Bought, type MyTab } from '../../lib/tab';
import { AmountPicker, useAmount } from '../parts/AmountPicker';
import { Borrowed } from '../parts/Borrowed';
import { ConnectApp } from '../parts/ConnectApp';
import { Chip, Note } from '../parts/Note';
import { Printer } from '../parts/Printer';
import { CopyButton } from '../parts/Qr';
import { WalletStep } from '../parts/SignIn';
import { useWallet } from '../wallet';
import { Problem } from './Pay';
import './tab.css';

const say = (e: unknown) => (e instanceof Error ? e.message : 'That did not work. Please try again.');
/** Small prices need more places: a line costs about a cent. */
const cents = (stroops: string | bigint) => dollars(stroops, 4);

/** Many small purchases, two transactions. The till for it is a slate, the way a bar keeps a tab. */
export function TabPage() {
  const [tab, setTab] = useState<MyTab | null>(savedTab);
  const change = useCallback((next: MyTab | null) => {
    keepTab(next);
    setTab(next);
  }, []);
  return (
    <div>
      <header className="head">
        <h1>{tab?.closeTx ? 'The tab is settled' : 'Buy by the cent'}</h1>
        <p>{tab ? 'Every line is a real Lightning payment. Stellar sees only the first and the last step.' : 'Put a dollar on a tab, then buy small things in under a second, with no transaction for each.'}</p>
      </header>
      {!tab ? <NoTab onOpen={change} /> : tab.closeTx ? <Settled tab={tab} again={() => change(null)} /> : <OpenTab key={tab.openTx} tab={tab} change={change} />}
    </div>
  );
}

function NoTab({ onOpen }: { onOpen: (t: MyTab) => void }) {
  const w = useWallet();
  const offer = useStatus().data?.tab;
  const [before] = useState(earlierTab);
  const [text, setText] = useState('1');
  const { stroops } = useAmount(text, offer);
  const have = w.balance?.usdc;
  const short = !!stroops && have != null && Number(stroops) > have * 1e7;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const go = async () => {
    if (!stroops) return;
    setBusy(true);
    setProblem(null);
    try {
      onOpen(await openTab({ address: w.address!, smart: w.smart, sign: w.sign }, stroops));
      void w.refresh();
    } catch (e) {
      setProblem(say(e));
      setBusy(false);
    }
  };
  return (
    <div className="receipt">
      <section className="card receipt__steps" aria-live="polite">
        {!w.address ? (
          <WalletStep />
        ) : w.kind === 'allowance' ? (
          <Borrowed />
        ) : (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void go();
            }}
          >
            <h2>How much on the tab?</h2>
            <AmountPicker text={text} onText={setText} label="Or type any amount in dollars" limits={offer} what="A tab" />
            <button className="btn" disabled={busy || !offer || !stroops || short}>
              {busy ? 'Waiting for the ledger' : !offer ? 'Asking the provider' : stroops ? `Put ${plain(stroops)} on a tab` : 'Put it on a tab'}
            </button>
            {short && <Problem text={`Your wallet has ${dollars(BigInt(Math.floor(have! * 1e7)))}. Choose less than that.`} />}
            <Problem text={problem} />
            {before && (
              <Note icon={Hourglass} name={`Your tab of ${plain(before.amount)} from before is closing.`}>
                It is in an earlier version of the contract. The provider closes it by {clock(before.until)}, and what is left comes back by itself.{' '}
                <a className="link" href={txLink(before.openTx)} target="_blank" rel="noreferrer">
                  See it on Stellar
                </a>
              </Note>
            )}
            <Note icon={Undo2} name="What you do not spend comes back.">
              Close the tab whenever you like. If the provider is gone, a contract gives everything back an hour after you ask.
            </Note>
          </form>
        )}
      </section>
      <section className="card receipt__proof tab-how">
        <h2>Two transactions, however much you buy</h2>
        <TabWire />
        <Note icon={ShieldCheck} name="You do not have to trust the provider.">
          You sign for each thing you buy. Without the shop&rsquo;s own receipt for it, your signature is worth nothing.
        </Note>
        <Note icon={Coins} name="What it costs:">
          1% of each thing you buy, and at least 2 sats, a tenth of a cent.
        </Note>
      </section>
    </div>
  );
}

function OpenTab({ tab, change }: { tab: MyTab; change: (t: MyTab | null) => void }) {
  const w = useWallet();
  const wallet = useMemo(() => walletOf(tab), [tab.secret]);
  const size = useQuery({ queryKey: ['richard'], queryFn: shopSize, staleTime: Infinity }).data ?? 0;
  const latest = useRef(tab);
  const [reading, setReading] = useState(false);
  const running = useRef(false);
  const [closing, setClosing] = useState(false);
  const [gone, setGone] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const next = useRef<{ line: number; asked: ReturnType<typeof askLine> } | null>(null);
  const update = useCallback((more: Partial<MyTab>) => {
    latest.current = { ...latest.current, ...more };
    change(latest.current);
  }, [change]);

  // The provider gives back the last voucher, and this browser checks its own signature under it.
  useEffect(() => {
    wallet.look().then(
      (v) => {
        if (v.state === 'closed') update({ closeTx: v.tx ?? '' });
        else if (wallet.state) update({ spent: wallet.state.spent.toString(), count: wallet.state.count });
      },
      () => undefined,
    );
    return () => void (running.current = false);
  }, [wallet, update]);

  // Another app, or the page for ordinary codes, has bought something from the same tab.
  useEffect(() => {
    const look = () => {
      const kept = savedTab();
      if (kept?.secret === tab.secret && kept.count > latest.current.count) update({ spent: kept.spent, count: kept.count });
    };
    addEventListener(TAB_CHANGED, look);
    return () => removeEventListener(TAB_CHANGED, look);
  }, [tab.secret, update]);

  const line = (tab.bought.at(-1)?.line ?? 0) + 1;
  const left = BigInt(tab.amount) - BigInt(tab.spent);
  const ended = size > 0 && line > size;

  const buy = async () => {
    const n = (latest.current.bought.at(-1)?.line ?? 0) + 1;
    const asked = next.current?.line === n ? next.current.asked : askLine(n);
    // The invoice for the line after this one is on its way while this one is paid.
    if (n < size) {
      next.current = { line: n + 1, asked: askLine(n + 1) };
      next.current.asked.catch(() => (next.current = null));
    }
    const b = await buyLine(wallet, n, await asked);
    update({ bought: [...latest.current.bought, b], spent: (wallet.state?.spent ?? 0n).toString(), count: wallet.state?.count ?? 0 });
  };
  const read = async (many: boolean) => {
    if (running.current) return;
    running.current = true;
    setReading(true);
    setProblem(null);
    // On a phone the lines are below the slate, and whoever has pressed the button wants to read them.
    if (many && innerWidth <= 820) document.querySelector('.richard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      do await buy();
      while (many && running.current && latest.current.bought.length < size);
    } catch (e) {
      setProblem(say(e));
    } finally {
      running.current = false;
      setReading(false);
    }
  };
  const close = async () => {
    running.current = false;
    setClosing(true);
    setProblem(null);
    try {
      const end = await wallet.finish();
      if (end.state !== 'closed' || !end.tx) throw new Error('The provider is still closing it. Try again in a moment.');
      update({ closeTx: end.tx, spent: (wallet.state?.spent ?? BigInt(latest.current.spent)).toString(), count: wallet.state?.count ?? latest.current.count });
      void w.refresh();
    } catch (e) {
      setProblem(say(e));
      setGone(true);
    } finally {
      setClosing(false);
    }
  };
  const last = tab.bought.at(-1);
  return (
    <div className="receipt tab-open">
      <section className="card receipt__steps">
        <Slate left={left} of={BigInt(tab.amount)} count={tab.count} last={last?.seconds ?? null} />
        <div className="row">
          {!ended && (
            <button type="button" className="btn" disabled={closing || size === 0} onClick={() => (reading ? (running.current = false) : void read(true))}>
              {reading ? <Pause size={20} aria-hidden /> : <Play size={20} aria-hidden />}
              {reading ? 'Stop' : line === 1 ? 'Start reading' : 'Read on'}
            </button>
          )}
          <button type="button" className={ended ? 'btn' : 'btn btn--line'} disabled={closing || reading} onClick={() => void close()}>
            {closing ? 'Settling on Stellar' : 'Close the tab'}
          </button>
        </div>
        <Problem text={problem} />
        {gone && <Rescue tab={tab} done={(tx) => update({ closeTx: tx })} />}
        <ConnectApp />
        <Program tab={tab} />
      </section>
      <Paper bought={tab.bought} size={size} reading={reading} ended={ended} one={() => void read(false)} stop={() => (running.current = false)} />
    </div>
  );
}

/** What was bought: one more line for every payment. */
function Paper({ bought, size, reading, ended, one, stop }: { bought: Bought[]; size: number; reading: boolean; ended: boolean; one: () => void; stop: () => void }) {
  const still = useReducedMotion();
  const end = useRef<HTMLLIElement>(null);
  const box = useRef<HTMLOListElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight, behavior: still ? 'auto' : 'smooth' });
  }, [bought.length, reading, still]);
  return (
    <section className="card receipt__proof richard">
      <header>
        <h2>Franklin on money, a cent a line</h2>
        <Chip>20 sats each</Chip>
      </header>
      <ol ref={box} tabIndex={0} aria-label="Lines that you have bought" aria-live="polite">
        <AnimatePresence initial={false}>
          {bought.map((b) => (
            <motion.li key={b.hash} initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
              <span>{b.text}</span>
              <em className="num" title={`Paid ${cents(b.stroops)}`}>
                {b.seconds.toFixed(1)} s
              </em>
            </motion.li>
          ))}
        </AnimatePresence>
        <li ref={end} className={`is-next ${reading ? 'is-now' : ''}`}>
          {ended ? (
            <span>That was all of it. {size} lines, {size} payments.</span>
          ) : reading ? (
            <>
              <span role="status">Paying for line {bought.length + 1}</span>
              <button type="button" className="link richard__stop" onClick={stop}>
                Stop here
              </button>
            </>
          ) : (
            <button type="button" className="link" onClick={one}>
              {bought.length === 0 ? 'Buy only the first line' : 'Buy one more line'}
            </button>
          )}
        </li>
      </ol>
      <p className="richard__from">Benjamin Franklin, The Way to Wealth, 1758. He also gave the battery its name, when he joined several Leyden jars.</p>
    </section>
  );
}

/** The way back without the provider. It is only shown when closing did not work. */
function Rescue({ tab, done }: { tab: MyTab; done: (tx: string) => void }) {
  const w = useWallet();
  const wallet = useMemo(() => walletOf(tab), [tab]);
  const seen = useQuery({ queryKey: ['tab', wallet.id], queryFn: () => desk.read(wallet.id), refetchInterval: 15_000 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const t = seen.data;
  if (!t || t.amount === 0n) return null;
  const now = nowSeconds();
  const ready = now >= t.until;
  const hurried = t.until - now <= 3600;
  const act = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (ready) done(await desk.send(await w.sign((await desk.refund(wallet.id, w.sender!)).xdr)));
      else await desk.send(await w.sign((await desk.hurry(w.address!, wallet.id, w.smart)).xdr));
      await seen.refetch();
      void w.refresh();
    } catch (e) {
      setProblem(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack tab-rescue">
      <Note icon={Hourglass} name="You do not need the provider for this.">
        {ready ? 'Its time is over, so the contract gives you everything back.' : hurried ? `The contract gives you everything back from ${clock(t.until)} on, if the provider has not closed the tab by then.` : 'Tell the contract that you are in a hurry. The provider then has one hour to close the tab, and after that everything comes back.'}
      </Note>
      {(ready || !hurried) && w.address === tab.payer && (
        <button type="button" className="btn btn--line" disabled={busy} onClick={() => void act()}>
          {busy ? 'Waiting for the ledger' : ready ? 'Take it back' : 'I am in a hurry'}
        </button>
      )}
      <Problem text={problem} />
    </div>
  );
}

/** The same tab for an AI agent: the key is all that it needs. */
function Program({ tab }: { tab: MyTab }) {
  const setup = JSON.stringify({ mcpServers: { leyden: { command: 'node', args: ['packages/agent/dist/main.js'], env: { LEYDEN_TAB: JSON.stringify(passOf(tab)) } } } }, null, 2);
  return (
    <details className="given__only tab-program">
      <summary>
        <Bot size={20} aria-hidden /> Let an AI agent spend it <ChevronDown size={20} aria-hidden />
      </summary>
      <p>It needs no account and no coins for fees, only this key. It can spend what is on the tab, and never more.</p>
      <pre className="cmd given__setup" tabIndex={0}>
        <code>{setup.replace(tab.secret, `${tab.secret.slice(0, 5)}…`)}</code>
      </pre>
      <CopyButton text={setup} label="Copy the settings" className="btn btn--line btn--sm" />
    </details>
  );
}

function Settled({ tab, again }: { tab: MyTab; again: () => void }) {
  const back = BigInt(tab.amount) - BigInt(tab.spent);
  const times = tab.bought.map((b) => b.seconds).sort((a, b) => a - b);
  const middle = times[Math.floor(times.length / 2)];
  const at = tab.bought.at(-1)?.at ?? nowSeconds();
  return (
    <div className="receipt">
      <section className="card receipt__steps">
        <h2>{tab.count === 0 ? 'Nothing was bought' : tab.count === 1 ? 'One purchase, two transactions' : `${tab.count} purchases, two transactions`}</h2>
        <dl className="tab-sum">
          <div>
            <dt>With this tab</dt>
            <dd>
              <i style={{ width: `${Math.max(3, (2 / Math.max(2, tab.count * 3)) * 100)}%` }} aria-hidden />
              <b className="num">2</b>
            </dd>
          </div>
          <div>
            <dt>One by one through the jar</dt>
            <dd>
              <i className="is-other" aria-hidden />
              <b className="num">{tab.count * 3}</b>
            </dd>
          </div>
        </dl>
        {middle !== undefined && (
          <Note icon={Timer} name={`${middle.toFixed(1)} seconds for each.`}>
            That is the middle time of your own purchases. Stellar&rsquo;s ledger closes about every five.
          </Note>
        )}
        <div className="row">
          <button type="button" className="btn" onClick={again}>
            Open another tab
          </button>
          {tab.closeTx && (
            <a className="btn btn--line" href={txLink(tab.closeTx)} target="_blank" rel="noreferrer">
              See it on Stellar <ExternalLink size={18} aria-hidden />
            </a>
          )}
        </div>
        <Link className="link" to="/app">
          Or pay a whole bill
        </Link>
      </section>
      <section className="card receipt__proof">
        <Printer
          heading="Your tab"
          sub={`${day(at)}, ${clock(at)}`}
          lines={[
            ['Put on it', dollars(tab.amount)],
            ['Bought', `${tab.count} ${tab.count === 1 ? 'thing' : 'things'}`],
            ['Spent', cents(tab.spent)],
            ['Came back', cents(back)],
            ['Transactions', '2'],
          ]}
          stamp="Settled"
          {...(tab.closeTx ? { link: { url: txLink(tab.closeTx), label: 'The closing transaction on Stellar' } } : {})}
        />
      </section>
    </div>
  );
}
