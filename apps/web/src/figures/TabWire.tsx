import { useReducedMotion } from 'framer-motion';

import './slate.css';

const FLASHES = 9;

/** Opening and closing are posts on Stellar. Everything between them is lightning, and leaves no trace there. */
export function TabWire() {
  const still = useReducedMotion();
  return (
    <figure className={`tab-wire ${still ? 'is-still' : ''}`}>
      <svg viewBox="0 0 520 188" role="img" aria-label="One transaction opens the tab, many Lightning payments follow without any, and one transaction settles it">
        <path className="tab-wire__line" d="M58 84H462" />
        {Array.from({ length: FLASHES }, (_, i) => (
          <path key={i} className="tab-wire__flash" style={{ animationDelay: `${i * 0.2}s` }} transform={`translate(${108 + i * 36} 60)`} d="M10 0L0 26h8L5 48L20 18h-9z" />
        ))}
        {[58, 462].map((x) => (
          <g key={x}>
            <circle className="tab-wire__post" cx={x} cy="84" r="34" />
            <path className="tab-wire__jar" transform={`translate(${x - 13} 64)`} d="M4 6h18M7 6v-3h12v3M5 6v24a5 5 0 0 0 5 5h6a5 5 0 0 0 5-5V6" />
          </g>
        ))}
        <text x="58" y="146">
          Open
        </text>
        <text x="58" y="170" className="is-soft">
          1 transaction
        </text>
        <text x="260" y="146">
          Buy, as often as you like
        </text>
        <text x="260" y="170" className="is-soft">
          none, 0.6 s each
        </text>
        <text x="462" y="146">
          Settle
        </text>
        <text x="462" y="170" className="is-soft">
          1 transaction
        </text>
      </svg>
    </figure>
  );
}
