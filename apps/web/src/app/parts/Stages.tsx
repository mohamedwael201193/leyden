import { Check } from 'lucide-react';

/** The steps of one payment: done, now, still to come. */
export function Stages({ names, at }: { names: string[]; at: number }) {
  return (
    <ol className="stages">
      {names.map((name, i) => (
        <li key={name} className={i < at ? 'is-done' : i === at ? 'is-now' : ''}>
          <span aria-hidden>{i < at && <Check size={19} strokeWidth={3} />}</span>
          {name}
        </li>
      ))}
    </ol>
  );
}
