import { animate, useInView, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';

/** Counts up once to a real number and follows it when it changes. */
export function Count({ to, format }: { to: number; format: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true, amount: 0.5 });
  const still = useReducedMotion();
  const [value, setValue] = useState(to);
  const from = useRef(0);
  useEffect(() => {
    if (!seen || still) {
      setValue(to);
      return;
    }
    const run = animate(from.current, to, { duration: 1.3, ease: [0.16, 1, 0.3, 1], onUpdate: setValue });
    from.current = to;
    return () => run.stop();
  }, [seen, still, to]);
  return (
    <span ref={ref} className="num">
      {format(value)}
    </span>
  );
}
