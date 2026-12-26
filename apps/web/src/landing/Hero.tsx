import { useReducedMotion } from 'framer-motion';
import { Fingerprint } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { Dollars } from '../jar/dollars';
import type { JarScene } from '../jar/scene';
import type { Beat } from '../jar/story';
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

/** What the picture is showing right now, in words. Three beats, and then the next payment. */
const BEATS = ['Dollars locked on Stellar', 'A provider pays the shop', 'Its receipt opens the lock'];

export function Hero() {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);
  const [beat, setBeat] = useState<Beat | null>(null);
  const still = useReducedMotion();

  useEffect(() => {
    if (!host.current || !canvas.current) return;
    let scene: JarScene | undefined;
    let gone = false;
    const begin = async () => {
      try {
        const [mark, sign, bitcoin] = ['usdc', 'stellar', 'btc'].map((name) => {
          const image = new Image(560, 560);
          image.src = `/logos/${name}.svg`;
          return image;
        }) as [HTMLImageElement, HTMLImageElement, HTMLImageElement];
        const [[{ JarScene: Scene }, dollars]] = await Promise.all([early ?? parts(), mark.decode(), sign.decode(), bitcoin.decode(), document.fonts.load('800 100px "Bricolage Grotesque Variable"')]);
        if (gone || !host.current || !canvas.current) return;
        scene = new Scene(host.current, canvas.current, { ground: '#ffd21f', code: realCode(`${location.origin}/app/shop?till=demo`), price: '$4.00', mark, sign, bitcoin, dollars, still: !!still, onBeat: setBeat });
        await scene.ready();
        if (gone) return;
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
          <img src="/hero-wide.webp" alt="" width="1155" height="1350" />
        </picture>
        <canvas ref={canvas} className={live ? 'is-live' : ''} role="img" aria-label="A glass jar of dollars under a lock with Stellar's sign. A spark reaches a shop's card machine, which says paid in bitcoin and prints a receipt. The receipt opens the lock, and four dollars leave the jar" />
        <ol className="beats" aria-hidden>
          {BEATS.map((text, i) => (
            <li key={text} className={i === (beat ?? 0) ? 'is-on' : ''}>
              <b className="num">{i + 1}</b>
              <span>{text}</span>
            </li>
          ))}
        </ol>
      </div>
      <div className="wrap hero__copy">
        <div id="hero-title">
          <Rise as="h1" now text={'The shop wants bitcoin.\nYou have dollars.'} />
        </div>
        <p>Scan its bitcoin Lightning code and pay with USDC on Stellar. A contract holds your dollars until the shop&rsquo;s own receipt proves that it was paid.</p>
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
