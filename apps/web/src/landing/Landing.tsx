import Lenis from 'lenis';
import { useEffect } from 'react';

import { Both } from './Both';
import { Close, Footer } from './Close';
import { Counter } from './Counter';
import { Hero } from './Hero';
import { How } from './How';
import './landing.css';
import { Nav } from './Nav';
import { Read } from './Read';
import { Receipt } from './Receipt';
import { Route } from './Route';
import { Safe } from './Safe';
import { Wallets } from './Wallets';
import { Who } from './Who';

export default function Landing() {
  useEffect(() => {
    document.title = 'Leyden: pay any Lightning code with Stellar dollars';
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('nolenis')) return;
    const lenis = new Lenis({ lerp: 0.11, anchors: { offset: -20 } });
    let raf = 0;
    const loop = (t: number) => {
      lenis.raf(t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
    };
  }, []);
  return (
    <div className="landing">
      <Nav />
      <main id="main">
        <Hero />
        <Route />
        <How />
        <Read />
        <Counter />
        <Who />
        <Both />
        <Safe />
        <Receipt />
        <Wallets />
        <Close />
      </main>
      <Footer />
    </div>
  );
}
