import { memo, useEffect, useState } from 'react';

import { nowSeconds } from '../../lib/clock';

export function useNow(every = 250) {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const t = setInterval(() => setNow(nowSeconds()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

const MARKS = 60;
/** Sixty hairlines, like the dial of a timer. They go out one by one. */
const Dial = memo(function Dial({ lit }: { lit: number }) {
  return (
    <svg viewBox="0 0 88 88" aria-hidden>
      {Array.from({ length: MARKS }, (_, i) => (
        <path key={i} className={i < lit ? 'is-left' : ''} d={i % 5 ? 'M44 3.5V10' : 'M44 1.5V12'} transform={`rotate(${(i * 360) / MARKS} 44 44)`} />
      ))}
    </svg>
  );
});

/** A countdown to a real deadline. */
export function Ring({ until, total, label, size = 88 }: { until: number; total: number; label: string; size?: number }) {
  const left = Math.max(0, until - useNow());
  const m = Math.floor(left / 60);
  const s = Math.floor(left % 60);
  return (
    <span className={`count ${left <= Math.min(15, total / 5) ? 'is-late' : ''}`} style={{ width: size, height: size }} role="timer" aria-label={`${label}: ${m} minutes ${s} seconds`}>
      <Dial lit={Math.min(MARKS, Math.ceil((left / total) * MARKS))} />
      <b className="num">
        {m}:{String(s).padStart(2, '0')}
      </b>
    </span>
  );
}
