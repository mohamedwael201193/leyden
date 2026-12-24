import { motion, useScroll, useTransform } from 'framer-motion';
import { useRef } from 'react';
import { Link } from 'react-router-dom';

import { config, contractLink } from '../lib/config';
import { Logo } from '../ui/Logo';
import { Rise } from '../ui/Rise';

export function Close() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start 0.15'] });
  const clipPath = useTransform(scrollYProgress, (p) => `inset(0 ${(1 - p) * 7}% 0 ${(1 - p) * 7}% round ${(1 - p) * 44}px)`);
  return (
    <section className="close" ref={ref}>
      <motion.div className="close__card" style={{ clipPath }}>
        <img src="/photos/espresso.webp" alt="" loading="lazy" />
        <div className="wrap">
          <Rise text="Got a code? Pay it." />
          <Link className="btn" to="/app">
            Open Leyden
          </Link>
        </div>
      </motion.div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="foot" data-dark>
      <div className="wrap foot__grid">
        <div>
          <Logo size={40} />
          <p>In 1745 people learned to hold lightning in a jar. This one holds dollars until lightning strikes.</p>
        </div>
        <nav aria-label="Product">
          <Link to="/app">Pay a code</Link>
          <Link to="/app/shop">Open a shop screen</Link>
          <Link to="/app/provider">Provider, live</Link>
        </nav>
        <nav aria-label="Proof">
          <Link to="/proof">Check it yourself</Link>
          <a href={contractLink} target="_blank" rel="noreferrer">
            The jar on Stellar
          </a>
          <a href={config.repo} target="_blank" rel="noreferrer">
            Source code
          </a>
        </nav>
      </div>
      <div className="wrap foot__small">
        <span>Runs on the Stellar and Bitcoin test networks. Test dollars have no value.</span>
        <span>
          Photographs by{' '}
          <a href="https://commons.wikimedia.org/wiki/File:Serving_coffee_in_a_cafe_during_the_morning_hours_with_a_waiter_carrying_a_tray_of_drinks_for_customers.jpg" target="_blank" rel="noreferrer">
            Shixart1985, CC BY 2.0
          </a>{' '}
          and{' '}
          <a href="https://commons.wikimedia.org/wiki/File:Double_ristretto_naked_portafilter.jpg" target="_blank" rel="noreferrer">
            Takeaway, CC BY-SA 3.0
          </a>
        </span>
      </div>
    </footer>
  );
}
