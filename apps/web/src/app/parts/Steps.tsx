import { motion, useReducedMotion } from 'framer-motion';

const NAMES = ['Wallet', 'Code', 'Price', 'Jar', 'Receipt'];

/** Where you are in the payment: done, now, still to come. */
export function Steps({ at }: { at: number }) {
  const still = useReducedMotion();
  return (
    <ol className="steps" aria-label="Your payment">
      <motion.span className="steps__fill" aria-hidden initial={false} animate={{ scaleX: at / (NAMES.length - 1) }} transition={{ duration: still ? 0 : 0.6, ease: [0.65, 0, 0.35, 1] }} />
      {NAMES.map((n, i) => (
        <li key={n} className={i < at ? 'is-done' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="steps__dot num">
            {i < at ? (
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
                <motion.path d="M5.5 12.5l4.2 4.2L18.5 7.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray="1 1" initial={still ? false : { strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.35 }} />
              </svg>
            ) : (
              i + 1
            )}
          </span>
          {n}
        </li>
      ))}
    </ol>
  );
}
