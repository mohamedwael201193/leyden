import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'framer-motion';
import { ArrowUpRight, Check, ChevronRight, CircleDollarSign, Copy, KeyRound, LogOut, ShieldPlus, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { Finger } from '../../figures/Finger';
import { short } from '../../lib/format';
import { Mark } from '../../ui/Logo';
import { useWallet } from '../wallet';
import { KeepIt } from './SignIn';

const KIND = { passkey: 'Fingerprint account', test: 'Test wallet', own: 'Your own wallet', allowance: 'Left of your allowance' } as const;
const ABOUT = {
  passkey: 'Opens with your fingerprint or face. The passkey is kept by your device, for example with Google, Apple or Windows, and finds this account on every device that shares it.',
  test: 'Its key lives only in this browser. Clear the browser, and the wallet is gone.',
  own: 'Leyden asks it for every signature and never sees its key.',
  allowance: 'The owner of this account lets you pay Lightning bills from it, up to a limit each day. A contract keeps the limit, and nothing else is possible.',
} as const;

/** Rolls to the new amount when money moves. */
export function Dollars({ value }: { value: number }) {
  return <NumberFlow className="num" value={value} locales="en-US" format={{ style: 'currency', currency: 'USD' }} />;
}

/** The balance in the corner. A press opens everything about the account. */
export function Purse({ small = false }: { small?: boolean }) {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  if (!w.address || !w.kind) return small ? <span className="purse is-small">Test network</span> : null;
  // The rolling digits are only for the eye, so the button says the balance itself.
  const spoken = w.balance ? `Your account, $${(w.balance.usdc ?? 0).toFixed(2)}` : 'Your account';
  return (
    <>
      <button type="button" className={`purse ${small ? 'is-small' : ''}`} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={spoken}>
        <img src="/logos/usdc.svg" alt="" width="30" height="30" />
        <span>
          <b>{w.balance ? <Dollars value={w.balance.usdc ?? 0} /> : <i className="purse__wait" aria-label="Reading the balance" />}</b>
          {!small && <em>{KIND[w.kind]}</em>}
        </span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** A window on a wide screen, a sheet to pull down on a phone. The browser's own dialog keeps focus and Escape right. */
function Sheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const drag = useDragControls();
  const still = useReducedMotion();
  const w = useWallet();
  const show = open && !!w.address;
  useEffect(() => {
    if (show && !box.current?.open) box.current?.showModal();
  }, [show]);
  return (
    <dialog
      ref={box}
      className={`account ${show ? 'is-open' : ''}`}
      aria-label="Your account"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <AnimatePresence onExitComplete={() => box.current?.close()}>
        {show && (
          <motion.div
            className="account__in"
            initial={still ? { opacity: 0 } : { opacity: 0, y: 44, scale: 0.975 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={still ? { opacity: 0 } : { opacity: 0, y: 60, scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 420, damping: 36 }}
            drag="y"
            dragListener={false}
            dragControls={drag}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.7 }}
            onDragEnd={(_, i) => (i.offset.y > 90 || i.velocity.y > 500) && onClose()}
          >
            <span className="account__grip" onPointerDown={(e) => drag.start(e)} aria-hidden />
            <Inside onClose={onClose} />
          </motion.div>
        )}
      </AnimatePresence>
    </dialog>
  );
}

function Inside({ onClose }: { onClose: () => void }) {
  const w = useWallet();
  const [copied, setCopied] = useState(false);
  const go = useNavigate();
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const first = useRef<HTMLButtonElement>(null);
  // Otherwise the browser gives the focus to the whole window, because it can scroll.
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  if (!w.kind || !w.address) return null;
  const place = w.address.startsWith('C') ? 'contract' : 'account';
  const copy = async () => {
    await navigator.clipboard.writeText(w.address!);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const leave = () => {
    if (w.kind === 'test' && !sure) return setSure(true);
    onClose();
    // After the window is gone, so that it does not change while it closes.
    setTimeout(w.forget, 260);
  };
  return (
    <>
      <div className={`plate is-${w.kind}`}>
        <span className="plate__print" aria-hidden>
          <Finger state="rest" filled={w.kind === 'test' ? 2 : 6} />
        </span>
        <header>
          <span>
            <Mark size={24} /> {KIND[w.kind]}
          </span>
          <button ref={first} type="button" onClick={onClose} aria-label="Close">
            <X size={22} />
          </button>
        </header>
        <p className="plate__sum">
          <Dollars value={w.balance?.usdc ?? 0} />
        </p>
        <button type="button" className="plate__address" onClick={() => void copy()} aria-label={copied ? 'Address copied' : 'Copy your address'}>
          <span translate="no">{short(w.address, 8, 8)}</span>
          {copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />}
        </button>
      </div>
      <p className="account__about">{ABOUT[w.kind]}</p>
      {w.kind === 'test' && <KeepIt />}
      {!w.step && (
        <ul className="account__rows">
          {w.kind !== 'allowance' && (
            <Row
              icon={<CircleDollarSign size={22} aria-hidden />}
              name={w.busy ?? 'Get more test dollars'}
              busy={!!w.busy}
              onPress={() => {
                setProblem(null);
                w.topUp().catch((e) => setProblem(e instanceof Error ? e.message : 'The swap did not go through. Please try again.'));
              }}
            />
          )}
          {(w.kind === 'passkey' || w.kind === 'test') && (
            <Row
              icon={<KeyRound size={22} aria-hidden />}
              name="Give somebody an allowance"
              onPress={() => {
                onClose();
                void go('/app/allowance');
              }}
            />
          )}
          {w.kind === 'passkey' && (
            <Row
              icon={<ShieldPlus size={22} aria-hidden />}
              name="Quantum-safe second key"
              onPress={() => {
                onClose();
                void go('/app/keys');
              }}
            />
          )}
          <Row icon={<ArrowUpRight size={22} aria-hidden />} name="See it on Stellar" href={`https://stellar.expert/explorer/testnet/${place}/${w.address}`} />
          <Row icon={<LogOut size={22} aria-hidden />} name={sure ? 'Press again to leave its dollars behind' : w.kind === 'test' ? 'Remove this wallet' : w.kind === 'allowance' ? 'Remove it from this browser' : 'Sign out'} danger={sure} onPress={leave} />
        </ul>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function Row({ icon, name, href, onPress, busy, danger }: { icon: ReactNode; name: string; href?: string; onPress?: () => void; busy?: boolean; danger?: boolean }) {
  const inside = (
    <>
      {icon}
      <span>{name}</span>
      {busy ? <i className="account__spin" aria-hidden /> : <ChevronRight size={20} aria-hidden />}
    </>
  );
  return (
    <li>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer">
          {inside}
        </a>
      ) : (
        <button type="button" className={danger ? 'is-danger' : ''} disabled={busy} onClick={onPress}>
          {inside}
        </button>
      )}
    </li>
  );
}
