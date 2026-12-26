import { motion, useReducedMotion } from 'framer-motion';
import type { ReactNode } from 'react';

import { Address } from './Note';
import { QrCode } from './Qr';

/** The receipt feeds out line by line, the way a till prints. Every value on it is real, and `link` is where it can be read again. */
export function Printer({ heading, sub, lines, stamp, link, children }: { heading: string; sub: string; lines: [string, ReactNode][]; stamp: string; link?: { url: string; label: string }; children?: ReactNode }) {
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
            <Address text={heading} />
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
          <div className="paper__end">
            {link && <QrCode text={link.url} exact label={link.label} className="paper__qr" />}
            <motion.span className="stamp" initial={still ? false : { scale: 1.8, opacity: 0, rotate: -16 }} animate={{ scale: 1, opacity: 1, rotate: -7 }} transition={{ delay: still ? 0 : 2.2, type: 'spring', stiffness: 420, damping: 22 }}>
              {stamp}
            </motion.span>
          </div>
        </motion.div>
      </div>
      {children && <div className="printer__next">{children}</div>}
    </div>
  );
}
