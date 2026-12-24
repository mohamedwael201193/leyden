import { useEffect, useState } from 'react';

import { nowSeconds } from '../../lib/clock';

export function useNow(every = 250) {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const t = setInterval(() => setNow(nowSeconds()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

/** A countdown to a real deadline. */
export function Ring({ until, total, label, size = 76 }: { until: number; total: number; label: string; size?: number }) {
  const left = Math.max(0, until - useNow());
  const m = Math.floor(left / 60);
  const s = Math.floor(left % 60);
  return (
    <span className="count" style={{ width: size, height: size }} role="timer" aria-label={`${label}: ${m} minutes ${s} seconds`}>
      <svg viewBox="0 0 76 76" aria-hidden>
        <circle cx="38" cy="38" r="33" />
        <circle cx="38" cy="38" r="33" className="is-left" pathLength={1} strokeDasharray="1 1" strokeDashoffset={1 - left / total} />
      </svg>
      <b className="num">
        {m}:{String(s).padStart(2, '0')}
      </b>
    </span>
  );
}
