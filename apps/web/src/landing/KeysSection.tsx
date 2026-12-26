import { Fingerprint, KeyRound, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Vault, type VaultState } from '../figures/Vault';
import { Reveal } from '../ui/Reveal';

const SAYS: Record<VaultState, string> = {
  shut: 'Two locks, and each wants a key of its own kind.',
  turning: 'One touch. Your passkey signs, and makes the second key sign, too.',
  open: 'Both signatures fit, so the contract lets you in.',
  broken: 'Somebody has a copy of the first key. That lock turns, and the door stays shut.',
};

/** The second key of an account, as something to try. The door does what the contract does: it wants both. */
export function KeysSection() {
  const [state, setState] = useState<VaultState>('shut');
  const later = useRef<ReturnType<typeof setTimeout>[]>([]);
  const play = (steps: [VaultState, number][]) => {
    later.current.forEach(clearTimeout);
    later.current = steps.map(([s, at]) => setTimeout(() => setState(s), at));
  };
  useEffect(() => () => later.current.forEach(clearTimeout), []);
  return (
    <section className="keyring" id="keys" aria-labelledby="keys-title">
      <div className="wrap keyring__grid">
        <Reveal className="keyring__copy">
          <h2 id="keys-title">One touch turns two keys</h2>
          <p>The key in your phone is good today. One day a large quantum computer could work it out. So your account can ask for a second one, of a kind that such a computer does not break. The same touch makes both signatures, and a contract on Stellar checks them.</p>
          <p className="keyring__small">
            It works today, on the test network.{' '}
            <Link className="link" to="/app/keys">
              Add it, and see what it does not protect
            </Link>
          </p>
          <div className="keyring__give">
            <KeyRound size={24} aria-hidden />
            <p>
              <b>Or give a small key away.</b> An AI agent or a child can pay bills with it, up to a limit for each day, and can do nothing else.{' '}
              <Link className="link" to="/app/allowance">
                Give an allowance
              </Link>
            </p>
          </div>
        </Reveal>
        <div className="keyring__stage">
          <Vault state={state} />
          <p className="keyring__say" role="status">
            {SAYS[state]}
          </p>
          <div className="keyring__try">
            <button type="button" className="btn btn--charge" onClick={() => play([['turning', 0], ['open', 900], ['shut', 5200]])}>
              <Fingerprint size={21} aria-hidden /> Touch
            </button>
            <button type="button" className="btn btn--line" onClick={() => play([['shut', 0], ['broken', 60], ['shut', 6200]])}>
              <Zap size={20} aria-hidden /> Break the first key
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
