import { motion, useReducedMotion } from 'framer-motion';

import './two-keys.css';

/** The door of a safe-deposit box: it only opens when two different keys turn together. */
export function TwoKeys({ second, busy = false }: { second: boolean; busy?: boolean }) {
  const still = useReducedMotion();
  const turn = still ? { duration: 0 } : { type: 'spring' as const, stiffness: 120, damping: 14 };
  return (
    <svg className={`two-keys ${busy ? 'is-busy' : ''}`} viewBox="0 0 460 262" role="img" aria-label={second ? 'A safe-deposit box with both of its keys in place' : 'A safe-deposit box with one key in place and one keyhole empty'}>
      <rect className="two-keys__wall" x="6" y="6" width="448" height="250" rx="22" />
      <rect className="two-keys__door" x="30" y="28" width="400" height="206" rx="14" />
      {[
        [46, 44],
        [414, 44],
        [46, 218],
        [414, 218],
      ].map(([x, y]) => (
        <circle key={`${x}${y}`} className="two-keys__bolt" cx={x} cy={y} r="5" />
      ))}
      <rect className="two-keys__plate" x="188" y="44" width="84" height="30" rx="6" />
      <text className="two-keys__number" x="230" y="65">
        1745
      </text>
      {[
        { x: 130, on: true, name: 'Your fingerprint', sort: 'P-256, 64 bytes', gold: false },
        { x: 330, on: second, name: 'Quantum-safe', sort: 'ML-DSA-65, 5,261 bytes', gold: true },
      ].map((k) => (
        <g key={k.x}>
          <circle className="two-keys__lock" cx={k.x} cy="122" r="32" />
          <path className="two-keys__hole" d={`M${k.x} 112a7 7 0 0 1 4 12.6l3.4 11.4h-14.8l3.4-11.4A7 7 0 0 1 ${k.x} 112z`} />
          <motion.g
            className={k.gold ? 'two-keys__key is-gold' : 'two-keys__key'}
            style={{ transformOrigin: `${k.x}px 122px` }}
            initial={false}
            animate={k.on ? { opacity: 1, rotate: 0, scale: 1 } : { opacity: 0, rotate: -80, scale: 1.25 }}
            transition={turn}
          >
            <g transform={`translate(${k.x} 122) rotate(-42)`}>
              <path d="M-4 -5H40v12h-7v7h-6v-7h-6v7h-7v-7H-4z" />
              <circle cx="-14" cy="0" r="17" />
              <circle className="two-keys__eye" cx="-17" cy="0" r="6.5" />
            </g>
          </motion.g>
          <text x={k.x} y="180">
            {k.name}
          </text>
          <text className="is-soft" x={k.x} y="202">
            {k.sort}
          </text>
        </g>
      ))}
    </svg>
  );
}
