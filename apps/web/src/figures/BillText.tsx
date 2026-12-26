import { partsOf } from '../lib/bill';
import './bill.css';

/**
 * A Lightning invoice, with the letters in colour that say something. With `onLetter` every letter can be pressed, and
 * `wrong` marks the ones that somebody has changed.
 */
export function BillText({ text, read, onLetter, wrong }: { text: string; read: boolean; onLetter?: (at: number) => void; wrong?: ReadonlySet<number> }) {
  let at = 0;
  return (
    <p
      className={`bill__text ${onLetter ? 'is-live' : ''}`}
      aria-label="The invoice, letter by letter"
      onClick={onLetter && ((e) => {
        const n = (e.target as HTMLElement).dataset.at;
        if (n !== undefined) onLetter(Number(n));
      })}
    >
      {partsOf(text).map((p, i) => {
        const from = at;
        at += p.text.length;
        return (
          <span key={i} className={`is-${p.kind}${read ? ' is-read' : ''}`}>
            {onLetter ? Array.from(p.text, (c, k) => <i key={k} data-at={from + k} className={wrong?.has(from + k) ? 'is-wrong' : undefined}>{c}</i>) : p.text}
          </span>
        );
      })}
    </p>
  );
}
