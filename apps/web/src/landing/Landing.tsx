import Lenis from 'lenis';
import { useEffect } from 'react';

import { Both } from './Both';
import { Close, Footer } from './Close';
import { Counter } from './Counter';
import { Hero } from './Hero';
import { How } from './How';
import { KeysSection } from './KeysSection';
import './landing.css';
import { Nav } from './Nav';
import { Read } from './Read';
import { Route } from './Route';
import { Safe } from './Safe';
import { TabSection } from './TabSection';
import { Wallets } from './Wallets';
import { Who } from './Who';

export default function Landing() {
  useEffect(() => {
    document.title = 'Leyden: pay a Lightning code with Stellar dollars';
    // The page is drawn after it was loaded, so the browser itself has found no such place yet.
    if (/^#[a-z]+$/.test(location.hash)) requestAnimationFrame(() => document.querySelector(location.hash)?.scrollIntoView());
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
        <Counter />
        <How />
        <Read />
        <TabSection />
        <KeysSection />
        <Who />
        <Both />
        <Safe />
        <Wallets />
        <Close />
      </main>
      <Footer />
    </div>
  );
}
