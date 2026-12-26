import type { Payment } from '@leyden/pay';

import { stepOf } from '../../lib/live';

const say = (s: number) => (s < 0.95 ? 'under 1 s' : `${s.toFixed(s < 9.95 ? 1 : 0)} s`);

/** Where the seconds went. The first three parts are the time in the heading. The last one comes after the shop was paid. */
export function Took({ payment, started, paidAt }: { payment: Payment; /** Both by this browser's clock, in milliseconds. */ started: number; paidAt: number }) {
  const at = (name: Parameters<typeof stepOf>[1]) => stepOf(payment, name)?.at;
  const [locked, accepted, paid, claimed] = [at('locked'), at('accepted'), at('shop_paid'), at('claimed')];
  if (!locked || !accepted || !paid || !claimed) return null;
  const all = (paidAt - started) / 1000;
  const into = Math.max(0, locked - started / 1000);
  const promised = Math.max(0, accepted - locked);
  const parts = [
    { name: 'Into the jar', s: into },
    { name: 'Promised', s: promised },
    { name: 'Shop paid', s: Math.max(0, all - into - promised) },
    { name: 'Then the jar opened', s: claimed - paid, after: true },
  ];
  // After a reload this browser does not know when it began.
  if (into + promised > all) return null;
  return (
    <dl className="took" aria-label="Seconds for each part">
      {parts.map((p) => (
        <div key={p.name} className={p.after ? 'is-after' : ''} style={{ flexGrow: Math.max(p.s, 1) }}>
          <dt>{p.name}</dt>
          <dd className="num">{say(p.s)}</dd>
        </div>
      ))}
    </dl>
  );
}
