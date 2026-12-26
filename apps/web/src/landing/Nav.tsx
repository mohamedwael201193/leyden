import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Logo } from '../ui/Logo';

const LINKS: [string, string][] = [
  ['How it works', '#how'],
  ['The bill', '#read'],
  ['Who it is for', '#who'],
  ['Get paid', '#receive'],
  ['If it fails', '#safe'],
  ['The receipt', '#receipt'],
  ['For wallets', '#wallets'],
];

export function Nav() {
  const { scrollY } = useScroll();
  const [pill, setPill] = useState(false);
  const [open, setOpen] = useState(false);
  useMotionValueEvent(scrollY, 'change', (y) => setPill(y > 40));
  useEffect(() => {
    document.documentElement.style.overflow = open ? 'clip' : '';
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('keydown', esc);
    return () => {
      document.documentElement.style.overflow = '';
      removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <>
      <a className="skip" href="#main">
        Skip to the page
      </a>
      <header className={`nav ${pill ? 'is-pill' : ''}`}>
        <div className="nav__in">
          <a href="#top" className="nav__brand" aria-label="Leyden, back to the top">
            <Logo />
          </a>
          <nav aria-label="Sections">
            {LINKS.map(([label, href]) => (
              <a key={href} href={href}>
                {label}
              </a>
            ))}
          </nav>
          <div className="nav__end">
            <span className="nav__net">Test network</span>
            <Link className="btn btn--sm" to="/app">
              Open Leyden
            </Link>
            <button type="button" className="nav__menu" aria-expanded={open} aria-label={open ? 'Close the menu' : 'Open the menu'} onClick={() => setOpen(!open)}>
              <i />
              <i />
            </button>
          </div>
        </div>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div className="sheet" initial={{ clipPath: 'circle(0% at 92% 5%)' }} animate={{ clipPath: 'circle(150% at 92% 5%)' }} exit={{ clipPath: 'circle(0% at 92% 5%)' }} transition={{ duration: 0.5, ease: [0.65, 0, 0.35, 1] }}>
            {LINKS.map(([label, href]) => (
              <a key={href} href={href} onClick={() => setOpen(false)}>
                {label}
              </a>
            ))}
            <Link to="/app">Open Leyden</Link>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
