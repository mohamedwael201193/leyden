import { useId } from 'react';

import { dollars, plain } from '../../lib/format';
import { useStatus } from '../../lib/live';

const QUICK = ['10000000', '20000000', '50000000'];

type Limits = { minStroops: string; maxStroops: string };

/** What a person typed, in stroops, or null when it is not an amount this provider handles. A tab has limits of its own. */
export function useAmount(text: string, own?: Limits | null) {
  const status = useStatus().data;
  const limits = own ?? status?.limits;
  const least = BigInt(limits?.minStroops ?? '5000000');
  const most = BigInt(limits?.maxStroops ?? '250000000');
  const typed = /^\d{1,5}(\.\d{1,2})?$/.test(text.trim()) ? BigInt(Math.round(Number(text) * 100)) * 100_000n : 0n;
  return { stroops: typed >= least && typed <= most ? typed.toString() : null, least, most };
}

export function AmountPicker({ text, onText, label, limits, what = 'One payment' }: { text: string; onText: (t: string) => void; label: string; limits?: Limits | null; /** What the limits are for. */ what?: string }) {
  const id = useId();
  const { stroops, least, most } = useAmount(text, limits);
  return (
    <>
      <div className="amounts" role="group" aria-label="Quick amounts">
        {QUICK.map((a) => (
          <button key={a} type="button" aria-pressed={stroops === a} className={stroops === a ? 'is-on' : ''} onClick={() => onText(String(Number(a) / 1e7))}>
            <b className="num">{plain(a)}</b>
          </button>
        ))}
      </div>
      <div className="paste paste--one">
        <label htmlFor={id}>{label}</label>
        <div>
          <input id={id} inputMode="decimal" value={text} onChange={(e) => onText(e.target.value)} autoComplete="off" aria-invalid={stroops === null} />
        </div>
      </div>
      {stroops === null && (
        <p className="hint" role="status">
          {what} can be from {dollars(least)} to {plain(most)}.
        </p>
      )}
    </>
  );
}
