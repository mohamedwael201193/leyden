import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, ArrowUpRight, FlaskConical, KeyRound, Lock, WalletCards, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Finger } from '../../figures/Finger';
import { loadKit, passkeysWork, prepareHelpers, type Step } from '../../lib/passkey';
import { useWallet, walletChoices, type Choice } from '../wallet';
import { Note } from './Note';
import { Stages } from './Stages';

export const STEPS: { at: Step; name: string }[] = [
  { at: 'touch', name: 'Your device checks that it is you' },
  { at: 'open', name: 'Your account opens on Stellar' },
  { at: 'dollars', name: 'Test dollars move in' },
];
/** What the guest's wallet says while it is made. */
export const GUEST = ['Opening an account', 'Getting test dollars'];
export const ORDER: Step[] = ['touch', 'open', 'dollars', 'ready'];

const words = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message) || 'That did not work. Please try again.';

/** Runs one way in and keeps its problem in plain words. */
export function useDoor() {
  const [problem, setProblem] = useState<string | null>(null);
  const go = (job: () => Promise<void>) => async () => {
    setProblem(null);
    try {
      await job();
    } catch (e) {
      setProblem(words(e));
    }
  };
  return { problem, go };
}

/** "Try it, no wallet" on the landing page means exactly that: no second question. */
export function useGuestStart(start: () => Promise<void>) {
  const [params, setParams] = useSearchParams();
  const started = useRef(false);
  useEffect(() => {
    if (params.get('start') !== 'guest' || started.current) return;
    started.current = true;
    setParams((p) => {
      p.delete('start');
      return p;
    }, { replace: true });
    void start();
  }, [params]);
}

/** Three ways in. The first gives a real account of one's own, the second costs nothing, the third brings a wallet. */
export function WalletStep() {
  const wallet = useWallet();
  const { problem, go } = useDoor();
  const [picking, setPicking] = useState(false);
  const can = passkeysWork();
  useEffect(() => {
    // The fingerprint prompt must open right after the press, so its code has to be here before.
    if (can) void loadKit();
  }, [can]);
  const { busy } = wallet;
  useGuestStart(go(wallet.makeTest));

  if (wallet.step) return <Opening step={wallet.step} />;
  if (busy) {
    const guest = GUEST.includes(busy);
    const theirs = busy.startsWith('Waiting for ');
    return (
      <div className="doors" role="status">
        <h2>{guest ? 'Your test wallet is on its way' : busy}</h2>
        <Stages names={guest ? GUEST : [busy]} at={guest ? GUEST.indexOf(busy) : 0} />
        {guest && (
          <Note icon={FlaskConical} name="Test network.">
            A real account on Stellar&rsquo;s test network, with Circle&rsquo;s test USDC. It takes about eight seconds.
          </Note>
        )}
        {theirs && (
          <>
            <p>Approve the connection in its window. If no window opened, press the wallet&rsquo;s icon in your browser&rsquo;s toolbar and unlock it.</p>
            <button type="button" className="btn btn--line" onClick={wallet.stopWaiting}>
              Choose another way
            </button>
          </>
        )}
      </div>
    );
  }
  if (picking) {
    return (
      <div className="doors">
        <Pick onPick={(w) => void go(() => wallet.connect(w))()} onBack={() => setPicking(false)} />
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
      </div>
    );
  }
  // The test network needs a few seconds to make the accounts behind a new one, so it starts when somebody comes near.
  const near = () => void (can && prepareHelpers());
  return (
    <div className="doors" onPointerEnter={near} onFocus={near}>
      <h2>Open your wallet</h2>
      <button type="button" className="door is-first" disabled={!can} onClick={go(wallet.makePasskey)}>
        <span className="door__finger">
          <Finger state="rest" filled={6} />
        </span>
        <span>
          <b>Use your fingerprint or face</b>
          <em>{can ? 'An account of your own in about fifteen seconds. No app, no password, no seed phrase.' : 'This browser cannot use passkeys. The two ways below work here.'}</em>
        </span>
        <ArrowRight size={24} aria-hidden />
      </button>
      <div className="doors__pair">
        <button type="button" className="door" onClick={go(wallet.makeTest)}>
          <Zap size={26} aria-hidden />
          <span>
            <b>Just try it</b>
            <em>A test wallet in this browser</em>
          </span>
        </button>
        <button type="button" className="door" onClick={() => setPicking(true)}>
          <WalletCards size={26} aria-hidden />
          <span>
            <b>My own wallet</b>
            <em>MetaMask, LOBSTR, xBull and more</em>
          </span>
        </button>
      </div>
      {can && (
        <button type="button" className="doors__back" onClick={go(wallet.findPasskey)}>
          I already have a Leyden passkey
        </button>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** The wallets by name and mark. Those this browser has can be used now, the others link to where they come from. */
export function Pick({ onPick, onBack }: { onPick: (w: Choice) => void; onBack: () => void }) {
  const [list, setList] = useState<Choice[] | null>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let gone = false;
    walletChoices()
      .then((l) => !gone && setList(l))
      .catch(() => !gone && setBroken(true));
    return () => {
      gone = true;
    };
  }, []);
  return (
    <>
      <button type="button" className="pick__back" onClick={onBack}>
        <ArrowLeft size={20} aria-hidden /> Other ways in
      </button>
      <h2>Which wallet is yours?</h2>
      {broken && <p className="problem">The list of wallets did not load. Please try again.</p>}
      <ul className="pick" aria-busy={!list && !broken}>
        {(list ?? []).map((w) => (
          <li key={w.id}>
            {w.here ? (
              <button type="button" onClick={() => onPick(w)}>
                <img src={w.icon} alt="" width="36" height="36" loading="lazy" />
                <b>{w.name}</b>
                <ArrowRight size={20} aria-hidden />
              </button>
            ) : (
              <a href={w.url} target="_blank" rel="noreferrer">
                <img src={w.icon} alt="" width="36" height="36" loading="lazy" />
                <b>{w.name}</b>
                <span>
                  Get it <ArrowUpRight size={17} aria-hidden />
                </span>
              </a>
            )}
          </li>
        ))}
        {!list && !broken && [0, 1, 2, 3].map((i) => <li key={i} className="pick__wait" />)}
      </ul>
      <Note icon={KeyRound} name="Before you press:">
        set it to Stellar&rsquo;s test network. Leyden never sees its key.
      </Note>
    </>
  );
}

/** What happens while a passkey account opens. Every tick is an answer from the device or the ledger. */
export function Opening({ step }: { step: Step }) {
  const at = ORDER.indexOf(step);
  return (
    <div className="opening-account" role="status">
      <div className="opening-account__print">
        <Finger state={step === 'touch' ? 'touch' : step === 'ready' ? 'done' : 'fill'} filled={at * 2} label="A fingerprint that fills in as your account opens" />
      </div>
      <div>
        <AnimatePresence mode="wait" initial={false}>
          <motion.h2 key={step} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
            {step === 'touch' ? 'Touch the sensor or look at the camera' : step === 'ready' ? 'It is yours' : STEPS[at]!.name}
          </motion.h2>
        </AnimatePresence>
        <Stages names={STEPS.map((s) => s.name)} at={at} />
        <Note icon={Lock}>Your fingerprint never leaves the device. Leyden only gets a signature.</Note>
      </div>
    </div>
  );
}

/** For a guest: the same money, in an account that a lost browser cannot take away. */
export function KeepIt() {
  const wallet = useWallet();
  const { problem, go } = useDoor();
  useEffect(() => {
    if (passkeysWork()) void loadKit();
  }, []);
  if (wallet.step) return <Opening step={wallet.step} />;
  if (!passkeysWork()) return null;
  return (
    <div className="keep">
      <button type="button" className="door is-first" onClick={go(wallet.makePasskey)}>
        <span className="door__finger">
          <Finger state="rest" filled={6} />
        </span>
        <span>
          <b>Keep this money</b>
          <em>Move it to an account that opens with your fingerprint or face.</em>
        </span>
        <ArrowRight size={24} aria-hidden />
      </button>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** For everything that only an account which is a contract can do. */
export function NeedFinger({ to }: { /** What only such an account can do. */ to: string }) {
  const w = useWallet();
  if (!w.address) return <WalletStep />;
  return (
    <div className="stack">
      <h2>This needs a fingerprint account</h2>
      <p>Only an account that is a contract can {to}. It opens with your fingerprint, your face or your device&rsquo;s PIN.</p>
      {w.kind === 'test' ? (
        <KeepIt />
      ) : (
        <button type="button" className="btn" onClick={w.forget}>
          Open one
        </button>
      )}
    </div>
  );
}
