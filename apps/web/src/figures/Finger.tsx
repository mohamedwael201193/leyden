import { motion, useReducedMotion } from 'framer-motion';

import './finger.css';

/** Tails of the ridges, left and right. Uneven on purpose, as on a real finger. */
const RIDGES: [number, number, number][] = [
  [21, 34, 58],
  [31, 62, 40],
  [41, 44, 70],
  [51, 66, 48],
  [61, 40, 54],
  [71, 28, 18],
];
const ridge = ([r, left, right]: [number, number, number]) => `M${80 - r} ${82 + left}V82a${r} ${r} 0 0 1 ${r * 2} 0v${right}`;

export type FingerState = 'rest' | 'touch' | 'fill' | 'done';

/** A fingerprint whose ridges close around a spark. Each filled ridge is work that is really done. */
export function Finger({ state, filled = 0, label }: { state: FingerState; filled?: number; label?: string }) {
  const still = useReducedMotion();
  return (
    <svg className={`finger is-${state}`} viewBox="0 0 160 166" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path className="finger__spark" d="M85 58 69 92h11l-6 30 21-40H83z" />
      {RIDGES.map((r, i) => (
        <g key={r[0]}>
          <path className="finger__ridge" d={ridge(r)} />
          <motion.path
            className="finger__ink"
            d={ridge(r)}
            initial={false}
            animate={{ pathLength: i < filled || state === 'done' ? 1 : 0, opacity: i < filled || state === 'done' ? 1 : 0 }}
            transition={still ? { duration: 0 } : { duration: 0.7, delay: (i % 3) * 0.16, ease: [0.16, 1, 0.3, 1] }}
          />
          {state === 'touch' && !still && <path className="finger__wave" d={ridge(r)} style={{ animationDelay: `${i * 0.13}s` }} />}
        </g>
      ))}
    </svg>
  );
}
