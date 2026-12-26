import { AnimatePresence, motion } from 'framer-motion';
import { Copy, ExternalLink, Gauge, Zap } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Machine, type Moment } from '../../figures/Machine';
import { txLink } from '../../lib/config';
import { dollars, sats, short } from '../../lib/format';
import { useStatus } from '../../lib/live';
import { AmountPicker, useAmount } from '../parts/AmountPicker';
import { Borrowed } from '../parts/Borrowed';
import { DemoPay } from '../parts/DemoPay';
import { Note } from '../parts/Note';
import { Printer } from '../parts/Printer';
import { CopyButton, QrCode } from '../parts/Qr';
import { Ring, useNow } from '../parts/Ring';
import { WalletStep } from '../parts/SignIn';
import { Stages } from '../parts/Stages';
import { useReceive, type Phase, type Receive } from '../useReceive';
import { useWallet } from '../wallet';
import { Deal, Problem } from './Pay';

const FAUCET = 'https://faucet.mutinynet.com';

const STAGES = ['A Lightning wallet pays the code', 'The provider fills the jar for you', 'Your secret opens the jar'];
const AT: Partial<Record<Phase, number>> = { held: 1, locked: 2, claiming: 2 };
const MOMENT: Partial<Record<Phase, Moment>> = { held: 'fill', locked: 'take', claiming: 'take', returned: 'silent' };
const SEE: Partial<Record<Phase, string>> = {
  held: 'The payment arrived. The provider is filling the jar.',
  locked: 'The jar is full, and only your secret opens it.',
  claiming: 'The jar is paying you.',
  returned: 'The jar gave the dollars back to the provider.',
};

/** The other way round: anyone with a Lightning wallet pays, and the dollars land on Stellar. */
export function ReceivePage() {
  const wallet = useWallet();
  const flow = useReceive();
  const view = !wallet.address ? 'wallet' : wallet.kind === 'allowance' ? 'borrowed' : wallet.balance?.usdc === null ? 'line' : flow.phase === 'asking' ? 'amount' : flow.phase;
  return (
    <div className="pay">
      <header className="head">
        <h1>Receive dollars</h1>
        <p>Any Lightning wallet on the Mutinynet test network can pay you.</p>
      </header>
      <div className={`pay__grid${flow.phase === 'invoice' ? ' is-code' : ['held', 'locked', 'claiming'].includes(flow.phase) ? ' is-moving' : ''}`}>
        <section className="card pay__do" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={['held', 'locked', 'claiming'].includes(view) ? 'move' : view} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22 }}>
              {view === 'wallet' ? <WalletStep /> : view === 'borrowed' ? <Borrowed /> : view === 'line' ? <Line /> : view === 'amount' ? <Amount flow={flow} /> : view === 'invoice' ? <Offer flow={flow} /> : ['held', 'locked', 'claiming'].includes(view) ? <Moving flow={flow} /> : <Finish flow={flow} />}
            </motion.div>
          </AnimatePresence>
        </section>
        <section className="card pay__see receive__see" aria-label="What is happening">
          {flow.phase === 'invoice' && flow.offer ? (
            <>
              <QrCode text={flow.offer.invoice} label="Lightning code that pays you" className="receive__qr" />
              <p className="pay__say">Scan with any Lightning wallet</p>
            </>
          ) : flow.phase === 'done' && flow.offer ? (
            <Paper flow={flow} />
          ) : (
            <>
              <Machine moment={MOMENT[flow.phase] ?? 'rest'} label={SEE[flow.phase] ?? 'You, the jar, the provider and whoever pays you.'} />
              <p className="pay__say">{SEE[flow.phase] ?? 'You, the jar, the provider and whoever pays you.'}</p>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function Paper({ flow }: { flow: Receive }) {
  const offer = flow.offer!;
  const tx = claimOf(flow);
  return (
    <Printer
      heading="Received"
      sub={new Date(flow.doneAt || Date.now()).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
      stamp="In"
      link={tx ? { url: txLink(tx), label: 'Scan to see the transaction on Stellar' } : undefined}
      lines={[
        ['They paid', sats(offer.sats)],
        ['You got', dollars(offer.stroops)],
        ['Fee inside', dollars(offer.feeStroops, 3)],
        ['Your secret', short(flow.kept?.secret ?? '', 6, 6)],
      ]}
    >
      <Link className="link" to="/app/payments?of=received">
        All you received
      </Link>
    </Printer>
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
      <div className="row">
        <button className="btn" disabled={asking || !!down || !stroops}>
          {asking ? 'Asking the provider for a code' : `Make a code for ${stroops ? dollars(stroops) : 'it'}`}
        </button>
      </div>
      {room !== null && room > 0 && (
        <Note icon={Gauge} name="Room right now:">
          up to {sats(room)} over Lightning.
        </Note>
      )}
      {down && <Problem text={status.reason ?? 'The provider is not ready.'} />}
      <Problem text={flow.problem} />
    </form>
  );
}

function Offer({ flow }: { flow: Receive }) {
  const offer = flow.offer!;
  const now = useNow(1000);
  const gone = now > offer.expiresAt;
  const checks: [string, string][] = [
    ['The secret', 'Never left this browser'],
    ['Who made the code', 'The provider’s own node'],
    ['Against the market', flow.percent === null ? 'Checked' : `${Math.abs(flow.percent).toFixed(1)}% ${flow.percent >= 0 ? 'above' : 'below'}, fee inside`],
    ['Time to take the dollars', `${Math.round(offer.windowSeconds / 60)} minutes, by this browser`],
  ];
  return (
    <div className="stack">
      <div className="price">
        <h2 className="num">{dollars(offer.stroops)}</h2>
        {!gone && <Ring until={offer.expiresAt} total={offer.expiresAt - (flow.kept?.at ?? offer.expiresAt - 600)} label="This code ends in" />}
      </div>
      <p className="price__to">
        arrive when someone pays <b className="num">{sats(offer.sats)}</b>
      </p>
      <Deal rows={checks} />
      {gone ? (
        <p className="busy" role="status">The code has run out. Nothing was paid.</p>
      ) : (
        <>
          <DemoPay offer={offer} />
          <ul className="ways" aria-label="Other ways to pay it">
            <li>
              <Copy size={21} aria-hidden />
              <span>
                <b>Any Mutinynet wallet</b> Paste the code there, or scan it.
              </span>
              <CopyButton text={offer.invoice} className="btn btn--line btn--sm" />
            </li>
            <li>
              <Zap size={21} aria-hidden />
              <span>
                <b>The network&rsquo;s faucet</b> Sign in, and paste the code under Lightning.
              </span>
              <a className="btn btn--line btn--sm" href={FAUCET} target="_blank" rel="noreferrer">
                Open it <ExternalLink size={16} aria-hidden />
              </a>
            </li>
          </ul>
        </>
      )}
      <Problem text={flow.problem} />
    </div>
  );
}

function Moving({ flow }: { flow: Receive }) {
  const now = useNow(100);
  const offer = flow.offer!;
  const takeBy = flow.receipt?.takeBy ?? null;
  const at = AT[flow.phase] ?? 0;
  return (
    <div className="stack">
      <div className="clock">
        <h2>Receiving {dollars(offer.stroops)}</h2>
        {flow.heldAt > 0 && <b className="num">{Math.max(0, now - flow.heldAt / 1000).toFixed(1)} s</b>}
      </div>
      <Stages names={STAGES} at={at} since={flow.heldAt} />
      {flow.problem && takeBy !== null && (
        <div className="price">
          <p>Your dollars still wait in the jar. If nobody takes them in time, the payer gets the payment back.</p>
          <Ring until={takeBy} total={offer.windowSeconds} label="Time to take the dollars" size={84} />
        </div>
      )}
      <Problem text={flow.problem} />
      {flow.problem && (
        <div className="row">
          <button type="button" className="btn" onClick={flow.retry}>
            Open the jar again
          </button>
        </div>
      )}
    </div>
  );
}

const claimOf = (flow: Receive) => flow.kept?.claimTx ?? flow.receipt?.steps.find((s) => s.name === 'opened')?.tx;

function Finish({ flow }: { flow: Receive }) {
  const offer = flow.offer;
  const tx = claimOf(flow);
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
