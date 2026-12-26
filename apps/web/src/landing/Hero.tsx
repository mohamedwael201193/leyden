import { useReducedMotion } from 'framer-motion';
import { Fingerprint } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Dollars } from '../jar/dollars';
import type { JarScene } from '../jar/scene';
import { hasReal } from '../lib/config';
import { Rise } from '../ui/Rise';
import { LiveProof } from './LiveProof';

/** The code on the card machine is real: it opens the demo shop on this site. */
function realCode(url: string) {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'M' });
  return Array.from({ length: modules.size }, (_, r) => Array.from({ length: modules.size }, (_, c) => !!modules.get(r, c)));
}

/** What the moving picture is made of. On the first page it is on its way before React has drawn anything. */
const parts = () => Promise.all([import('../jar/scene'), Dollars.load()]);
const early = location.pathname === '/' ? parts() : null;
early?.catch(() => undefined);

export function Hero() {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);
  const still = useReducedMotion();

  useEffect(() => {
    if (!host.current || !canvas.current) return;
    let scene: JarScene | undefined;
    let gone = false;
    const begin = async () => {
      try {
        const mark = new Image(560, 560);
        mark.src = '/logos/usdc.svg';
        const [[{ JarScene: Scene }, dollars]] = await Promise.all([early ?? parts(), mark.decode(), document.fonts.load('800 100px "Bricolage Grotesque Variable"')]);
        if (gone || !host.current || !canvas.current) return;
        scene = new Scene(host.current, canvas.current, { ground: '#ffd21f', code: realCode(`${location.origin}/app/shop?till=demo`), price: '$4.00', mark, dollars, still: !!still });
        scene.start();
        setLive(true);
      } catch {
        // No WebGL: the drawn picture stays, and the page loses nothing.
      }
    };
    void begin();
    return () => {
      gone = true;
      scene?.destroy();
    };
  }, [still]);

  return (
    <section className="hero" id="top" aria-labelledby="hero-title">
      <div className="hero__scene" ref={host}>
        <picture className={live ? 'is-gone' : ''}>
          <source media="(max-width: 1000px)" srcSet="/hero-phone.webp" />
          <img src="/hero-wide.webp" alt="" width="1254" height="1350" />
        </picture>
        <canvas ref={canvas} className={live ? 'is-live' : ''} role="img" aria-label="A glass jar of blue dollars sends a spark to a shop's card machine, and the machine turns green" />
      </div>
      <div className="wrap hero__copy">
        <div id="hero-title">
          <Rise as="h1" now text="Pay a Lightning code with Stellar dollars." />
        </div>
        <p>The shop gets bitcoin, you spend dollars. A contract holds your money until the shop&rsquo;s own receipt proves that it was paid.</p>
        <div className="hero__doors">
          <Link className="btn" to="/app?start=guest">
            Try it, no wallet
          </Link>
          <Link className="btn btn--line" to="/app">
            <Fingerprint size={22} aria-hidden /> Sign in
          </Link>
        </div>
        <p className="hero__net">
          On the Stellar and Bitcoin test networks today. Nothing here costs real money.
          {hasReal && (
            <>
              {' '}
              <Link className="link" to="/app/real">
                Except this: real bitcoin, on us
              </Link>
            </>
          )}
        </p>
        <LiveProof />
      </div>
    </section>
  );
}
