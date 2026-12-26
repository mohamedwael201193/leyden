import { AnimatePresence, motion } from 'framer-motion';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Machine, type Moment } from '../figures/Machine';
import { Sky } from '../figures/Sky';

const CASES: { name: string; title: string; text: string; moments: [Moment, Moment] }[] = [
  { name: 'The provider goes silent', title: 'Two minutes, then home', text: 'If nobody promises to pay, anyone can send the dollars back. They can only land in your wallet.', moments: ['silent', 'refund'] },
  { name: 'The shop cannot be paid', title: 'Back at once', text: 'A failed Lightning payment moves nothing. The provider returns your dollars right away.', moments: ['failed', 'refund'] },
  { name: 'The provider breaks its promise', title: 'It pays you for that', text: 'It has five hours, about twice as long as a Lightning payment can take here. After that the dollars can come back without it. A tenth of the payment comes on top, out of the bond that it had to leave in the contract.', moments: ['silent', 'refund'] },
  { name: 'Somebody guesses the secret', title: 'The jar stays shut', text: 'The contract checks every guess against the bill. A wrong one opens nothing.', moments: ['wrong', 'silent'] },
];

export function Safe() {
  const [at, setAt] = useState(0);
  const now = CASES[at]!;
  return (
    <section className="safe" id="safe" data-dark aria-labelledby="safe-title">
      <Sky />
      <div className="wrap safe__grid">
        <div>
          <h2 id="safe-title">If the shop is not paid, your dollars come back</h2>
          <div className="safe__tabs" role="tablist" aria-label="What could go wrong">
            {CASES.map((c, i) => (
              <button key={c.name} type="button" role="tab" id={`case-${i}`} aria-selected={i === at} aria-controls="case-panel" onClick={() => setAt(i)}>
                {i === at && <motion.span layoutId="safe-tab" className="safe__pill" transition={{ type: 'spring', stiffness: 420, damping: 38 }} />}
                <span>{c.name}</span>
              </button>
            ))}
          </div>
          <Link className="btn btn--charge" to="/app?try=refund">
            Try the refund yourself
          </Link>
        </div>
        <div className="safe__panel" role="tabpanel" id="case-panel" aria-labelledby={`case-${at}`}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={at} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.28 }}>
              <CasePicture moments={now.moments} label={now.name} />
              <h3>{now.title}</h3>
              <p>{now.text}</p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

function CasePicture({ moments, label }: { moments: [Moment, Moment]; label: string }) {
  const [i, setI] = useState(0);
  const second = moments[1] !== 'silent';
  return (
    <motion.div animate={{ opacity: 1 }} onViewportEnter={() => setTimeout(() => second && setI(1), 2600)} viewport={{ once: true }}>
      <Machine moment={moments[i]!} dark label={label} />
    </motion.div>
  );
}
