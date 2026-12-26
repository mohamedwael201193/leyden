import { motion, useReducedMotion } from 'framer-motion';
import { ReceiptText, ScanLine, Tag, Wallet } from 'lucide-react';

import { Mark } from '../../ui/Logo';

const STEPS = [
  { name: 'Wallet', icon: <Wallet size={21} strokeWidth={2.3} /> },
  { name: 'Code', icon: <ScanLine size={21} strokeWidth={2.3} /> },
  { name: 'Price', icon: <Tag size={20} strokeWidth={2.3} /> },
  { name: 'Jar', icon: <Mark size={23} /> },
  { name: 'Receipt', icon: <ReceiptText size={21} strokeWidth={2.3} /> },
];

/** Where you are in the payment, as a wire: a spark runs along it at the moment something is done. */
export function Steps({ at }: { at: number }) {
  const still = useReducedMotion();
  const part = (i: number) => i / (STEPS.length - 1);
  return (
    <ol className="steps" aria-label="Your payment">
      <span className="steps__wire" aria-hidden>
        <motion.i initial={false} animate={{ scaleX: part(at) }} transition={{ duration: still ? 0 : 0.45, ease: [0.65, 0, 0.35, 1] }} />
        {!still && at > 0 && <motion.b key={at} initial={{ left: `${part(at - 1) * 100}%`, opacity: 1 }} animate={{ left: `${part(at) * 100}%`, opacity: [1, 1, 0] }} transition={{ duration: 0.45, ease: [0.65, 0, 0.35, 1] }} />}
      </span>
      {STEPS.map(({ name, icon }, i) => (
        <li key={name} className={i < at ? 'is-done' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="steps__dot" aria-hidden>
            {i < at ? (
              <svg viewBox="0 0 24 24" width="21" height="21">
                <motion.path d="M5.5 12.5l4.2 4.2L18.5 7.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" initial={still ? false : { strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.35 }} />
              </svg>
            ) : (
              icon
            )}
          </span>
          {name}
        </li>
      ))}
    </ol>
  );
}
