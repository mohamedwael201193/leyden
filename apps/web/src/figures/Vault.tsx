import './vault.css';

export type VaultState = 'shut' | 'turning' | 'open' | 'broken';

/** A box at the bank. Its door opens only when two different keys have turned. */
export function Vault({ state }: { state: VaultState }) {
  return (
    <div className={`vault is-${state}`} role="img" aria-label={state === 'open' ? 'An open box with dollars in it. Two keys are in its door' : state === 'broken' ? 'A shut box. The first lock has turned, and the second has not' : 'A shut box with two locks, and a key beside each'}>
      <div className="vault__box">
        <svg className="vault__in" viewBox="0 0 440 300" aria-hidden>
          <rect width="440" height="300" fill="var(--night)" />
          <path d="M0 0 46 34V262L0 300zM440 0 394 34V262L440 300z" fill="#0f1828" />
          <path d="M46 262H394L440 300H0z" fill="#1c2940" />
          {[
            [112, 5],
            [190, 7],
            [268, 4],
            [336, 6],
          ].map(([x, n]) =>
            Array.from({ length: n! }, (_, i) => (
              <g key={`${x}${i}`} transform={`translate(${x} ${270 - i * 17})`}>
                <path d="M-34 -9v9a34 12 0 0 0 68 0v-9z" fill="var(--dollar)" />
                <ellipse cy="-9" rx="34" ry="12" fill="var(--coin)" />
                <ellipse cy="-9" rx="25" ry="8.4" fill="none" stroke="#fff" strokeWidth="2.4" opacity=".8" />
              </g>
            )),
          )}
        </svg>
        <div className="vault__door">
          <svg viewBox="0 0 440 300" aria-hidden>
            <rect x="1.5" y="1.5" width="437" height="297" rx="10" fill="#dfe7ee" stroke="var(--ink)" strokeWidth="3" />
            <rect x="16" y="16" width="408" height="268" rx="6" fill="#f4f7fa" stroke="var(--line-strong)" strokeWidth="2" />
            {[
              [30, 30],
              [410, 30],
              [30, 270],
              [410, 270],
            ].map(([x, y]) => (
              <circle key={`${x}${y}`} cx={x} cy={y} r="5" fill="var(--line-strong)" />
            ))}
            <rect x="176" y="36" width="88" height="32" rx="6" fill="var(--ink)" />
            <text x="220" y="59" className="vault__number">
              1745
            </text>
            <Lock x={124} name="Your finger" sort="P-256" />
            <Lock x={316} name="Quantum-safe" sort="ML-DSA-65" gold />
          </svg>
        </div>
      </div>
    </div>
  );
}

/** One lock and its key. The key waits a little outside, goes in, and turns. */
function Lock({ x, name, sort, gold = false }: { x: number; name: string; sort: string; gold?: boolean }) {
  const metal = gold ? 'var(--charge)' : '#b9c6d2';
  return (
    <g transform={`translate(${x} 150)`} className={gold ? 'vault__lock is-second' : 'vault__lock'}>
      <circle r="40" fill="#fff" stroke="var(--ink)" strokeWidth="3" />
      <g className="vault__plug">
        <circle r="27" fill={gold ? '#fff3c4' : 'var(--mist-2)'} stroke="var(--ink)" strokeWidth="2.6" />
        <rect x="-3.4" y="-15" width="6.8" height="30" rx="3" fill="var(--ink)" />
        <g className="vault__key">
          <g className="vault__bow">
            <circle cy="-2" r="22" fill={metal} stroke="var(--ink)" strokeWidth="2.6" />
            {gold ? (
              <g fill="var(--ink)">
                {[-9, 0, 9].flatMap((a) => [-9, 0, 9].map((b) => <circle key={`${a}${b}`} cx={a + (b / 9) * 2.4} cy={b - 2} r="2.5" />))}
              </g>
            ) : (
              <g fill="none" stroke="var(--ink)" strokeWidth="2.6" strokeLinecap="round">
                <path d="M-12 6v-8a12 12 0 0 1 24 0v5" />
                <path d="M-6 9v-10a6 6 0 0 1 12 0v9" />
              </g>
            )}
          </g>
          <path className="vault__crack" d="M-20 -14 -6 -5-10 3 4 7 0 14 14 20" fill="none" stroke="var(--bad)" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
        </g>
      </g>
      <text y="72" className="vault__name">
        {name}
      </text>
      <text y="94" className="vault__sort">
        {sort}
      </text>
    </g>
  );
}
