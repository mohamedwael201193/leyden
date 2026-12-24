import { Check, Copy, ExternalLink, LogOut, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { short } from '../../lib/format';
import { useWallet } from '../wallet';
import { KeepIt } from './SignIn';

const KIND = {
  passkey: ['Fingerprint account', 'A contract account on Stellar that only your passkey opens. Your passkey is saved where your other passkeys are, for example with Google, Apple or Windows, and works on your other devices that share it.'],
  test: ['Test wallet', 'Its key lives only in this browser. Clear the browser, and the wallet is gone.'],
  own: ['Your own wallet', 'Leyden asks it for each signature and never sees its key.'],
} as const;

/** The balance in the corner. A press opens everything about the account. */
export function Purse({ small = false }: { small?: boolean }) {
  const w = useWallet();
  const sheet = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const amount = w.balance?.usdc;
  useEffect(() => {
    if (open && w.address) sheet.current?.showModal();
    else sheet.current?.close();
  }, [open, w.address]);
  if (!w.address || !w.kind) return small ? <span className="purse is-small">Test network</span> : null;
  return (
    <>
      <button type="button" className={`purse ${small ? 'is-small' : ''}`} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label="Your account">
        <img src="/logos/usdc.svg" alt="" width="30" height="30" />
        <span>
          <b className="num">{amount === null || amount === undefined ? (w.balance ? '$0.00' : '…') : `$${amount.toFixed(2)}`}</b>
          {!small && <em>{KIND[w.kind][0]}</em>}
        </span>
      </button>
      <dialog ref={sheet} className="account" onClose={() => setOpen(false)} onClick={(e) => e.target === e.currentTarget && setOpen(false)} aria-labelledby={small ? 'sheet-small' : 'sheet-wide'}>
        {open && <Sheet titleId={small ? 'sheet-small' : 'sheet-wide'} onClose={() => setOpen(false)} />}
      </dialog>
    </>
  );
}

function Sheet({ titleId, onClose }: { titleId: string; onClose: () => void }) {
  const w = useWallet();
  const [copied, setCopied] = useState(false);
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, about] = KIND[w.kind!];
  const place = w.address!.startsWith('C') ? 'contract' : 'account';
  const copy = async () => {
    await navigator.clipboard.writeText(w.address!);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="account__in">
      <header>
        <h2 id={titleId}>{name}</h2>
        <button type="button" className="icon" onClick={onClose} aria-label="Close">
          <X size={22} />
        </button>
      </header>
      <p className="account__sum num">{w.balance?.usdc !== null && w.balance?.usdc !== undefined ? `$${w.balance.usdc.toFixed(2)}` : '$0.00'}</p>
      <div className="row">
        <button type="button" className="btn btn--line btn--sm" onClick={() => void copy()}>
          {copied ? <Check size={18} aria-hidden /> : <Copy size={18} aria-hidden />} {copied ? 'Copied' : short(w.address!, 6, 6)}
        </button>
        <a className="btn btn--line btn--sm" href={`https://stellar.expert/explorer/testnet/${place}/${w.address}`} target="_blank" rel="noreferrer">
          On Stellar <ExternalLink size={16} aria-hidden />
        </a>
      </div>
      <p>{about}</p>
      {w.kind === 'test' && <KeepIt />}
      {!w.step && (
        <div className="row">
          <button
            type="button"
            className="btn btn--line btn--sm"
            disabled={!!w.busy}
            onClick={() => {
              setProblem(null);
              w.topUp().catch((e) => setProblem(e instanceof Error ? e.message : 'The swap did not go through.'));
            }}
          >
            {w.busy ?? 'Get more test dollars'}
          </button>
          <button
            type="button"
            className="btn btn--line btn--sm"
            onClick={() => {
              if (w.kind === 'test' && !sure) return setSure(true);
              w.forget();
              onClose();
            }}
          >
            <LogOut size={18} aria-hidden /> {sure ? 'Yes, leave its dollars behind' : w.kind === 'test' ? 'Remove this wallet' : 'Sign out'}
          </button>
        </div>
      )}
      {w.kind === 'passkey' && <p className="small">Signing out keeps the passkey. Sign in again with it, here or on another device that has it.</p>}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
