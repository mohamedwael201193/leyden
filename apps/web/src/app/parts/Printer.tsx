import { motion, useReducedMotion } from 'framer-motion';
import { Fragment, type ReactNode } from 'react';

/** The receipt feeds out line by line, the way a till prints. Every value on it is real. */
export function Printer({ heading, sub, lines, stamp, children }: { heading: string; sub: string; lines: [string, ReactNode][]; stamp: string; children?: ReactNode }) {
  const still = useReducedMotion();
  const feed = ['-102%', '-84%', '-84%', '-66%', '-66%', '-48%', '-48%', '-30%', '-30%', '-12%', '-12%', '0%'];
  return (
    <div className="printer">
      <div className="printer__body" aria-hidden>
        <span className="printer__light" />
        <span className="printer__name">Leyden</span>
        <span className="printer__slot" />
      </div>
      <div className="printer__window">
        <motion.div className="paper" initial={still ? false : { y: '-102%' }} animate={{ y: still ? '0%' : feed }} transition={{ duration: still ? 0 : 2.1, ease: 'easeInOut' }}>
          <p className="paper__head">
            {heading.split(/(?=[@.])/).map((part, i) => (
              <Fragment key={i}>
                {i > 0 && <wbr />}
                {part}
              </Fragment>
            ))}
          </p>
          <p className="paper__sub">{sub}</p>
          <dl>
            {lines.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <motion.span className="stamp" initial={still ? false : { scale: 1.8, opacity: 0, rotate: -16 }} animate={{ scale: 1, opacity: 1, rotate: -7 }} transition={{ delay: still ? 0 : 2.2, type: 'spring', stiffness: 420, damping: 22 }}>
            {stamp}
          </motion.span>
        </motion.div>
      </div>
      {children && <div className="printer__next">{children}</div>}
    </div>
  );
}
