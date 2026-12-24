import { AnimatePresence, motion } from 'framer-motion';
import { Check, ExternalLink, Zap } from 'lucide-react';
import { useState } from 'react';

import { txLink } from '../../lib/config';
import { dollars, sats } from '../../lib/format';
import { useStatus } from '../../lib/live';
import { AmountPicker, useAmount } from '../parts/AmountPicker';
import { DemoPay } from '../parts/DemoPay';
import { CopyButton, QrCode } from '../parts/Qr';
import { Ring, useNow } from '../parts/Ring';
import { WalletStep } from '../parts/SignIn';
import { useReceive, type Phase, type Receive } from '../useReceive';
import { useWallet } from '../wallet';
import { Problem } from './Pay';

const FAUCET = 'https://faucet.mutinynet.com';

const STAGES = [
  { name: 'A Lightning wallet pays the code', at: 'held' },
  { name: 'The provider locks your dollars in the jar', at: 'locked' },
  { name: 'Your browser opens the jar with your secret', at: 'claiming' },
  { name: 'The dollars are in your wallet', at: 'done' },
] as const;
const AT: Partial<Record<Phase, number>> = { invoice: 0, held: 1, locked: 2, claiming: 2, done: 4 };

/** The other way round: anyone with a Lightning wallet pays, and the dollars land on Stellar. */
export function ReceivePage() {
  const wallet = useWallet();
  const flow = useReceive();
  const view = !wallet.address ? 'wallet' : wallet.balance?.usdc === null ? 'line' : flow.phase === 'asking' ? 'amount' : flow.phase;
  return (
    <div className="pay">
      <header className="head">
        <h1>Receive dollars</h1>
        <p>Anyone with a Lightning wallet on the Mutinynet test network can pay you. You get USDC on Stellar, out of a jar only your secret opens.</p>
      </header>
      <div className={`pay__grid${flow.phase === 'invoice' ? ' is-code' : ''}`}>
        <section className="card pay__do" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={view} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22 }}>
              {view === 'wallet' ? <WalletStep /> : view === 'line' ? <Line /> : view === 'amount' ? <Amount flow={flow} /> : view === 'invoice' ? <Offer flow={flow} /> : ['held', 'locked', 'claiming'].includes(view) ? <Moving flow={flow} /> : <Finish flow={flow} />}
            </motion.div>
          </AnimatePresence>
        </section>
        <section className="card pay__see receive__see" aria-label="The code to pay">
          {flow.phase === 'invoice' && flow.offer ? (
            <>
              <QrCode text={flow.offer.invoice} label="Lightning code that pays you" className="receive__qr" />
              <p className="pay__say">Scan with any Lightning wallet</p>
            </>
          ) : (
            <Stages at={AT[flow.phase] ?? (flow.phase === 'returned' ? 2 : 0)} />
          )}
        </section>
      </div>
    </div>
  );
}

function Line() {
  const wallet = useWallet();
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="stack">
      <h2>Your account needs a USDC line first</h2>
      <p>Stellar accounts accept a token only after they say so. One transaction opens the line and swaps 50 test XLM for test USDC.</p>
      <button type="button" className="btn" disabled={!!wallet.busy || (wallet.balance?.xlm ?? 0) <= 60} onClick={() => wallet.topUp().catch((e) => setProblem(e instanceof Error ? e.message : 'The wallet did not answer.'))}>
        {wallet.busy ?? 'Open the USDC line'}
      </button>
      <Problem text={problem} />
    </div>
  );
}

function Amount({ flow }: { flow: Receive }) {
  const status = useStatus().data;
  const [text, setText] = useState('1');
  const { stroops } = useAmount(text);
  const asking = flow.phase === 'asking';
  const room = status?.canReceiveSats ?? null;
  const down = status && !status.ready;
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (stroops) void flow.ask(stroops);
      }}
    >
      <h2>How much should arrive?</h2>
      <p>You pick the dollars. The code asks the payer for the sats, with the provider&rsquo;s 1% inside.</p>
      <AmountPicker text={text} onText={setText} label="Or type the dollars you want" />
      <button className="btn" disabled={asking || !!down || !stroops}>
        {asking ? 'Asking the provider for a code' : `Make a code for ${stroops ? dollars(stroops) : 'it'}`}
      </button>
      {room !== null && room > 0 && <p className="small">The provider can take up to {sats(room)} over Lightning right now.</p>}
      {down && <Problem text={status.reason ?? 'The provider is not ready.'} />}
      <Problem text={flow.problem} />
    </form>
  );
}

function Offer({ flow }: { flow: Receive }) {
  const offer = flow.offer!;
  const now = useNow(1000);
  const gone = now > offer.expiresAt;
  const checks = [
    'The code is for your own secret, which never left this browser',
    `It comes from the provider's Lightning node and asks for ${sats(offer.sats)}`,
    flow.percent === null ? 'The price was checked against the market' : `You get ${Math.abs(flow.percent).toFixed(1)}% ${flow.percent >= 0 ? 'more' : 'less'} than the sats are worth, fee included`,
    `Once the dollars are in the jar, you have ${Math.round(offer.windowSeconds / 60)} minutes to take them`,
  ];
  return (
    <div className="stack">
      <div className="price">
        <div>
          <h2 className="num">{dollars(offer.stroops)}</h2>
          <p>
            arrive when someone pays <b className="num">{sats(offer.sats)}</b>
          </p>
        </div>
        {!gone && <Ring until={offer.expiresAt} total={offer.expiresAt - (flow.kept?.at ?? offer.expiresAt - 600)} label="This code ends in" />}
      </div>
      <ul className="ticks">
        {checks.map((c) => (
          <li key={c}>
            <Check size={20} aria-hidden /> {c}
          </li>
        ))}
      </ul>
      {gone ? (
        <p className="busy" role="status">The code has run out. Nothing was paid.</p>
      ) : (
        <>
          <DemoPay offer={offer} />
          <div className="row">
            <CopyButton text={offer.invoice} className="btn btn--line" />
            <a className="btn btn--line" href={FAUCET} target="_blank" rel="noreferrer">
              <Zap size={19} aria-hidden /> Pay it from the faucet <ExternalLink size={16} aria-hidden />
            </a>
          </div>
        </>
      )}
      <p className="small">Any Mutinynet wallet can pay it too. On the faucet, sign in and paste the code under Lightning.</p>
      <Problem text={flow.problem} />
    </div>
  );
}

function Moving({ flow }: { flow: Receive }) {
  const now = useNow(100);
  const offer = flow.offer!;
  const takeBy = flow.receipt?.takeBy ?? null;
  return (
    <div className="stack">
      <div className="clock">
        <h2>Receiving {dollars(offer.stroops)}</h2>
        {flow.heldAt > 0 && <b className="num">{Math.max(0, now - flow.heldAt / 1000).toFixed(1)} s</b>}
      </div>
      <p>{SAY[flow.phase]}</p>
      {takeBy !== null && flow.phase !== 'claiming' && (
        <div className="price">
          <p>If this browser cannot open the jar in time, the provider takes the dollars back and the Lightning payment returns to its payer.</p>
          <Ring until={takeBy} total={offer.windowSeconds} label="Time to take the dollars" size={84} />
        </div>
      )}
      {flow.problem && (
        <div className="row">
          <button type="button" className="btn" onClick={flow.retry}>
            Open the jar again
          </button>
        </div>
      )}
      <Problem text={flow.problem} />
    </div>
  );
}

const SAY: Partial<Record<Phase, string>> = {
  held: 'The payment arrived and waits at the provider. It cannot take it without your secret.',
  locked: 'Your dollars are in the jar. Your browser checks the ledger and opens it.',
  claiming: 'The claim shows your secret to the jar, and the jar pays you.',
};

function Finish({ flow }: { flow: Receive }) {
  const offer = flow.offer;
  const tx = flow.kept?.claimTx ?? flow.receipt?.steps.find((s) => s.name === 'opened')?.tx;
  const text: Record<string, [string, string]> = {
    done: [`${offer ? dollars(offer.stroops) : 'The dollars'} arrived`, 'They came out of the jar into your wallet. The provider took the Lightning payment only after that, with the secret your claim made public.'],
    returned: ['Nothing changed hands', 'The dollars were not taken in time, so the jar sent them back to the provider, and only then the Lightning payment went back to its payer.'],
    expired: ['The code ran out', 'Nobody paid it in time. Nothing moved.'],
    failed: ['This payment stopped', flow.receipt?.error ?? 'Nothing of yours moved.'],
  };
  const [title, body] = text[flow.phase] ?? text.failed;
  return (
    <div className="stack">
      <h2>{title}</h2>
      <p>{body}</p>
      {flow.phase === 'done' && flow.heldAt > 0 && flow.doneAt > 0 && (
        <p className="good" role="status">
          {((flow.doneAt - flow.heldAt) / 1000).toFixed(1)} s from the Lightning payment to dollars in your wallet.
        </p>
      )}
      <div className="row">
        <button type="button" className="btn" onClick={flow.reset}>
          Receive again
        </button>
        {tx && (
          <a className="btn btn--line" href={txLink(tx)} target="_blank" rel="noreferrer">
            See the claim <ExternalLink size={16} aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}

function Stages({ at }: { at: number }) {
  return (
    <ol className="stages receive__stages">
      {STAGES.map((s, i) => (
        <li key={s.name} className={i < at ? 'is-done' : i === at ? 'is-now' : ''}>
          <span aria-hidden>{i < at && <Check size={19} strokeWidth={3} />}</span>
          {s.name}
        </li>
      ))}
    </ol>
  );
}
