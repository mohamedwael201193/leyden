import type { LucideIcon } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';

/** One fact that a person should know, with a name of its own. It replaces the grey lines under things. */
export function Note({ icon: Icon, name, children }: { icon: LucideIcon; name?: string; children: ReactNode }) {
  return (
    <p className="note">
      <Icon size={20} aria-hidden />
      <span>
        {name && <b>{name}</b>} {children}
      </span>
    </p>
  );
}

/** A short fact in a pill. */
export function Chip({ icon: Icon, tone = '', children }: { icon?: LucideIcon; tone?: '' | 'is-ok' | 'is-bad' | 'is-now'; children: ReactNode }) {
  return (
    <span className={`chip ${tone}`}>
      {Icon && <Icon size={16} strokeWidth={2.4} aria-hidden />}
      {children}
    </span>
  );
}

/** A text with an address in it. A narrow place breaks it before the @ or a dot, and not inside a word. */
export function Address({ text }: { text: string }) {
  return (
    <>
      {text.split(/(?=[@.])/).map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/** A long hexadecimal number in groups of eight. The groups are only space, so a copy is still one number. */
export function Hex({ text }: { text: string }) {
  return (
    <span className="hex">
      {(text.match(/.{1,8}/g) ?? []).map((g, i) => (
        <span key={i}>{g}</span>
      ))}
    </span>
  );
}
