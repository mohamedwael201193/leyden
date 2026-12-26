import { motion, useReducedMotion } from 'framer-motion';

import { Count } from '../ui/Count';
import './slate.css';

/** Chalk lines are never quite straight. The same mark always leans the same way. */
const lean = (i: number, n = 1) => (((i * 7919 + n * 104729) % 97) / 97 - 0.5) * 3.4;

/** Marks in groups of five, the way a bar keeps count. */
function Tally({ count }: { count: number }) {
  const still = useReducedMotion();
  const PER_ROW = 9;
  const groups = Math.max(1, Math.ceil(count / 5));
  const rows = Math.max(2, Math.ceil(groups / PER_ROW));
  return (
    <svg className="tally" viewBox={`0 0 ${PER_ROW * 46} ${rows * 42}`} role="img" aria-label={`${count} ${count === 1 ? 'purchase' : 'purchases'}`}>
      {Array.from({ length: count }, (_, i) => {
        const [g, k] = [Math.floor(i / 5), i % 5];
        const [x, y] = [(g % PER_ROW) * 46 + 5, Math.floor(g / PER_ROW) * 42 + 5];
        const d = k < 4 ? `M${x + k * 8 + lean(i)} ${y + lean(i, 2) / 2}L${x + k * 8 + lean(i, 3)} ${y + 29 + lean(i, 4) / 2}` : `M${x - 5} ${y + 24 + lean(i)}L${x + 30} ${y + 4 + lean(i, 5)}`;
        return <motion.path key={i} d={d} initial={still ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.22 }} />;
      })}
    </svg>
  );
}

/** The slate of a bar: what is left, and one mark for everything that was bought. */
export function Slate({ left, of, count, last }: { left: bigint; of: bigint; count: number; last: number | null }) {
  return (
    <div className="slate">
      <p className="slate__left">
        <b>
          <Count to={Number(left) / 1e7} format={(n) => `$${n.toFixed(4)}`} />
        </b>
        <span>left of ${(Number(of) / 1e7).toFixed(0)}</span>
      </p>
      <Tally count={count} />
      <dl>
        <div>
          <dt>Bought</dt>
          <dd className="num">{count}</dd>
        </div>
        <div>
          <dt>Last one took</dt>
          <dd className="num">{last === null ? 'nothing yet' : `${last.toFixed(1)} s`}</dd>
        </div>
        <div>
          <dt>Transactions</dt>
          <dd className="num">1</dd>
        </div>
      </dl>
    </div>
  );
}
