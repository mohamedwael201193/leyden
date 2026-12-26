import { motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, ExternalLink, Minus, Terminal, X } from 'lucide-react';
import { useState } from 'react';

import evidence from '../../../../../docs/evidence.json';
import { config, txLink } from '../../lib/config';
import type { Part } from '../../lib/evidence';
import { reach } from '../../lib/reach';
import { Note } from './Note';

const ICON = { ok: <Check size={18} strokeWidth={3} aria-label="holds" />, wrong: <X size={18} strokeWidth={3} aria-label="does not hold" />, skip: <Minus size={18} strokeWidth={3} aria-label="not checked here" /> };
/** The contracts, the price, the payments, the tab, the two keys and the thefts, each one a group of checks. */
const GROUPS = 4 + evidence.payments.length + evidence.thefts.length;

/** How the list begins the name of every theft. The roll shows it as a sign instead. */
const THEFT = 'A theft that was sent to the ledger: ';

/** Everything that we claim about the ledger, looked up by the visitor's own browser. The same code runs in `pnpm verify`. */
export function SelfCheck() {
  const still = useReducedMotion();
  const [parts, setParts] = useState<Part[]>([]);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'away'>('idle');
  const lines = parts.flatMap((p) => p.lines);
  const good = lines.filter((l) => l.state === 'ok').length;
  const asked = lines.filter((l) => l.state !== 'skip').length;
  const run = async () => {
    setParts([]);
    setState('busy');
    try {
      const { checkEvidence } = await import('../../lib/evidence');
      const ask = (url: string) => {
        const { host, pathname } = new URL(url);
        const init = { signal: AbortSignal.timeout(20_000) };
        // This wallet service does not answer browsers of other sites, so this one forwards the question (vercel.json). A shop's
        // invoice and a payer's payment have a door each.
        if (host === 'cashu.mutinynet.com') return fetch(`/${pathname.includes('/mint/') ? 'shop' : 'payer'}-wallet/${pathname.split('/').pop() ?? ''}`, init);
        // GitHub lets no other site read its files, only their hashes.
        if (host === 'github.com') return Promise.reject(new Error('not for browsers'));
        return host === 'lnurl.mutinynet.com' ? reach(url, init) : fetch(url, init);
      };
      for await (const part of checkEvidence(evidence, ask)) setParts((p) => [...p, part]);
      setState('done');
    } catch {
      setState('away');
    }
  };
  const wrong = (p: Part) => p.lines.some((l) => l.state === 'wrong');
  return (
    <div className="check">
      <div className="check__do">
        <p>Your browser looks every claim up on Stellar, and at the wallet services of the people who were paid. It never asks our provider. Two of those services do not answer browsers, so this site passes their answers on. The command below asks them directly.</p>
        <div className="meter" aria-hidden>
          {Array.from({ length: GROUPS }, (_, i) => {
            const p = parts[i];
            return <i key={i} className={p ? (wrong(p) ? 'is-bad' : 'is-ok') : state === 'busy' && i === parts.length ? 'is-now' : ''} />;
          })}
        </div>
        {asked > 0 && (
          <p className={`self__sum ${good === asked ? 'is-ok' : 'is-bad'}`} role="status">
            <b className="num">
              {state === 'done' ? good : `${good} of ${asked}`}
            </b>{' '}
            {state !== 'done' ? 'so far' : `of ${lines.length} checks hold${good < asked ? `, ${asked - good} ${asked - good === 1 ? 'does' : 'do'} not` : ''}${asked < lines.length ? `, and ${lines.length - asked} could not be made from here` : ''}.`}
          </p>
        )}
        <button type="button" className="btn" disabled={state === 'busy'} onClick={() => void run()}>
          {state === 'busy' ? `Checking ${Math.min(parts.length + 1, GROUPS)} of ${GROUPS}` : state === 'idle' ? 'Check it all now' : 'Check again'}
        </button>
        {state === 'away' && (
          <p className="problem" role="alert">
            The networks did not answer. Please try again.
          </p>
        )}
        <Note icon={Terminal} name="Or in a terminal:">
          <code>pnpm verify</code> runs the same code on{' '}
          <a className="link" href={`${config.repo}/blob/main/docs/evidence.json`} target="_blank" rel="noreferrer">
            the same list
          </a>
          . It also downloads the files that GitHub has built and compares every byte. A browser may only ask GitHub for their hashes.
        </Note>
      </div>
      <div className="roll">
        <span className="roll__slot" aria-hidden />
        <div className="roll__paper">
          {parts.length === 0 ? (
            <dl className="roll__stub">
              <div>
                <dt>Payments through the jar</dt>
                <dd className="num">{evidence.payments.length}</dd>
              </div>
              <div>
                <dt>Payments from one tab</dt>
                <dd className="num">{evidence.tab.count}</dd>
              </div>
              <div>
                <dt>Thefts, sent to the ledger</dt>
                <dd className="num">{evidence.thefts.length}</dd>
              </div>
              <div>
                <dt>Contracts</dt>
                <dd className="num">{evidence.contracts.length}</dd>
              </div>
              <div>
                <dt>{state === 'busy' ? 'Asking the networks' : 'Checked by you'}</dt>
                <dd>{state === 'busy' ? <span className="wait-bar" /> : 'not yet'}</dd>
              </div>
            </dl>
          ) : (
            <ul className="self">
              {parts.map((p) => {
                const bad = wrong(p);
                const held = p.lines.filter((l) => l.state === 'ok').length;
                const theft = p.title.startsWith(THEFT);
                const name = theft ? p.title.slice(THEFT.length) : p.title;
                return (
                  <motion.li key={p.title} initial={still ? false : { height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}>
                    <details open={held < p.lines.length}>
                      <summary>
                        <span className={bad ? 'is-bad' : 'is-ok'}>{bad ? ICON.wrong : ICON.ok}</span>
                        <span>
                          {theft && <em>Theft refused</em>} {theft ? name.charAt(0).toUpperCase() + name.slice(1) : name}
                        </span>
                        <span className="num" aria-label={`${held} of ${p.lines.length} checks hold`}>
                          {held}/{p.lines.length}
                        </span>
                        <ChevronDown size={19} aria-hidden />
                      </summary>
                      <ul>
                        {p.lines.map((l) => (
                          <li key={l.text} className={`is-${l.state}`}>
                            {ICON[l.state]} <span>{l.text}</span>
                          </li>
                        ))}
                      </ul>
                      {p.tx && (
                        <a className="link" href={txLink(p.tx)} target="_blank" rel="noreferrer">
                          See it on Stellar <ExternalLink size={16} aria-hidden />
                        </a>
                      )}
                    </details>
                  </motion.li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
