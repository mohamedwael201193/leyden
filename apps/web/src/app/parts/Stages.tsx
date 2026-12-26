import { Check, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/**
 * What happens right now, as posts on one wire: done, now, still to come. With `since` (milliseconds) every finished
 * post keeps the time at which this browser saw it finish.
 */
export function Stages({ names, at, since = 0 }: { names: string[]; at: number; since?: number }) {
  const [seen, setSeen] = useState<Record<number, number>>({});
  const last = useRef(at);
  useEffect(() => {
    const from = last.current;
    last.current = at;
    // Two answers can come at once. Then only the last one was really seen to finish.
    if (since > 0 && at > from) setSeen((s) => ({ ...s, [at - 1]: (Date.now() - since) / 1000 }));
  }, [at, since]);
  return (
    <ol className="stages">
      {names.map((name, i) => (
        <li key={name} className={i < at ? 'is-done' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
          <span aria-hidden>{i < at ? <Check size={18} strokeWidth={3.2} /> : i === at ? <Zap size={17} fill="currentColor" strokeWidth={0} /> : null}</span>
          {name}
          {seen[i] !== undefined && <em className="num">{seen[i].toFixed(1)} s</em>}
        </li>
      ))}
    </ol>
  );
}
