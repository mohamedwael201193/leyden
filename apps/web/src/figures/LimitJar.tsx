import { motion, useReducedMotion } from 'framer-motion';

import './limit-jar.css';

const COINS = 10;
/** How many of the ten coins stand for what is left. The last one goes only when nothing is left. */
export const coinsLeft = (left: bigint, limit: bigint) => (left <= 0n || limit <= 0n ? 0 : Math.min(COINS, Math.max(1, Math.round(Number((left * 1000n) / limit) / 100))));

/** A limit as the jar itself: ten coins are the whole day, and every coin that was spent leaves its outline. */
export function LimitJar({ left, limit, label }: { left: bigint; limit: bigint; label?: string }) {
  const still = useReducedMotion();
  const full = coinsLeft(left, limit);
  const seat = (i: number) => 133 - i * 8.2;
  return (
    <svg className="limit-jar" viewBox="0 0 128 164" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <circle className="limit-jar__knob" cx="60" cy="10" r="7" />
      <path className="limit-jar__rod" d="M60 17V34" />
      {Array.from({ length: COINS }, (_, i) => (
        <g key={i}>
          <ellipse className="limit-jar__gone" cx="60" cy={seat(i)} rx="29" ry="5.4" />
          <motion.g initial={false} animate={i < full ? { y: 0, opacity: 1 } : { y: -46, opacity: 0 }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24, delay: (i < full ? i : COINS - i) * 0.025 }}>
            <path className="limit-jar__edge" d={`M31 ${seat(i)}v6.4a29 5.4 0 0 0 58 0V${seat(i)}z`} />
            <ellipse className="limit-jar__coin" cx="60" cy={seat(i)} rx="29" ry="5.4" />
          </motion.g>
        </g>
      ))}
      <path className="limit-jar__glass" d="M24 45v88a12 12 0 0 0 12 12h48a12 12 0 0 0 12-12V45z" />
      <path className="limit-jar__shine" d="M31 56v52" />
      <rect className="limit-jar__lid" x="19" y="33" width="82" height="12" rx="4" />
      <path className="limit-jar__foot" d="M20 145h80v9a4 4 0 0 1-4 4H24a4 4 0 0 1-4-4z" />
      {/* The scale beside the glass: a long line for nothing, half and all. */}
      {Array.from({ length: COINS + 1 }, (_, i) => (
        <path key={i} className="limit-jar__scale" d={`M${i % 5 ? 113 : 107} ${139.5 - i * 8.2}H119`} />
      ))}
    </svg>
  );
}
