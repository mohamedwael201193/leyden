import type { Payment } from '@leyden/pay';

import { stepOf } from '../../lib/live';

const LEGS = [
  { from: 'locked', to: 'accepted', name: 'Promised' },
  { from: 'accepted', to: 'shop_paid', name: 'Paid' },
  { from: 'shop_paid', to: 'claimed', name: 'Jar opened' },
] as const;

/** Where the seconds went. The times are the ones that the payment itself carries, in whole seconds. */
export function Took({ payment }: { payment: Payment }) {
  const legs = LEGS.flatMap(({ from, to, name }) => {
    const [a, b] = [stepOf(payment, from)?.at, stepOf(payment, to)?.at];
    return a && b && b >= a ? [{ name, s: Math.round(b - a) }] : [];
  });
  if (legs.length < 2) return null;
  return (
    <dl className="took" aria-label="Seconds for each part">
      {legs.map((l) => (
        <div key={l.name} style={{ flexGrow: Math.max(l.s, 1) }}>
          <dt>{l.name}</dt>
          <dd className="num">{l.s < 1 ? 'under 1 s' : `${l.s} s`}</dd>
        </div>
      ))}
    </dl>
  );
}
