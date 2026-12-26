import { checkReceipt, decodeInvoice, invoiceFrom, openAddress, readCode, type Invoice, type Payment } from '@leyden/pay';
import { AtSign, Camera, Coins, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Machine, type Moment } from '../../figures/Machine';
import { hasReal } from '../../lib/config';
import { dollars, sats, short } from '../../lib/format';
import { stepOf } from '../../lib/live';
import { reach } from '../../lib/reach';
import { real, realJar, useRealStatus } from '../../lib/real';
import { Note } from '../parts/Note';
import { Printer } from '../parts/Printer';
import { useNow } from '../parts/Ring';
import { Scanner } from '../parts/Scanner';
import { Stages } from '../parts/Stages';
import { Problem } from './Pay';

type Phase = 'ask' | 'reading' | 'lock' | 'accept' | 'pay' | 'secret' | 'done' | 'returned' | 'lost';
type Paid = { invoice: Invoice; to: string | null; payment: Payment; ms: number };

const STAGES = ['Our dollars go into the jar', 'The provider promises to pay', 'It pays your invoice', 'Your wallet’s receipt opens the jar'];
const AT: Partial<Record<Phase, number>> = { lock: 0, accept: 1, pay: 2, secret: 3 };
const MOMENT: Record<Phase, Moment> = { ask: 'rest', reading: 'rest', lock: 'lock', accept: 'accept', pay: 'pay', secret: 'secret', done: 'open', returned: 'refund', lost: 'silent' };
const SAY: Record<Phase, string> = {
  ask: 'We are the payer this time. The rest is the usual machine.',
  reading: 'Your browser reads the code.',
  lock: 'The contract reads your invoice, and our dollars go into the jar.',
  accept: 'The provider checks the jar on the ledger.',
  pay: 'The provider is paying your invoice now.',
  secret: 'Your wallet has it. Its receipt is opening the jar.',
  done: 'Done.',
  returned: 'The dollars came back to our account.',
  lost: 'The ledger knows how it ends.',
};
const NEXT: Partial<Record<Payment['state'], Phase>> = { locked: 'accept', accepted: 'pay', shop_paid: 'secret', returning: 'returned', returned: 'returned' };
/** A public Lightning address of a community in El Salvador, for visitors without a wallet. It is not ours. */
const PUBLIC = real.money === 'real' ? 'bitcoinbeach@blink.sv' : 'refund@lnurl.mutinynet.com';
const say = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.');

export function RealPage() {
  const status = useRealStatus();
  const [phase, setPhase] = useState<Phase>('ask');
  const [problem, setProblem] = useState<string | null>(null);
  const [started, setStarted] = useState(0);
  const [amount, setAmount] = useState(0);
  const [paid, setPaid] = useState<Paid | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const most = status.data?.house?.maxSats ?? 100;

  /** Any code a wallet may show. An address is asked for an invoice first, by this browser. */
  const invoiceOf = async (text: string): Promise<{ invoice: Invoice; to: string | null }> => {
    const code = readCode(text);
    if (code.kind === 'invoice') return { invoice: decodeInvoice(code.text), to: null };
    const to = await openAddress(code, reach);
    return { invoice: (await invoiceFrom(to, BigInt(most) * 1000n, reach)).invoice, to: to.name };
  };

  const go = async (text: string) => {
    setProblem(null);
    setPaid(null);
    setPhase('reading');
    let mine: { invoice: Invoice; to: string | null };
    try {
      mine = await invoiceOf(text);
      const { network, msat } = mine.invoice;
      if (network !== real.invoices) throw new Error(real.money === 'real' ? 'This code is for a test network. Codes for real bitcoin start with lnbc.' : 'This code is for another network.');
      if (msat === null || msat > BigInt(most) * 1000n) throw new Error(`Ask your wallet for an invoice over ${most} sats or less.`);
    } catch (e) {
      setProblem(say(e));
      setPhase('ask');
      return;
    }
    const { invoice, to } = mine;
    const t0 = Date.now();
    setStarted(t0);
    setAmount(Number((invoice.msat! + 999n) / 1000n));
    setPhase('lock');
    const control = new AbortController();
    stop.current = control;
    try {
      await real.client.onTheHouse(invoice.text);
      let ms = 0;
      for await (const p of real.client.follow(invoice.hash, control.signal)) {
        setPhase((now) => NEXT[p.state] ?? now);
        if (stepOf(p, 'shop_paid')) ms ||= Date.now() - t0;
        if (p.state === 'returned' || p.state === 'failed') {
          setProblem(p.error);
          // Only the first one means that nobody has lost anything.
          setPhase(p.state === 'returned' ? 'returned' : 'lost');
        }
        if (p.state !== 'claimed') continue;
        const secret = stepOf(p, 'shop_paid')?.secret ?? '';
        // Two checks that do not need us: the secret fits the invoice, and the contract keeps the same one.
        const [fits, kept] = await Promise.all([checkReceipt(secret, invoice.hash), realJar().receipt(invoice.hash, invoice.payee).catch(() => null)]);
        if (fits && kept?.secret === secret) {
          setPaid({ invoice, to, payment: p, ms });
          setPhase('done');
        } else {
          setProblem(fits ? 'The provider says that it is paid. The contract did not answer this browser, so we do not call it paid here.' : 'The provider reports a payment, but its receipt does not fit your invoice.');
          setPhase('lost');
        }
        void status.refetch();
      }
    } catch (e) {
      if (control.signal.aborted) return;
      setProblem(say(e));
      setPhase((now) => (now === 'lock' ? 'ask' : 'lost'));
    }
  };

  const money = real.money;
  const moving = AT[phase] !== undefined;
  return (
    <div className="pay">
      <header className="head">
        <h1>{money === 'real' ? 'Real bitcoin, on us' : 'Test bitcoin, on us'}</h1>
        <p>{money === 'real' ? 'Main networks on both sides, and the dollars are ours. You need no account and no wallet on Stellar.' : 'A rehearsal with test money on both sides.'}</p>
      </header>
      <div className={`pay__grid${moving ? ' is-moving' : ''}`}>
        <section className="card pay__do" aria-live="polite">
          {!hasReal ? (
            <NotOpen text="We do not pay for visitors on this site yet." />
          ) : phase === 'done' && paid ? (
            <Done paid={paid} again={() => setPhase('ask')} />
          ) : moving ? (
            <Going at={AT[phase]!} started={started} sats={amount} />
          ) : phase === 'returned' || phase === 'lost' ? (
            <div className="stack">
              <h2>{phase === 'returned' ? 'It could not be delivered' : 'We lost sight of it'}</h2>
              <p>{phase === 'returned' ? 'Your wallet could not be reached over Lightning, so the contract gave the dollars back to our account. Nobody lost anything.' : 'The payment goes on without this page. Look at your wallet in a minute.'}</p>
              <Problem text={problem} />
              <button type="button" className="btn" onClick={() => { setProblem(null); setPhase('ask'); }}>
                Try another code
              </button>
            </div>
          ) : status.data?.house?.left === 0 ? (
            <NotOpen text="We have paid for everybody we can today. It starts again at midnight UTC." />
          ) : status.isError || (status.data && (!status.data.house || !status.data.ready)) ? (
            <NotOpen text={status.data?.reason ?? 'Our provider for the main network does not answer right now.'} />
          ) : (
            <Ask most={most} left={status.data?.house?.left ?? null} busy={phase === 'reading'} problem={problem} go={go} />
          )}
        </section>
        <section className="card pay__see" aria-label="What is happening">
          {phase === 'done' && paid ? <Slip paid={paid} /> : <Machine moment={MOMENT[phase]} label={SAY[phase]} />}
          {phase !== 'done' && <p className="pay__say">{SAY[phase]}</p>}
        </section>
      </div>
    </div>
  );
}

function NotOpen({ text }: { text: string }) {
  return (
    <div className="stack">
      <h2>Not right now</h2>
      <p>{text}</p>
      <Link className="btn" to="/app">
        Pay with test money instead
      </Link>
    </div>
  );
}

function Ask({ most, left, busy, problem, go }: { most: number; left: number | null; busy: boolean; problem: string | null; go: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [scan, setScan] = useState(false);
  return (
    <div className="stack">
      <h2>Make an invoice over {most} sats</h2>
      <p>Any Lightning wallet can do it. Paste it here, or your Lightning address, and watch your own wallet.</p>
      <form
        className="paste"
        onSubmit={(e) => {
          e.preventDefault();
          void go(text);
        }}
      >
        <label htmlFor="mine">Your invoice or Lightning address</label>
        <div>
          <input id="mine" value={text} onChange={(e) => setText(e.target.value)} placeholder="lnbc… or you@wallet.com" spellCheck={false} autoComplete="off" />
          <button type="button" className="icon" onClick={() => setScan(true)} aria-label="Scan with the camera">
            <Camera size={22} />
          </button>
          <button className="btn btn--sm" disabled={!text.trim() || busy}>
            {busy ? 'Reading' : 'Pay it'}
          </button>
        </div>
        <p className="paste__hint">{real.money === 'real' ? 'No Lightning wallet? Send our sats to a community in El Salvador:' : 'No code at hand? This public address is not ours:'}</p>
        <button type="button" className="paste__try" disabled={busy} onClick={() => { setText(PUBLIC); void go(PUBLIC); }}>
          <AtSign size={18} aria-hidden /> {PUBLIC}
        </button>
      </form>
      <Problem text={problem} />
      {left !== null && (
        <Note icon={Coins} name="Left for today:">
          we can pay for {left} more {left === 1 ? 'visitor' : 'visitors'}.
        </Note>
      )}
      {scan && (
        <Scanner
          onClose={() => setScan(false)}
          onCode={(t) => {
            setScan(false);
            setText(t);
            void go(t);
          }}
        />
      )}
    </div>
  );
}

function Going({ at, started, sats: n }: { at: number; started: number; sats: number }) {
  const now = useNow(200);
  return (
    <div className="stack">
      <div className="clock">
        <h2>{sats(n)} on the way</h2>
        <b className="num">{Math.max(0, now - started / 1000).toFixed(1)} s</b>
      </div>
      <Stages names={STAGES} at={at} since={started} />
      {at === 3 && (
        <p className="good" role="status">
          Look at your wallet.
        </p>
      )}
    </div>
  );
}

function Done({ paid, again }: { paid: Paid; again: () => void }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const { payment, to, ms } = paid;
  const steps = (['locked', 'accepted', 'claimed'] as const).flatMap((name) => {
    const tx = stepOf(payment, name)?.tx;
    return tx ? [{ name, tx }] : [];
  });
  return (
    <div className="stack">
      <h2 ref={title} tabIndex={-1}>
        {sats(payment.sats)} arrived in {(ms / 1000).toFixed(1)} seconds
      </h2>
      <p>
        {to ? <b className="wrap-any">{to}</b> : 'Your wallet'} got {real.money} bitcoin, and the contract got {real.money} dollars from us. Every step is on the public ledger:
      </p>
      <ul className="real__steps">
        {steps.map((s) => (
          <li key={s.name}>
            <span>{{ locked: 'Our dollars went in', accepted: 'The provider promised', claimed: to ? 'Their receipt opened the jar' : 'Your receipt opened the jar' }[s.name]}</span>
            <a className="link" href={real.tx(s.tx)} target="_blank" rel="noreferrer">
              {short(s.tx, 4, 4)} <ExternalLink size={16} aria-hidden />
            </a>
          </li>
        ))}
      </ul>
      <div className="row">
        <Link className="btn" to="/app">
          Now pay one yourself
        </Link>
        <button type="button" className="btn btn--line" onClick={again}>
          Another one
        </button>
      </div>
    </div>
  );
}

function Slip({ paid }: { paid: Paid }) {
  const { payment, to, invoice } = paid;
  return (
    <Printer
      heading={to ?? (invoice.description || 'Lightning invoice')}
      sub={new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
      stamp="Paid"
      link={{ url: real.tx(stepOf(payment, 'claimed')?.tx ?? ''), label: 'Scan to see the transaction on Stellar' }}
      lines={[
        [to ? 'They got' : 'You got', sats(payment.sats)],
        ['We paid', dollars(payment.stroops, 3)],
        ['Secret', short(stepOf(payment, 'shop_paid')?.secret ?? '', 6, 6)],
        ['Checked here', 'It fits'],
        ['On the ledger', 'The same'],
      ]}
    >
      <a className="link" href={real.contract} target="_blank" rel="noreferrer">
        See the contract
      </a>
    </Printer>
  );
}
