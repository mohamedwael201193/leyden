import { motion, useReducedMotion } from 'framer-motion';

import { at, Box, Drum, floorPath, FrontFace, SideFace, TopFace, U } from './iso';
import './machine.css';

/** What the machine is doing. Every value is one moment of a real payment. */
export type Moment = 'rest' | 'lock' | 'accept' | 'pay' | 'secret' | 'open' | 'silent' | 'failed' | 'refund' | 'wrong' | 'hold' | 'fill' | 'take';

const WALLET: [number, number] = [-0.7, 5.3];
const JAR: [number, number] = [2, 2];
const PROVIDER: [number, number] = [6.5, 0.2];
const SHOP: [number, number] = [6.6, 6.9];

const ROADS = {
  walletJar: floorPath([[0.6, 5.2], [2, 5.2], [2, 3.3]]),
  jarProvider: floorPath([[3.3, 2], [5.8, 2]]),
  providerShop: floorPath([[7.2, 2.5], [7.2, 6.1]]),
};

type Flow = { road: keyof typeof ROADS; back?: boolean; token: 'dollar' | 'promise' | 'spark' | 'secret' | 'wrong' };

const FLOWS: Record<Moment, Flow | null> = {
  rest: null,
  lock: { road: 'walletJar', token: 'dollar' },
  accept: { road: 'jarProvider', back: true, token: 'promise' },
  pay: { road: 'providerShop', token: 'spark' },
  secret: { road: 'providerShop', back: true, token: 'secret' },
  open: { road: 'jarProvider', token: 'dollar' },
  silent: null,
  failed: { road: 'providerShop', token: 'wrong' },
  refund: { road: 'walletJar', back: true, token: 'dollar' },
  wrong: { road: 'jarProvider', back: true, token: 'wrong' },
  // Receiving: a Lightning wallet pays, the provider fills the jar, the jar pays you.
  hold: { road: 'providerShop', back: true, token: 'spark' },
  fill: { road: 'jarProvider', back: true, token: 'dollar' },
  take: { road: 'walletJar', back: true, token: 'dollar' },
};

const HOT: Record<Moment, string[]> = {
  rest: [],
  lock: ['wallet', 'jar'],
  accept: ['provider', 'jar'],
  pay: ['provider', 'shop'],
  secret: ['shop', 'provider'],
  open: ['jar', 'provider'],
  silent: ['jar'],
  failed: ['shop', 'provider'],
  refund: ['jar', 'wallet'],
  wrong: ['jar'],
  hold: ['shop', 'provider'],
  fill: ['provider', 'jar'],
  take: ['jar', 'wallet'],
};

const HOLDS: Moment[] = ['lock', 'accept', 'pay', 'secret', 'silent', 'failed', 'wrong', 'fill'];

export function Machine({ moment, dark = false, label }: { moment: Moment; dark?: boolean; label: string }) {
  const still = useReducedMotion();
  const flow = FLOWS[moment];
  const hot = (part: string) => (HOT[moment].includes(part) ? 'is-hot' : '');
  const full = HOLDS.includes(moment);
  return (
    <svg className={`machine ${dark ? 'is-night' : ''}`} viewBox="-300 -106 640 520" role="img" aria-label={label}>
      <Floor />
      {(Object.keys(ROADS) as (keyof typeof ROADS)[]).map((k) => (
        <g key={k}>
          <path className="road" d={ROADS[k]} />
          {flow?.road === k && <path className={`road is-live is-${flow.token} ${flow.back ? 'is-back' : ''}`} d={ROADS[k]} />}
        </g>
      ))}

      <g className={`part ${hot('jar')}`}>
        <Jar full={full} still={!!still} />
      </g>
      <g className={`part ${hot('wallet')}`}>
        <Wallet />
      </g>
      <g className={`part ${hot('provider')} ${moment === 'silent' ? 'is-off' : ''}`}>
        <Provider asleep={moment === 'silent'} />
      </g>
      <g className={`part ${hot('shop')}`}>
        <Shop paid={['secret', 'open', 'hold', 'fill', 'take'].includes(moment)} failed={moment === 'failed'} />
      </g>
      {flow && !still && <Token key={moment} flow={flow} />}
    </svg>
  );
}

function Token({ flow }: { flow: Flow }) {
  return (
    <motion.g
      className={`token is-${flow.token}`}
      style={{ offsetPath: `path('${ROADS[flow.road]}')`, offsetRotate: '0deg' }}
      initial={{ offsetDistance: flow.back ? '100%' : '0%', opacity: 0 }}
      animate={{ offsetDistance: flow.back ? '0%' : '100%', opacity: [0, 1, 1, 1, 0] }}
      transition={{ duration: 1.9, ease: [0.65, 0, 0.35, 1], repeat: Infinity, repeatDelay: 0.5 }}
    >
      {flow.token === 'dollar' && <image href="/logos/usdc.svg" x="-21" y="-38" width="42" height="42" />}
      {flow.token === 'spark' && (
        <g transform="translate(0 -17)">
          <circle r="17" />
          <path className="mark" d="M3 -11 L-7 2 H-0.5 L-3 11 L7 -2.5 H0.5 Z" />
        </g>
      )}
      {flow.token === 'promise' && (
        <g transform="translate(0 -17)">
          <circle r="17" />
          <path className="tick" d="M-7 0.5 L-2 5.5 L7.5 -5" />
        </g>
      )}
      {flow.token === 'secret' && (
        <g transform="translate(0 -17)">
          <circle r="17" />
          <path className="tick" d="M-9 0 a4.5 4.5 0 1 0 9 0 a4.5 4.5 0 1 0 -9 0 M0 0 H10 M6 0 V5 M10 0 V4" />
        </g>
      )}
      {flow.token === 'wrong' && (
        <g transform="translate(0 -17)">
          <circle r="17" />
          <path className="tick" d="M-6 -6 L6 6 M6 -6 L-6 6" />
        </g>
      )}
    </motion.g>
  );
}

function Floor() {
  const dots = [];
  for (let x = -3; x <= 12; x++) {
    for (let y = -3; y <= 12; y++) {
      const [a, b] = at(x, y);
      if (b > 30 && b < 404 && a > -292 && a < 332) dots.push(<circle key={`${x}.${y}`} cx={a} cy={b} r="1.3" />);
    }
  }
  return <g className="floor">{dots}</g>;
}

/** The payer's phone. */
function Wallet() {
  const [x, y] = WALLET;
  return (
    <>
      <Box x={x - 0.55} y={y - 0.7} w={1.7} d={1.3} h={0.16} />
      <Box x={x - 0.25} y={y - 0.18} z={0.16} w={1.24} d={0.2} h={2.35} tone="dark" />
      <FrontFace x={x - 0.25} y={y + 0.02} z={2.51}>
        <rect className="screen" x="9" y="12" width="106" height="211" rx="11" />
        <image href="/logos/usdc.svg" x="34" y="42" width="56" height="56" />
        <rect className="bar" x="28" y="114" width="68" height="12" rx="6" />
        <rect className="bar is-soft" x="38" y="134" width="48" height="8" rx="4" />
        <rect className="key" x="22" y="176" width="80" height="28" rx="14" />
      </FrontFace>
    </>
  );
}

/** The jar: a foot of tin, glass walls, a lid, a rod and a knob. */
function Jar({ full, still }: { full: boolean; still: boolean }) {
  const [x, y] = JAR;
  const [cx, base] = at(x, y, 0);
  const rx = 1.06 * U * 1.2247;
  const ry = rx * 0.577;
  const top = base - 2.6 * U;
  const seats: [number, number][] = [[-22, -8], [18, -6], [-2, 6], [-24, -24], [14, -23], [-4, -14], [20, -40], [-18, -41], [0, -33]];
  return (
    <>
      <Drum x={x} y={y} z={0} r={1.2} h={0.14} />
      <path className="glass-back" d={`M${cx - rx} ${top} A${rx} ${ry} 0 0 1 ${cx + rx} ${top}`} />
      <g className="coins">
        {seats.map(([a, b], i) => (
          <motion.g
            key={i}
            initial={false}
            animate={full ? { y: 0, opacity: 1 } : { y: -86, opacity: 0 }}
            transition={still ? { duration: 0 } : { type: 'spring', stiffness: 210, damping: 19, delay: full ? 0.5 + i * 0.05 : (8 - i) * 0.03 }}
          >
            <image href="/logos/usdc.svg" x={cx + a - 17} y={base - 0.2 * U + b - 17} width="34" height="34" />
          </motion.g>
        ))}
      </g>
      <path className="glass" d={`M${cx - rx} ${top} V${base - 0.14 * U} A${rx} ${ry} 0 0 0 ${cx + rx} ${base - 0.14 * U} V${top} A${rx} ${ry} 0 0 1 ${cx - rx} ${top} Z`} />
      <path className="shine" d={`M${cx - rx * 0.72} ${top + 26} V${base - 34}`} />
      <Drum x={x} y={y} z={2.6} r={1.12} h={0.24} className="iso-solid is-dark" />
      <Drum x={x} y={y} z={2.84} r={0.28} h={0.14} />
      <line className="rod" x1={cx} x2={cx} y1={top - 0.36 * U} y2={top - 1.12 * U} />
      <circle className="knob" cx={cx} cy={top - 1.3 * U} r="12" />
    </>
  );
}

/** The provider's machine: two shelves, a vent and a bolt. */
function Provider({ asleep }: { asleep: boolean }) {
  const [x, y] = PROVIDER;
  return (
    <>
      <Box x={x - 0.6} y={y - 0.2} w={2.6} d={2.4} h={0.16} />
      <Box x={x - 0.35} y={y} z={0.16} w={2.1} d={2} h={2.5} />
      <FrontFace x={x - 0.35} y={y + 2} z={2.66}>
        <rect className="panel" x="16" y="18" width="178" height="96" rx="9" />
        <path className={`bolt ${asleep ? 'is-off' : ''}`} d="M112 28 L82 70 H102 L94 104 L128 60 H107 Z" />
        {[136, 164, 192, 220].map((v) => (
          <line key={v} className="vent" x1="24" x2="186" y1={v} y2={v} />
        ))}
      </FrontFace>
      <SideFace x={x + 1.75} y={y + 2} z={2.66}>
        {[0, 1, 2, 3, 4].map((i) => (
          <circle key={i} className={`led ${asleep ? 'is-off' : ''}`} cx={34 + i * 32} cy="42" r="7" style={{ animationDelay: `${i * 0.21}s` }} />
        ))}
        <rect className="panel" x="22" y="78" width="156" height="62" rx="7" />
        <rect className="panel" x="22" y="156" width="156" height="62" rx="7" />
      </SideFace>
      <TopFace x={x - 0.35} y={y} z={2.66}>
        <rect className="panel" x="28" y="28" width="154" height="144" rx="14" />
      </TopFace>
    </>
  );
}

const CODE = ['1110111', '1010101', '1110111', '0001000', '1110101', '1010010', '1110111'];

/** The shop's card machine on its counter. */
function Shop({ paid, failed }: { paid: boolean; failed: boolean }) {
  const [x, y] = SHOP;
  return (
    <>
      <Box x={x - 1} y={y - 0.7} w={2.7} d={1.9} h={0.5} />
      <Box x={x - 0.4} y={y - 0.05} z={0.5} w={1.45} d={0.55} h={2.15} tone="dark" />
      <FrontFace x={x - 0.4} y={y + 0.5} z={2.65}>
        <rect className={paid ? 'screen is-paid' : failed ? 'screen is-failed' : 'screen'} x="14" y="14" width="117" height="132" rx="9" />
        {paid && <path className="paid" d="M45 82 L65 102 L102 58" />}
        {failed && <path className="paid" d="M50 58 L95 103 M95 58 L50 103" />}
        {!paid && !failed && (
          <g className="qr">
            {CODE.flatMap((row, r) => [...row].map((c, k) => (c === '1' ? <rect key={`${r}${k}`} x={32 + k * 11.8} y={38 + r * 11.8} width="11.8" height="11.8" /> : null)))}
          </g>
        )}
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <rect key={i} className="pad" x={20 + (i % 3) * 38} y={160 + Math.floor(i / 3) * 25} width="29" height="16" rx="5" />
        ))}
      </FrontFace>
    </>
  );
}

/** A parcel of code: the library that a wallet takes in. */
function Library() {
  return (
    <>
      <Box x={-1.3} y={-1.3} w={2.6} d={2.6} h={0.16} />
      <Box x={-1} y={-1} z={0.16} w={2} d={2} h={1.85} />
      <FrontFace x={-1} y={1} z={2.01}>
        <path className="brace" d="M62 48 C44 48 54 86 36 92 C54 98 44 136 62 136 M138 48 C156 48 146 86 164 92 C146 98 156 136 138 136" />
        <path className="bolt" d="M106 54 L78 98 H98 L90 132 L122 88 H102 Z" />
      </FrontFace>
      <SideFace x={1} y={1} z={2.01}>
        <rect className="panel" x="26" y="30" width="148" height="126" rx="9" />
        {[62, 90, 118].map((v, i) => (
          <line key={v} className="vent" x1="48" x2={150 - i * 26} y1={v} y2={v} />
        ))}
      </SideFace>
    </>
  );
}

const PIECES = {
  phone: { box: '-287 -22 124 170', draw: <Wallet /> },
  till: { box: '-102 176 187 203', draw: <Shop paid={false} failed={false} /> },
  jar: { box: '-70 -101 139 234', draw: <Jar full still /> },
  library: { box: '-106 -140 211 202', draw: <Library /> },
};
export type PieceName = keyof typeof PIECES;

/** One part of the machine alone. The same drawing says who a section speaks to. */
export function Piece({ name }: { name: PieceName }) {
  const { box, draw } = PIECES[name];
  return (
    <svg className="machine piece" viewBox={box} aria-hidden>
      <g className="part is-hot">{draw}</g>
    </svg>
  );
}
