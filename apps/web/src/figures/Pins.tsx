import { motion, useReducedMotion } from 'framer-motion';

/** A pin lock with 64 pins, one for each digit of the invoice's hash. It turns only when every pin sits on the line. */
export function Pins({ lock, tried }: { lock: string; tried: string }) {
  const still = useReducedMotion();
  const step = 14;
  const fits = lock === tried;
  return (
    <svg className={`pins ${fits ? 'is-open' : ''}`} viewBox={`0 0 ${64 * step + 32} 208`} role="img" aria-label={fits ? 'All 64 pins sit on the line, so the lock turns' : 'The pins do not line up, so the lock stays shut'}>
      <rect className="pins__body" x="1" y="1" width={64 * step + 30} height="206" rx="20" />
      <rect className="pins__plug" x="10" y="104" width={64 * step + 12} height="92" rx="13" />
      {[...lock].map((c, i) => {
        const goal = parseInt(c, 16);
        const now = parseInt(tried[i] ?? '0', 16);
        const off = (goal - now) * 4.1;
        const x = 16 + i * step + 2;
        const good = goal === now;
        const depth = 22 + goal * 3.2;
        return (
          <g key={i} className={good ? 'is-good' : 'is-bad'}>
            <rect className="pins__slot" x={x} y="16" width={step - 4} height={88 + depth} rx="5" />
            <motion.g initial={false} animate={{ y: off }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 22, delay: i * 0.006 }}>
              <rect className="pins__driver" x={x} y="62" width={step - 4} height="41" rx="3" />
              <rect className="pins__key" x={x} y="105" width={step - 4} height={depth} rx="3" />
            </motion.g>
          </g>
        );
      })}
      <line className="pins__line" x1="4" x2={64 * step + 28} y1="104" y2="104" />
    </svg>
  );
}
