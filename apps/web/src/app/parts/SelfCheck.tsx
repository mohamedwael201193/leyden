import { Check, ExternalLink, Minus, X } from 'lucide-react';
import { useState } from 'react';

import evidence from '../../../../../docs/evidence.json';
import { config, txLink } from '../../lib/config';
import type { Part } from '../../lib/evidence';
import { reach } from '../../lib/reach';

const ICON = { ok: <Check size={18} strokeWidth={3} aria-label="holds" />, wrong: <X size={18} strokeWidth={3} aria-label="does not hold" />, skip: <Minus size={18} strokeWidth={3} aria-label="not checked here" /> };
/** The payments, the contracts and the thefts, each one a group of checks. */
const GROUPS = 1 + evidence.payments.length + evidence.thefts.length;

/** Everything that we claim about the ledger, looked up by the visitor's own browser. The same code runs in `pnpm verify`. */
export function SelfCheck() {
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
        // The payer's wallet service does not answer browsers of other sites, so this one forwards the question (vercel.json).
        if (host === 'cashu.mutinynet.com') return fetch(`/payer-wallet/${pathname.split('/').pop() ?? ''}`, init);
        return evidence.payments.some((p) => p.lightning === url) ? reach(url, init) : fetch(url, init);
      };
      for await (const part of checkEvidence(evidence, ask)) setParts((p) => [...p, part]);
      setState('done');
    } catch {
      setState('away');
    }
  };
  return (
    <>
      <p>
        Five payments, five thefts and two contracts are written down in our repository. Your browser looks each of them up on Stellar and at the wallet services of the people who were paid. It never asks our provider.
      </p>
      <div className="row">
        <button type="button" className="btn" disabled={state === 'busy'} onClick={() => void run()}>
          {state === 'busy' ? `Checking ${Math.min(parts.length + 1, GROUPS)} of ${GROUPS}` : state === 'idle' ? 'Check it all now' : 'Check again'}
        </button>
        {asked > 0 && (
          <p className={`self__sum ${good === asked ? 'is-ok' : 'is-bad'}`} role="status">
            <b className="num">
              {good} of {asked}
            </b>{' '}
            {state === 'done' ? (good === asked ? 'claims hold' : 'claims hold. Look at the others') : 'so far'}
          </p>
        )}
      </div>
      {state === 'away' && (
        <p className="problem" role="alert">
          The networks did not answer. Please try again.
        </p>
      )}
      {parts.length > 0 && (
        <ul className="self">
          {parts.map((p) => {
            const bad = p.lines.some((l) => l.state === 'wrong');
            return (
              <li key={p.title}>
                <details open={bad}>
                  <summary>
                    <span className={bad ? 'is-bad' : 'is-ok'}>{bad ? ICON.wrong : ICON.ok}</span>
                    {p.title}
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
              </li>
            );
          })}
        </ul>
      )}
      <p className="small">
        The list is{' '}
        <a className="link" href={`${config.repo}/blob/main/docs/evidence.json`} target="_blank" rel="noreferrer">
          evidence.json
        </a>
        . In a terminal, <code>pnpm verify</code> runs the same code, and also compares both contracts with the files that GitHub has built.
      </p>
    </>
  );
}
