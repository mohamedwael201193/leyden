import { motion, useReducedMotion } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Lifts its content in once. A timer shows it anyway, so nothing can stay hidden. */
export function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const still = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const see = new IntersectionObserver(([e]) => e?.isIntersecting && setOn(true), { threshold: 0.15 });
    see.observe(el);
    const late = setTimeout(() => setOn(true), 2600);
    return () => {
      see.disconnect();
      clearTimeout(late);
    };
  }, []);
  return (
    <motion.div ref={ref} className={className} initial={still ? false : { opacity: 0, y: 22 }} animate={on || still ? { opacity: 1, y: 0 } : undefined} transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1], delay }}>
      {children}
    </motion.div>
  );
}
