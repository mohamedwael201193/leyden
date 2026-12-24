import { AnimatePresence, motion } from 'framer-motion';
import { AtSign, Camera, Check, Coffee, ExternalLink, Undo2, WalletCards } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Machine, type Moment } from '../../figures/Machine';
import { txLink } from '../../lib/config';
import { dollars, sats, short } from '../../lib/format';
import { stepOf, useStatus } from '../../lib/live';
import { receiverSaysPaid } from '../../lib/shop';
import { Printer } from '../parts/Printer';
import { Ring, useNow } from '../parts/Ring';
import { Scanner } from '../parts/Scanner';
import { Steps } from '../parts/Steps';
import { usePay, type Pay as Flow, type Phase } from '../usePay';
import { useWallet } from '../wallet';

const MOMENT: Record<Phase, Moment> = {
  code: 'rest', reading: 'rest', amount: 'rest', price: 'rest', signing: 'rest', locking: 'lock', locked: 'accept', accepted: 'pay', claiming: 'secret', done: 'open', waiting: 'silent', refunding: 'refund', returned: 'refund', stopped: 'silent',
};
const AT: Record<Phase, number> = { code: 1, reading: 1, amount: 1, price: 2, signing: 2, locking: 3, locked: 3, accepted: 3, claiming: 3, done: 5, waiting: 3, refunding: 3, returned: 5, stopped: 3 };

export function PayPage() {
  const wallet = useWallet();
  const flow = usePay();
  const [params] = useSearchParams();
  const [rehearse, setRehearse] = useState(params.get('try') === 'refund');
  const at = wallet.address ? AT[flow.phase] : 0;
  const ended = flow.phase === 'done' || flow.phase === 'returned';
  return (
    <div className="pay">
      <header className="head">
        <h1>{rehearse ? 'Try the refund' : 'Pay a code'}</h1>
        <p>{rehearse ? 'This provider stays silent on purpose. After two minutes the dollars can come home.' : 'Any Lightning invoice, address or LNURL code from the Mutinynet test network works, also your own.'}</p>
      </header>
      <Steps at={Math.min(at, 4)} />
      <div className="pay__grid">
        <section className="card pay__do" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={wallet.address ? group(flow.phase) : 'wallet'} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22 }}>
              {!wallet.address ? (
                <WalletStep />
              ) : ended ? (
                <Finish flow={flow} />
              ) : group(flow.phase) === 'move' ? (
                <Moving flow={flow} />
              ) : flow.phase === 'price' || flow.phase === 'signing' ? (
                <Price flow={flow} />
              ) : flow.target ? (
                <HowMuch flow={flow} />
              ) : (
                <Code flow={flow} rehearse={rehearse} />
              )}
            </motion.div>
          </AnimatePresence>
        </section>
        <section className="card pay__see" aria-label="What is happening">
          {flow.phase === 'done' && flow.priced ? <Paper flow={flow} /> : <Machine moment={wallet.address ? MOMENT[flow.phase] : 'rest'} label={SAY[flow.phase]} />}
          {flow.phase !== 'done' && <p className="pay__say">{wallet.address ? SAY[flow.phase] : 'You, the jar, the provider and the shop.'}</p>}
        </section>
      </div>
      {wallet.address && group(flow.phase) === 'code' && (
        <button type="button" className="pay__other" onClick={() => setRehearse(!rehearse)}>
          {rehearse ? 'Go back to a normal payment' : 'What if the provider disappears? Try the refund'}
        </button>
      )}
    </div>
  );
}

/** A public address on the test network. It belongs to the network's own faucet, not to us. */
const PUBLIC_ADDRESS = 'refund@lnurl.mutinynet.com';

const group = (p: Phase) => (['code', 'reading', 'amount'].includes(p) ? 'code' : ['price', 'signing'].includes(p) ? 'price' : ['done', 'returned'].includes(p) ? 'end' : 'move');

const SAY: Record<Phase, string> = {
  code: 'You, the jar, the provider and the shop.',
  reading: 'Your browser reads the code and asks for a price.',
  amount: 'The address answers with an invoice for the amount you pick.',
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

export function Problem({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="problem" role="alert">
      {text}
    </p>
  );
}

export function WalletStep() {
  const wallet = useWallet();
  const [params] = useSearchParams();
  const [problem, setProblem] = useState<string | null>(null);
  const own = params.get('wallet') === 'own';
  const go = (job: () => Promise<void>) => async () => {
    setProblem(null);
    try {
      await job();
    } catch (e) {
      const text = e instanceof Error ? e.message : (e as { message?: string })?.message;
      setProblem(text || 'The wallet did not answer. Please try again.');
    }
  };
  return (
    <div className="stack">
      <h2>First, a wallet with test dollars</h2>
      <p>One press opens an account on Stellar&rsquo;s test network and swaps test coins for Circle&rsquo;s test USDC. </p>
      <div className="row">
        <button type="button" className={own ? 'btn btn--line' : 'btn'} disabled={!!wallet.busy} onClick={go(wallet.makeTest)}>
          {wallet.busy ?? 'Get a test wallet'}
        </button>
        <button type="button" className={own ? 'btn' : 'btn btn--line'} disabled={!!wallet.busy} onClick={go(wallet.connect)}>
          <WalletCards size={20} aria-hidden /> Connect my own
        </button>
      </div>
      <Problem text={problem} />
    </div>
  );
}

const MENU = [
  { name: 'Two flat whites', stroops: '40000000', photo: '/photos/tray-960.webp' },
  { name: 'An espresso', stroops: '15000000', photo: '/photos/espresso.webp' },
];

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
      <h2>{rehearse ? 'Pick something to not pay for' : 'Buy a coffee, for real'}</h2>
      <div className="menu">
        {MENU.map((m) => (
          <button key={m.name} type="button" disabled={reading || down} onClick={() => void flow.buyFromShop(m.stroops, rehearse)}>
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
            <input id="code" value={text} onChange={(e) => setText(e.target.value)} placeholder="lntbs… or name@shop.com" spellCheck={false} autoComplete="off" />
            <button type="button" className="icon" onClick={() => setScan(true)} aria-label="Scan with the camera">
              <Camera size={22} />
            </button>
            <button className="btn btn--sm" disabled={!text.trim() || reading}>
              Read it
            </button>
          </div>
          <button type="button" className="paste__try" disabled={reading || !!down} onClick={() => { setText(PUBLIC_ADDRESS); void flow.open(PUBLIC_ADDRESS); }}>
            <AtSign size={18} aria-hidden /> Try <b>{PUBLIC_ADDRESS}</b>, an address we do not run
          </button>
        </form>
      )}
      {reading && (
        <p className="busy" role="status">
          <Coffee size={20} aria-hidden /> Getting a real code from the shop&rsquo;s wallet
        </p>
      )}
      {down && <Problem text={`The provider cannot pay right now. ${status.reason ?? ''}`} />}
      <Problem text={flow.problem} />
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

const AMOUNTS = ['10000000', '20000000', '50000000'];

function HowMuch({ flow }: { flow: Flow }) {
  const to = flow.target!;
  const [text, setText] = useState('1');
  const status = useStatus().data;
  const busy = flow.phase === 'reading';
  const typed = /^\d{1,5}(\.\d{1,2})?$/.test(text.trim()) ? BigInt(Math.round(Number(text) * 100)) * 100_000n : 0n;
  const least = BigInt(status?.limits.minStroops ?? '5000000');
  const most = BigInt(status?.limits.maxStroops ?? '1000000000');
  const fits = typed >= least && typed <= most;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (fits) void flow.payAddress(to, typed.toString());
      }}
    >
      <h2>How much should it get?</h2>
      <p>
        <b className="wrap-any">{to.name}</b>
        {to.text && <> says: {to.text}</>}
      </p>
      <div className="amounts" role="group" aria-label="Quick amounts">
        {AMOUNTS.map((a) => (
          <button key={a} type="button" aria-pressed={typed === BigInt(a)} className={typed === BigInt(a) ? 'is-on' : ''} onClick={() => setText(String(Number(a) / 1e7))}>
            <b className="num">{dollars(a)}</b>
          </button>
        ))}
      </div>
      <div className="paste">
        <label htmlFor="much">Or type the dollars it should get</label>
        <div>
          <input id="much" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" aria-invalid={!fits} />
        </div>
      </div>
      {!fits && <p className="small">One payment can be from {dollars(least)} to {dollars(most)}.</p>}
      <div className="row">
        <button className="btn" disabled={!fits || busy}>
          {busy ? 'Asking for an invoice' : `Get a price for ${fits ? dollars(typed) : 'it'}`}
        </button>
        <button type="button" className="btn btn--line" onClick={flow.reset}>
          Back
        </button>
      </div>
      <Problem text={flow.problem} />
    </form>
  );
}

function Price({ flow }: { flow: Flow }) {
  const { quote, percent, invoice, silent, to } = flow.priced!;
  const wallet = useWallet();
  const now = useNow(1000);
  const gone = now > quote.expiresAt;
  const short_ = (wallet.balance?.usdc ?? 0) * 1e7 < Number(quote.stroops);
  const checks = [
    'The price is for exactly this code',
    `It is ${Math.abs(percent).toFixed(1)}% ${percent >= 0 ? 'above' : 'below'} the market, fee included`,
    'The dollars can only go to the provider or back to you',
    'If it promises and then stops, they can come back after 48 hours',
  ];
  return (
    <div className="stack">
      <div className="price">
        <div>
          <h2 className="num">{dollars(quote.stroops)}</h2>
          <p>
            pays {to ? to.name : 'the shop'} <b className="num">{sats(quote.sats)}</b>
            {!to && invoice.description ? ` for ${invoice.description.toLowerCase()}` : ''}
          </p>
        </div>
        <Ring until={quote.expiresAt} total={60} label="This price ends in" />
      </div>
      <ul className="ticks">
        {checks.map((c) => (
          <li key={c}>
            <Check size={20} aria-hidden /> {c}
          </li>
        ))}
      </ul>
      <div className="row">
        {gone ? (
          <button type="button" className="btn" onClick={() => void flow.read(invoice.text, { check: flow.priced!.check, silent, to })}>
            Get a new price
          </button>
        ) : (
          <button type="button" className="btn" disabled={flow.phase === 'signing' || short_} onClick={() => void flow.lock()}>
            {flow.phase === 'signing' ? 'Waiting for your approval' : `Put ${dollars(quote.stroops)} in the jar`}
          </button>
        )}
        <button type="button" className="btn btn--line" onClick={flow.reset}>
          Cancel
        </button>
      </div>
      {short_ && <Problem text={`Your wallet has ${wallet.balance?.usdc?.toFixed(2) ?? '0.00'} test dollars, which is not enough.`} />}
      <Problem text={flow.problem} />
    </div>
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
      <ol className="stages">
        {STAGES.map((s, i) => (
          <li key={s.name} className={i < at ? 'is-done' : i === at ? 'is-now' : ''}>
            <span aria-hidden>{i < at && <Check size={19} strokeWidth={3} />}</span>
            {s.name}
          </li>
        ))}
      </ol>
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
  return (
    <div className="stack">
      <div className="price">
        <div>
          <h2>{open ? 'Time is up. Take it back.' : 'Nobody answers'}</h2>
          <p>{open ? 'The contract now lets anyone send these dollars home. They can only go to you.' : 'The provider has two minutes to promise. After that, the dollars can only go back to you.'}</p>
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
  const { quote, check, invoice, to } = flow.priced!;
  const who = to ? to.name : 'The shop’s wallet';
  const title = useRef<HTMLHeadingElement>(null);
  const [shop, setShop] = useState<'ask' | 'asking' | 'paid' | 'unpaid' | 'no'>('ask');
  const back = flow.phase === 'returned';
  const claim = flow.payment && stepOf(flow.payment, 'claimed')?.tx;
  // The provider sent the dollars back by itself, and says why.
  const why = back && !flow.homeTx && flow.payment?.state === 'returned' ? flow.payment.error : null;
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
        {back ? 'Your dollars are home' : `${to ? 'Paid' : 'Shop paid'} in ${((flow.shopAt - flow.started) / 1000).toFixed(1)} seconds`}
      </h2>
      <p>
        {!back
          ? `Nobody held your money on the way. The ${to ? 'receiver' : 'shop'}’s own secret opened the jar.`
          : why
            ? `The provider sent ${dollars(quote.stroops)} back to your wallet. ${why}`
            : `${dollars(quote.stroops)} went from the jar back to your wallet. No one had to agree.`}
      </p>
      {!back && check && (
        <div className={`ask ${shop === 'paid' ? 'is-ok' : ''}`}>
          <div>
            <b>{shop === 'paid' ? `${who} says: paid` : shop === 'unpaid' ? `${who} says: not paid yet` : shop === 'no' ? `${who} did not answer` : 'Do not take our word for it'}</b>
            <span>
              {to ? 'That address' : 'That wallet'} is run by somebody else.{' '}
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
        <button type="button" className="btn" onClick={flow.reset}>
          Pay another
        </button>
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
      lines={[
        [to ? 'They received' : 'Shop received', sats(quote.sats)],
        ['You paid', dollars(quote.stroops)],
        ['Fee inside', dollars(quote.feeStroops, 3)],
        ['Secret', short(secret, 8, 8)],
        ['Checked here', flow.verified ? 'It fits' : 'It does not fit'],
      ]}
    >
      <Link className="link" to={`/app/payments/${quote.hash}`}>
        Open this receipt
      </Link>
    </Printer>
  );
}
