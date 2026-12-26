import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, AtSign, Camera, Check, Coffee, ExternalLink, History, Hourglass, Scale, Undo2, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Machine, type Moment } from '../../figures/Machine';
import { callerFrom } from '../../lib/caller';
import { hasReal, txLink } from '../../lib/config';
import { dollars, sats, short } from '../../lib/format';
import { stepOf, useStatus } from '../../lib/live';
import { receiverSaysPaid } from '../../lib/shop';
import { AmountPicker, useAmount } from '../parts/AmountPicker';
import { Bill } from '../parts/Bill';
import { Caller } from '../parts/Caller';
import { Market } from '../parts/Market';
import { Note } from '../parts/Note';
import { Printer } from '../parts/Printer';
import { Ring, useNow } from '../parts/Ring';
import { Scanner } from '../parts/Scanner';
import { WalletStep } from '../parts/SignIn';
import { Stages } from '../parts/Stages';
import { Steps } from '../parts/Steps';
import { TabPaid, TabPaper, TabPrice } from '../parts/FromTab';
import { Took } from '../parts/Took';
import { usePay, type Pay as Flow, type Phase } from '../usePay';
import { useWallet } from '../wallet';

const MOMENT: Record<Phase, Moment> = {
  code: 'rest', reading: 'rest', amount: 'rest', tab: 'rest', tabbing: 'rest', tabpaid: 'open', price: 'rest', signing: 'rest', locking: 'lock', locked: 'accept', accepted: 'pay', claiming: 'secret', done: 'open', waiting: 'silent', refunding: 'refund', returned: 'refund', stopped: 'silent',
};
const AT: Record<Phase, number> = { code: 1, reading: 1, amount: 1, tab: 2, tabbing: 2, tabpaid: 5, price: 2, signing: 2, locking: 3, locked: 3, accepted: 3, claiming: 3, done: 5, waiting: 3, refunding: 3, returned: 5, stopped: 3 };

export function PayPage() {
  const wallet = useWallet();
  const flow = usePay();
  const [params] = useSearchParams();
  const [rehearse, setRehearse] = useState(params.get('try') === 'refund');
  // A link may carry the code and the dollars: /app?code=name@shop.com&amount=2. It only fills them in. Nothing is
  // paid before the person has seen the price and approved it.
  const linked = params.get('code');
  const [caller] = useState(() => (window.opener ? callerFrom(params.get('for')) : null));
  const opened = useRef<string | null>(null);
  const { open } = flow;
  useEffect(() => {
    if (!wallet.address || !linked || opened.current === linked) return;
    opened.current = linked;
    void open(linked);
  }, [wallet.address, linked, open]);
  const at = wallet.address ? AT[flow.phase] : 0;
  const ended = flow.phase === 'done' || flow.phase === 'returned';
  const bill = group(flow.phase) === 'tab' ? flow.fromTab?.invoice : group(flow.phase) === 'price' ? flow.priced?.invoice : undefined;
  const reading = !!wallet.address && !!bill;
  return (
    <div className="pay">
      <header className="head">
        <h1>{rehearse ? 'Try the refund' : 'Pay a code'}</h1>
        <p>{rehearse ? 'This provider stays silent on purpose. After two minutes the dollars can come home.' : 'Any Lightning code from the Mutinynet test network works, also your own.'}</p>
      </header>
      {caller && <Caller origin={caller} flow={flow} />}
      <Steps at={Math.min(at, 4)} />
      <div className={`pay__grid${wallet.address && group(flow.phase) === 'move' ? ' is-moving' : ''}`}>
        <section className="card pay__do" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={wallet.address ? group(flow.phase) : 'wallet'} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22 }}>
              {!wallet.address ? (
                <WalletStep />
              ) : flow.phase === 'tabpaid' ? (
                <TabPaid flow={flow} />
              ) : group(flow.phase) === 'tab' ? (
                <TabPrice flow={flow} />
              ) : ended ? (
                <Finish flow={flow} />
              ) : group(flow.phase) === 'move' ? (
                <Moving flow={flow} />
              ) : flow.phase === 'price' || flow.phase === 'signing' ? (
                <Price flow={flow} />
              ) : flow.target ? (
                <HowMuch flow={flow} first={params.get('amount')} />
              ) : (
                <Code flow={flow} rehearse={rehearse} />
              )}
            </motion.div>
          </AnimatePresence>
        </section>
        <section className="card pay__see" aria-label="What is happening">
          {flow.phase === 'done' && flow.priced ? <Paper flow={flow} /> : flow.phase === 'tabpaid' ? <TabPaper flow={flow} /> : reading ? <Bill invoice={bill} /> : <Machine moment={wallet.address ? MOMENT[flow.phase] : 'rest'} label={SAY[flow.phase]} />}
          {flow.phase !== 'done' && flow.phase !== 'tabpaid' && !reading && <p className="pay__say">{wallet.address ? SAY[flow.phase] : 'You, the jar, the provider and the shop.'}</p>}
        </section>
      </div>
      {group(flow.phase) === 'code' && (wallet.address || hasReal) && (
        <div className="asides">
          {wallet.address && (
            <button type="button" className="aside" onClick={() => setRehearse(!rehearse)}>
              <Undo2 size={20} aria-hidden />
              <span>{rehearse ? 'Go back to a normal payment' : 'What if the provider disappears? Try the refund'}</span>
              <ArrowRight size={18} aria-hidden />
            </button>
          )}
          {hasReal && (
            <Link className="aside" to="/app/real">
              <Zap size={20} aria-hidden />
              <span>See it with real bitcoin. We pay</span>
              <ArrowRight size={18} aria-hidden />
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

/** A public address on the test network. It belongs to the network's own faucet, not to us. */
const PUBLIC_ADDRESS = 'refund@lnurl.mutinynet.com';

const group = (p: Phase) => (['code', 'reading', 'amount'].includes(p) ? 'code' : ['tab', 'tabbing'].includes(p) ? 'tab' : ['price', 'signing'].includes(p) ? 'price' : ['done', 'returned', 'tabpaid'].includes(p) ? 'end' : 'move');

const SAY: Record<Phase, string> = {
  code: 'You, the jar, the provider and the shop.',
  reading: 'Your browser reads the code and asks for a price.',
  amount: 'The address answers with an invoice for the amount you pick.',
  tab: 'Nothing has moved yet.',
  tabbing: 'The provider is paying the shop.',
  tabpaid: 'Done.',
  price: 'Nothing has moved yet.',
  signing: 'Approve the exact amount in your wallet.',
  locking: 'Your dollars are going into the jar.',
  locked: 'The jar is full. The provider checks it on the ledger.',
  accepted: 'The provider promised to pay. It is paying the shop now.',
  claiming: 'The shop is paid. Its receipt is opening the jar.',
  done: 'Done.',
  waiting: 'The provider is silent. After the wait, the dollars can only go back to you.',
  refunding: 'The jar is sending your dollars home.',
  returned: 'Your dollars are back in your wallet.',
  stopped: 'Open the payment to see where the dollars are.',
};

export function Problem({ text, receipt }: { text: string | null; /** A bill that is already paid has one. */ receipt?: string | null }) {
  if (!text) return null;
  return (
    <p className="problem" role="alert">
      {text}
      {receipt && (
        <>
          {' '}
          <Link className="link" to={`/app/payments/${receipt}`}>
            See its receipt
          </Link>
        </>
      )}
    </p>
  );
}

const MENU = [
  { name: 'Two flat whites', item: 'flat_whites', stroops: '40000000', photo: '/photos/tray-960.webp' },
  { name: 'An espresso', item: 'espresso', stroops: '15000000', photo: '/photos/espresso.webp' },
] as const;

function Code({ flow, rehearse }: { flow: Flow; rehearse: boolean }) {
  const [text, setText] = useState('');
  const [scan, setScan] = useState(false);
  const [topProblem, setTopProblem] = useState<string | null>(null);
  const wallet = useWallet();
  const status = useStatus().data;
  const reading = flow.phase === 'reading';
  const least = Number(status?.limits.minStroops ?? 5_000_000) / 1e7;
  const empty = wallet.balance && (wallet.balance.usdc ?? 0) < least;
  const down = status && !status.ready;
  if (empty && wallet.kind === 'allowance') {
    return (
      <div className="stack">
        <h2>{(wallet.balance!.usdc ?? 0) > 0 ? `${dollars(BigInt(Math.floor(wallet.balance!.usdc! * 1e7)))} left for today` : 'Nothing left for today'}</h2>
        <p>The smallest payment is {dollars(status?.limits.minStroops ?? '5000000')}. Your allowance is full again a day after its first payment.</p>
        <button type="button" className="btn btn--line" onClick={wallet.forget}>
          Remove it from this browser
        </button>
      </div>
    );
  }
  if (empty) {
    return (
      <div className="stack">
        <h2>Your wallet has no test dollars</h2>
        <p>{wallet.balance!.xlm > 60 ? 'Swap 50 test XLM for USDC on Stellar’s own exchange.' : 'It needs some test XLM first. Fund it at friendbot, then come back.'}</p>
        <button type="button" className="btn" disabled={!!wallet.busy || wallet.balance!.xlm <= 60} onClick={() => wallet.topUp().catch((e) => setTopProblem(e instanceof Error ? e.message : 'The swap did not go through.'))}>
          {wallet.busy ?? 'Get test dollars'}
        </button>
        <Problem text={topProblem} />
      </div>
    );
  }
  return (
    <div className="stack">
      <h2>{rehearse ? 'Pick a coffee for the rehearsal' : 'Buy a test coffee'}</h2>
      <div className="menu">
        {MENU.map((m) => (
          <button key={m.name} type="button" disabled={reading || down} onClick={() => void flow.buyFromShop(m.stroops, m.item, rehearse)}>
            <img src={m.photo} alt="" width="480" height="320" />
            <span>
              <b>{m.name}</b>
              <em className="num">{dollars(m.stroops)}</em>
            </span>
          </button>
        ))}
      </div>
      {!rehearse && (
        <form
          className="paste"
          onSubmit={(e) => {
            e.preventDefault();
            void flow.open(text);
          }}
        >
          <label htmlFor="code">Or pay any invoice, address or LNURL code</label>
          <div>
            <input id="code" value={text} onChange={(e) => setText(e.target.value)} placeholder="name@shop.com or lntbs…" spellCheck={false} autoComplete="off" />
            <button type="button" className="icon" onClick={() => setScan(true)} aria-label="Scan with the camera">
              <Camera size={22} />
            </button>
            <button className="btn btn--sm" disabled={!text.trim() || reading}>
              Read it
            </button>
          </div>
          <p className="paste__hint">No code at hand? This public address is not ours:</p>
          <button type="button" className="paste__try" disabled={reading || !!down} onClick={() => { setText(PUBLIC_ADDRESS); void flow.open(PUBLIC_ADDRESS); }}>
            <AtSign size={18} aria-hidden /> {PUBLIC_ADDRESS}
          </button>
        </form>
      )}
      {reading && (
        <p className="busy" role="status">
          <Coffee size={20} aria-hidden /> Getting a real code from the shop&rsquo;s wallet
        </p>
      )}
      {down && <Problem text={`The provider cannot pay right now. ${status.reason ?? ''}`} />}
      <Problem text={flow.problem} receipt={flow.paidBefore} />
      {scan && (
        <Scanner
          onClose={() => setScan(false)}
          onCode={(t) => {
            setScan(false);
            setText(t);
            void flow.open(t);
          }}
        />
      )}
    </div>
  );
}

function HowMuch({ flow, first }: { flow: Flow; first: string | null }) {
  const to = flow.target!;
  const [text, setText] = useState(first && /^\d{1,5}(\.\d{1,2})?$/.test(first) ? first : '1');
  const { stroops } = useAmount(text);
  const busy = flow.phase === 'reading';
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (stroops) void flow.payAddress(to, stroops);
      }}
    >
      <h2>How much should it get?</h2>
      <p>
        <b className="wrap-any">{to.name}</b>
        {to.text && <> says: {to.text}</>}
      </p>
      <AmountPicker text={text} onText={setText} label="Or type the dollars it should get" />
      <div className="row">
        <button className="btn" disabled={!stroops || busy}>
          {busy ? 'Asking for an invoice' : `Get a price for ${stroops ? dollars(stroops) : 'it'}`}
        </button>
        <button type="button" className="btn btn--line" onClick={flow.reset}>
          Back
        </button>
      </div>
      <Problem text={flow.problem} />
    </form>
  );
}

const hours = (seconds: number) => `${Math.ceil(seconds / 3600)} hours`;

function Price({ flow }: { flow: Flow }) {
  const { quote, percent, invoice, silent, to, instead, unchecked, old } = flow.priced!;
  const wallet = useWallet();
  const now = useNow(1000);
  const gone = now > quote.expiresAt;
  const short_ = (wallet.balance?.usdc ?? 0) * 1e7 < Number(quote.stroops);
  const checks: [string, string][] = [
    ['Against the market', `${Math.abs(percent).toFixed(1)}% ${percent >= 0 ? 'above' : 'below'}, fee inside`],
    ...(unchecked ? [] : [['Who compares it again', 'The contract'] as [string, string]]),
    ['Who can ever get it', 'The provider or you'],
  ];
  return (
    <div className="stack">
      <div className="price">
        <h2 className="num">{dollars(quote.stroops)}</h2>
        <Ring until={quote.expiresAt} total={60} label="This price ends in" />
      </div>
      <p className="price__to">
        <b className="num">{sats(quote.sats)}</b> to{' '}
        <span className="wrap-any">{to ? to.name : `the shop${invoice.description ? `, for ${invoice.description.toLowerCase()}` : ''}`}</span>
      </p>
      <Deal rows={checks} />
      <div className="row">
        {gone ? (
          <button type="button" className="btn" onClick={() => void flow.read(invoice.text, { check: flow.priced!.check, silent, to })}>
            Get a new price
          </button>
        ) : (
          <button type="button" className="btn" disabled={flow.phase === 'signing' || short_} onClick={() => void flow.lock()}>
            {flow.phase === 'signing' ? 'Waiting for your approval' : unchecked ? `Pay ${dollars(quote.stroops)} all the same` : old ? `Nobody has paid it, so pay ${dollars(quote.stroops)}` : `Put ${dollars(quote.stroops)} in the jar`}
          </button>
        )}
        <button type="button" className="btn btn--line" onClick={flow.reset}>
          Cancel
        </button>
      </div>
      {old && (
        <Note icon={History} name="Has anybody paid this already?">
          {old}
        </Note>
      )}
      {unchecked && (
        <Note icon={Scale} name="The contract cannot compare this price right now.">
          Its three price oracles are silent or do not agree. Only your browser has compared it, with two exchanges. Nothing was signed yet.
        </Note>
      )}
      {instead && (
        <Note icon={Zap} name="Another provider pays this one.">
          Ours said: {instead}
        </Note>
      )}
      <Note icon={Hourglass} name="Worst case:">
        the provider promises and then stops. Your dollars can wait for up to {hours(quote.refundSeconds)}. If it has not given them back by then, they come home with a tenth on top, from its bond.
      </Note>
      {!silent && <Market flow={flow} />}
      {short_ && <Problem text={`Your wallet has ${wallet.balance?.usdc?.toFixed(2) ?? '0.00'} test dollars, which is not enough.`} />}
      <Problem text={flow.problem} />
    </div>
  );
}

/** What is certain about an offer, each one a name and a value. */
export function Deal({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="deal">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>
            <Check size={18} strokeWidth={3} aria-hidden /> {name}
          </dt>
          <dd className="num">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const STAGES: { phase: Phase; name: string }[] = [
  { phase: 'locking', name: 'Dollars go into the jar' },
  { phase: 'locked', name: 'Provider promises to pay' },
  { phase: 'accepted', name: 'Provider pays the shop' },
  { phase: 'claiming', name: 'Shop’s receipt opens the jar' },
];

function Moving({ flow }: { flow: Flow }) {
  const now = useNow(200);
  const at = STAGES.findIndex((s) => s.phase === flow.phase);
  const { quote, silent } = flow.priced!;
  // A provider that never promised leaves only one way: home, after its two minutes.
  const quiet = silent ? flow.phase !== 'locking' : flow.phase === 'refunding' || (flow.phase === 'locked' && now > flow.acceptBy + 4);
  if (quiet) return <Silent flow={flow} />;
  if (flow.phase === 'stopped') {
    return (
      <div className="stack">
        <h2>This one stopped</h2>
        <Problem text={flow.problem} />
        <div className="row">
          <Link className="btn" to={`/app/payments/${quote.hash}`}>
            See where the dollars are
          </Link>
          <button type="button" className="btn btn--line" onClick={flow.reset}>
            Start again
          </button>
        </div>
      </div>
    );
  }
  const paid = flow.payment && stepOf(flow.payment, 'shop_paid');
  return (
    <div className="stack">
      <div className="clock">
        <h2>Paying {dollars(quote.stroops)}</h2>
        <b className="num">{Math.max(0, now - flow.started / 1000).toFixed(1)} s</b>
      </div>
      <Stages names={STAGES.map((s) => s.name)} at={at} since={flow.started} />
      {paid && (
        <p className="good" role="status">
          The shop has its money.
        </p>
      )}
    </div>
  );
}

function Silent({ flow }: { flow: Flow }) {
  const now = useNow(500);
  const open = now >= flow.acceptBy + 4;
  // A wallet of one's own wants to be asked. Every other key is in this browser, so the dollars go home by themselves.
  const byItself = useWallet().kind !== 'own';
  const { sendHome } = flow;
  const sent = useRef(false);
  useEffect(() => {
    if (!open || !byItself || sent.current) return;
    sent.current = true;
    void sendHome();
  }, [open, byItself, sendHome]);
  return (
    <div className="stack">
      <div className="price">
        <div>
          <h2>{open ? (byItself ? 'Time is up' : 'Time is up. Take it back.') : 'Nobody answers'}</h2>
          <p>{open ? 'The contract now lets anyone send these dollars home. They can only go to you.' : byItself ? 'The provider has two minutes to promise. After that, your dollars go home by themselves. You can close the browser: then our server sends them, and if it is down, anyone can.' : 'The provider has two minutes to promise. After that, the dollars can only go back to you.'}</p>
        </div>
        {!open && <Ring until={flow.acceptBy + 4} total={120} label="The refund opens in" size={96} />}
      </div>
      <button type="button" className="btn" disabled={!open || flow.phase === 'refunding'} onClick={() => void flow.sendHome()}>
        <Undo2 size={20} aria-hidden /> {flow.phase === 'refunding' ? 'Sending your dollars home' : 'Send my dollars home'}
      </button>
      <Problem text={flow.problem} />
    </div>
  );
}

function Finish({ flow }: { flow: Flow }) {
  const { quote, check, invoice, to, by, silent } = flow.priced!;
  const who = to ? to.name : 'The shop’s wallet';
  const title = useRef<HTMLHeadingElement>(null);
  const [shop, setShop] = useState<'ask' | 'asking' | 'paid' | 'unpaid' | 'no'>('ask');
  const back = flow.phase === 'returned';
  const claim = flow.payment && stepOf(flow.payment, 'claimed')?.tx;
  // The provider sent the dollars back by itself, and says why.
  const why = back && !flow.homeTx && flow.payment?.state === 'returned' ? flow.payment.error : null;
  // The provider never answered, and the same invoice is still good for somebody else.
  const silentOne = back && !silent && !why;
  useEffect(() => title.current?.focus(), []);
  const ask = async () => {
    setShop('asking');
    try {
      setShop((await receiverSaysPaid(check!, invoice.text)) ? 'paid' : 'unpaid');
    } catch {
      setShop('no');
    }
  };
  return (
    <div className="stack">
      <h2 ref={title} tabIndex={-1}>
        {back ? 'Your dollars are home' : `${to ? 'Paid' : 'Shop paid'} in ${((flow.shopAt - flow.started) / 1000).toFixed(flow.resumed ? 0 : 1)} seconds`}
      </h2>
      <p>
        {!back
          ? `Your dollars waited in a contract, and the ${to ? 'receiver' : 'shop'}’s own receipt released them.`
          : why
            ? `The provider sent ${dollars(quote.stroops)} back to your wallet. ${why}`
            : `${dollars(quote.stroops)} went from the jar back to your wallet. No one had to agree.`}
      </p>
      {!back && flow.payment && <Took payment={flow.payment} started={flow.started} paidAt={flow.shopAt} />}
      {!back && check && (
        <div className={`ask ${shop === 'paid' ? 'is-ok' : ''}`}>
          <div>
            <b>{shop === 'paid' ? `${who} says: paid` : shop === 'unpaid' ? `${who} says: not paid yet` : shop === 'no' ? `${who} did not answer` : 'Do not take our word for it'}</b>
            <span>
              {to ? 'That address' : 'The service that holds this wallet'} is run by somebody else.{' '}
              {shop === 'paid' && (
                <a className="link" href={check} target="_blank" rel="noreferrer">
                  Read its answer
                </a>
              )}
            </span>
          </div>
          {shop !== 'paid' && (
            <button type="button" className="btn btn--line btn--sm" onClick={() => void ask()} disabled={shop === 'asking'}>
              {shop === 'asking' ? 'Asking' : to ? 'Ask them' : 'Ask the shop'}
            </button>
          )}
        </div>
      )}
      <div className="row">
        {silentOne ? (
          <button type="button" className="btn" onClick={() => void flow.read(invoice.text, { check, to, not: [by] })}>
            Try another provider
          </button>
        ) : (
          <button type="button" className="btn" onClick={flow.reset}>
            Pay another
          </button>
        )}
        {claim || flow.homeTx ? (
          <a className="btn btn--line" href={txLink((claim ?? flow.homeTx)!)} target="_blank" rel="noreferrer">
            See it on Stellar <ExternalLink size={18} aria-hidden />
          </a>
        ) : (
          <Link className="btn btn--line" to={`/app/payments/${quote.hash}`}>
            Open the payment
          </Link>
        )}
      </div>
    </div>
  );
}

function Paper({ flow }: { flow: Flow }) {
  const { quote, invoice, to } = flow.priced!;
  const secret = (flow.payment && stepOf(flow.payment, 'shop_paid')?.secret) ?? '';
  return (
    <Printer
      heading={to?.name ?? (invoice.description || 'Lightning payment')}
      sub={new Date(flow.ended).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
      stamp="Paid"
      link={{ url: `${location.origin}/app/payments/${quote.hash}`, label: 'Scan to open this receipt on another device' }}
      lines={[
        [to ? 'They received' : 'Shop received', sats(quote.sats)],
        ['You paid', dollars(quote.stroops)],
        ['Fee inside', dollars(quote.feeStroops, 3)],
        ['Secret', short(secret, 6, 6)],
        ['Checked here', flow.verified ? 'It fits' : 'It does not fit'],
      ]}
    >
      <Link className="link" to={`/app/payments/${quote.hash}`}>
        Open this receipt
      </Link>
    </Printer>
  );
}
