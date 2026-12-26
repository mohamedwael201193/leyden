import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, ExternalLink, Fingerprint, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { TwoKeys } from '../../figures/TwoKeys';
import { txLink } from '../../lib/config';
import { addSecondKey, dropSecondKey, savedPasskey, secondKeyOf } from '../../lib/passkey';
import { Note } from '../parts/Note';
import { NeedFinger } from '../parts/SignIn';
import { useWallet } from '../wallet';
import { Problem } from './Pay';
import './keys.css';

const say = (e: unknown) => (e instanceof Error ? e.message : 'That did not work. Please try again.');

/** What a large quantum computer could do here, once there is one. Every line is about this product as it is. */
const FACTS: { safe: boolean; what: string; why: string }[] = [
  { safe: true, what: 'The dollars in your account', why: 'They move only with both keys.' },
  { safe: true, what: 'Opening a tab, giving an allowance', why: 'The same: both keys.' },
  { safe: false, what: 'An open tab, an allowance', why: 'Their own small keys are of the old kind. At risk is what is on them, and not your account.' },
  { safe: false, what: 'The shop’s bill, and Lightning itself', why: 'Bitcoin’s signatures are of the old kind.' },
  { safe: false, what: 'Stellar’s validators, the dollar’s issuer and the account that pays the fee', why: 'They sign the old way today.' },
];

/** A second owner key of another kind. One touch gives both signatures, and the account wants both. */
export function KeysPage() {
  const w = useWallet();
  const account = w.kind === 'passkey' ? savedPasskey() : null;
  const key = useQuery({ queryKey: ['second', w.address], queryFn: () => secondKeyOf(account!), enabled: !!account });
  const [busy, setBusy] = useState(false);
  const [tx, setTx] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const on = !!key.data;
  const act = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setTx(await (key.data ? dropSecondKey(account!, key.data) : addSecondKey(account!)));
      await key.refetch();
    } catch (e) {
      setProblem(say(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <header className="head">
        <h1>Two keys, one touch</h1>
        <p>A box at the bank opens only with two keys. Your account can work the same way, and the second key is one that a quantum computer does not break.</p>
      </header>
      <div className="receipt">
        <section className="card receipt__steps keys" aria-live="polite">
          <TwoKeys second={on} busy={busy} />
          {!account ? (
            <NeedFinger to="ask for two signatures" />
          ) : (
            <div className="stack">
              <h2>{key.isLoading ? 'Reading your account' : on ? 'Your account wants both keys now' : 'Your account has one key'}</h2>
              <p>{on ? 'Every time you touch the sensor, your passkey makes both signatures. A contract on Stellar checks them, and one without the other opens nothing.' : 'Your passkey can make a second key out of itself. Nothing new has to be stored or written down, and it comes back wherever your passkey does.'}</p>
              <button type="button" className={on ? 'btn btn--line' : 'btn'} disabled={busy || key.isLoading} onClick={() => void act()}>
                <Fingerprint size={20} aria-hidden /> {busy ? (on ? 'Waiting for your touch and the ledger' : 'Touch twice: once to make it, once to agree') : on ? 'Take the second key away' : 'Add the quantum-safe key'}
              </button>
              <Problem text={problem ?? (key.error ? say(key.error) : null)} />
              {tx && (
                <a className="link" href={txLink(tx)} target="_blank" rel="noreferrer">
                  {on ? 'The moment it was added' : 'The moment it was taken away'} <ExternalLink size={16} aria-hidden />
                </a>
              )}
              {on && (
                <Link className="keys__next" to="/app/tab">
                  <span>
                    <b>Such a signature is too large for a payment of a cent.</b> So use it once, to open a tab, and buy a hundred things from there.
                  </span>
                  <ArrowRight size={22} aria-hidden />
                </Link>
              )}
            </div>
          )}
        </section>
        <section className="card receipt__proof">
          <h2>What it protects, and what not</h2>
          <ul className="survives">
            {FACTS.map((f) => (
              <li key={f.what} className={f.safe ? 'is-safe' : ''}>
                {f.safe ? <Check size={20} strokeWidth={3} aria-label="Protected" /> : <X size={20} strokeWidth={3} aria-label="Not protected" />}
                <span>
                  <b>{f.what}</b> {f.why}
                </span>
              </li>
            ))}
          </ul>
          <Note icon={ArrowRight}>
            No such computer exists today. Stellar has published{' '}
            <a className="link" href="https://developers.stellar.org/docs/build/quantum-readiness" target="_blank" rel="noreferrer">
              its own way there
            </a>
            , and contracts can check these signatures since Protocol 30.
          </Note>
        </section>
      </div>
    </div>
  );
}
