import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, Fingerprint, WalletCards, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Dollars } from '../../jar/dollars';
import type { Door, Spots, WelcomeScene } from '../../jar/welcome';
import { dollars, short } from '../../lib/format';
import { loadKit, passkeysWork, prepareHelpers } from '../../lib/passkey';
import { Logo } from '../../ui/Logo';
import { GUEST, ORDER, Pick, STEPS, useDoor, useGuestStart } from '../parts/SignIn';
import { Stages } from '../parts/Stages';
import { useWallet } from '../wallet';
import './welcome.css';

/** The picture and what it shows: nothing moves in it that has not happened. */
function useScene(press: () => void) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<WelcomeScene | null>(null);
  const [spots, setSpots] = useState<Spots | null>(null);
  const still = !!useReducedMotion();
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    let made: WelcomeScene | undefined;
    let gone = false;
    void (async () => {
      try {
        const mark = new Image(560, 560);
        mark.src = '/logos/usdc.svg';
        const [{ WelcomeScene: Scene }, falling] = await Promise.all([import('../../jar/welcome'), Dollars.load(), mark.decode(), document.fonts.load('800 100px "Bricolage Grotesque Variable"')]);
        if (gone || !host.current || !canvas.current) return;
        made = new Scene(host.current, canvas.current, { mark, dollars: falling, still, onPress: () => latest.current(), onSpots: setSpots });
        await made.ready();
        if (gone) return;
        made.start();
        setScene(made);
      } catch {
        // No WebGL: the page works without its picture.
      }
    })();
    return () => {
      gone = true;
      made?.destroy();
    };
  }, [still]);
  return { host, canvas, scene, spots, still };
}

/** The first page of somebody without a wallet. Three doors, and one jar that waits for them. */
export function Welcome({ onStay, onIn }: { /** Keeps this page open while the last picture plays. */ onStay: () => void; onIn: () => void }) {
  const wallet = useWallet();
  const { problem, go } = useDoor();
  const [params] = useSearchParams();
  const [picking, setPicking] = useState(false);
  const can = passkeysWork();
  const { address, step, busy, kind } = wallet;
  const guest = !!busy && GUEST.includes(busy);
  const working = !!address || !!step || !!busy;
  const touch = useCallback(go(wallet.makePasskey), [wallet.makePasskey]);
  const { host, canvas, scene, spots, still } = useScene(() => {
    if (!working && !picking) void (can ? touch() : go(wallet.makeTest)());
  });
  useGuestStart(go(wallet.makeTest));
  useEffect(onStay, []);
  useEffect(() => {
    // The fingerprint prompt must open right after the press, so its code has to be here before.
    if (can) void loadKit();
  }, [can]);

  const at = step ? ORDER.indexOf(step) : -1;
  const falls = step === 'dollars' || step === 'ready' || busy === GUEST[1];
  useEffect(() => {
    if (!scene) return;
    scene.bare(guest || kind === 'test');
    if (address) scene.shut(short(address, 4, 4));
    else if (step === 'ready') scene.shut('Yours');
    else {
      scene.progress(step ? at * 2 : guest ? GUEST.indexOf(busy) * 3 + 1 : 0, step === 'touch');
      if (falls) scene.drop();
      else if (!step && !busy) scene.hold();
    }
  }, [scene, address, step, busy, kind]);

  useEffect(() => {
    if (!address) return;
    // A wallet of one's own was there before. Nothing has to be shown.
    const t = setTimeout(onIn, kind === 'own' || !scene ? 0 : still ? 900 : kind === 'passkey' ? 1300 : 2300);
    return () => clearTimeout(t);
  }, [address, kind]);

  // The test network needs a few seconds to make the accounts behind a new one, so it starts when somebody comes near.
  const near = () => void (can && prepareHelpers());
  const look = (door: Door) => ({ onPointerEnter: () => scene?.look(door), onPointerLeave: () => scene?.look(null), onFocus: () => scene?.look(door), onBlur: () => scene?.look(null) });
  const code = params.get('code');
  const amount = params.get('amount');
  const next = code ? `Then you pay ${code.length > 40 ? short(code, 10, 6) : code}${amount ? `, $${amount}` : ''}` : params.get('try') === 'refund' ? 'Then you try the refund' : null;
  const money = wallet.balance?.usdc;
  return (
    <div className="welcome">
      <header className="welcome__top">
        <Link to="/" aria-label="Leyden, back to the site">
          <Logo />
        </Link>
        <p>Test network</p>
      </header>
      <div className="welcome__stage" ref={host}>
        {/* It is there at once, and it stays when this computer cannot draw the moving one. */}
        <img className={scene ? 'is-gone' : ''} src="/welcome.webp" alt="" width="2000" height="620" />
        <canvas ref={canvas} className={scene ? 'is-live' : ''} aria-hidden />
        {scene && spots && !working && !picking && <Notes spots={spots} />}
      </div>
      <main className="welcome__do" id="work" aria-live="polite">
        <motion.div key={address ? 'in' : working ? 'work' : picking ? 'pick' : 'doors'} initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}>
          {address ? (
            <>
              <h1>{money ? `${dollars(BigInt(Math.round(money * 1e7)))} is yours` : 'It is yours'}</h1>
              <p>Test dollars, in an account of your own on Stellar.</p>
            </>
          ) : step ? (
            <>
              <h1>{step === 'touch' ? 'Touch the sensor or look at the camera' : step === 'ready' ? 'It is yours' : STEPS[at]!.name}</h1>
              <Stages names={STEPS.map((s) => s.name)} at={at} />
            </>
          ) : busy ? (
            <>
              <h1>{guest ? 'Your test wallet is on its way' : busy}</h1>
              {guest ? (
                <Stages names={GUEST} at={GUEST.indexOf(busy)} />
              ) : (
                busy.startsWith('Waiting for ') && (
                  <>
                    <p>Approve the connection in its window. If no window opened, press the wallet&rsquo;s icon in your browser&rsquo;s toolbar and unlock it.</p>
                    <button type="button" className="btn btn--line" onClick={wallet.stopWaiting}>
                      Choose another way
                    </button>
                  </>
                )
              )}
            </>
          ) : picking ? (
            <div className="welcome__pick doors">
              <Pick onPick={(w) => void go(() => wallet.connect(w))()} onBack={() => setPicking(false)} />
            </div>
          ) : (
            <div onPointerEnter={near} onFocus={near}>
              <h1>One touch, and it is yours</h1>
              <p>An account on Stellar with free test dollars in it. No app, no password, no seed phrase.</p>
              {next && <p className="welcome__next">{next}</p>}
              <div className="welcome__doors">
                {can && (
                  <button type="button" className="btn" onClick={touch} {...look('finger')}>
                    <Fingerprint size={24} aria-hidden /> Use your fingerprint or face
                  </button>
                )}
                <button type="button" className={can ? 'btn btn--line' : 'btn'} onClick={go(wallet.makeTest)} {...look('try')}>
                  <Zap size={21} aria-hidden /> Just try it
                </button>
                <button type="button" className="btn btn--line" onClick={() => setPicking(true)} {...look('own')}>
                  <WalletCards size={21} aria-hidden /> My own wallet
                </button>
              </div>
              {can && (
                <button type="button" className="doors__back" onClick={go(wallet.findPasskey)}>
                  I already have a Leyden passkey <ArrowRight size={17} aria-hidden />
                </button>
              )}
            </div>
          )}
          {problem && (
            <p className="problem" role="alert">
              {problem}
            </p>
          )}
        </motion.div>
      </main>
    </div>
  );
}

/** What the parts of the jar are, on wide screens. The lines end at the things themselves. */
function Notes({ spots }: { spots: Spots }) {
  const notes = [
    { at: spots.dollars, side: 'left', name: 'Free test dollars', text: 'Circle’s test USDC, swapped on Stellar’s own exchange while you watch.' },
    { at: spots.finger, side: 'left', name: 'Your finger is the key', text: 'It never leaves your device. Leyden only sees a signature.' },
    { at: spots.second, side: 'right', name: 'A second lock, whenever you want it', text: 'Of a kind that a quantum computer does not break. The same touch opens both.' },
  ] as const;
  return (
    <ul className="notes">
      {notes.map(({ at, side, name, text }, i) => (
        <motion.li key={name} className={`is-${side}`} style={{ top: at.y, [side === 'left' ? 'right' : 'left']: side === 'left' ? `calc(100% - ${at.x}px)` : at.x }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 + i * 0.15, duration: 0.5 }}>
          <b>{name}</b>
          <span>{text}</span>
        </motion.li>
      ))}
    </ul>
  );
}
