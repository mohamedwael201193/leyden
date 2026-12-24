import type { ReactNode, SVGProps } from 'react';

/** A tiny isometric kernel. Flat shapes are laid on a plane by one matrix, so text and curves land right. */
export const U = 46;
const C = Math.cos(Math.PI / 6);
const S = 0.5;

export type P3 = [number, number, number];

export const at = (x: number, y: number, z = 0): [number, number] => [(x - y) * C * U, (x + y) * S * U - z * U];

const pts = (list: P3[]) => list.map((p) => at(...p).map((n) => n.toFixed(2)).join(',')).join(' ');

/** Draws on the face that looks to the lower left (y is constant). One unit is 100. */
export function FrontFace({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  const [a, b] = at(x, y, z);
  const k = U / 100;
  return <g transform={`matrix(${C * k} ${S * k} 0 ${k} ${a} ${b})`}>{children}</g>;
}

/** Draws on the face that looks to the lower right (x is constant). The local x axis runs towards the back. */
export function SideFace({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  const [a, b] = at(x, y, z);
  const k = U / 100;
  return <g transform={`matrix(${C * k} ${-S * k} 0 ${k} ${a} ${b})`}>{children}</g>;
}

/** Draws flat on a floor or a lid. */
export function TopFace({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  const [a, b] = at(x, y, z);
  const k = U / 100;
  return <g transform={`matrix(${C * k} ${S * k} ${-C * k} ${S * k} ${a} ${b})`}>{children}</g>;
}

type BoxProps = { x: number; y: number; z?: number; w: number; d: number; h: number; tone?: 'plain' | 'hot' | 'dark' };

export function Box({ x, y, z = 0, w, d, h, tone = 'plain' }: BoxProps) {
  const X = x + w;
  const Y = y + d;
  const Z = z + h;
  return (
    <g className={`iso-solid is-${tone}`}>
      <polygon className="iso-top" points={pts([[x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]])} />
      <polygon className="iso-front" points={pts([[x, Y, Z], [X, Y, Z], [X, Y, z], [x, Y, z]])} />
      <polygon className="iso-side" points={pts([[X, Y, Z], [X, y, Z], [X, y, z], [X, Y, z]])} />
    </g>
  );
}

/** A path along the floor through the given points. */
export const floorPath = (list: [number, number][], z = 0) =>
  list.map(([x, y], i) => `${i ? 'L' : 'M'}${at(x, y, z).map((n) => n.toFixed(2)).join(' ')}`).join(' ');

/** An upright cylinder: `r` is measured on the floor. */
export function Drum({ x, y, z, r, h, className = 'iso-solid is-plain', ...rest }: { x: number; y: number; z: number; r: number; h: number } & Omit<SVGProps<SVGGElement>, 'x' | 'y' | 'z' | 'r'>) {
  const [cx, bottom] = at(x, y, z);
  const top = bottom - h * U;
  const rx = r * U * 1.2247;
  const ry = rx * 0.577;
  return (
    <g className={className} {...rest}>
      <path className="iso-side" d={`M${cx - rx} ${top} V${bottom} A${rx} ${ry} 0 0 0 ${cx + rx} ${bottom} V${top} A${rx} ${ry} 0 0 1 ${cx - rx} ${top} Z`} />
      <ellipse className="iso-top" cx={cx} cy={top} rx={rx} ry={ry} />
    </g>
  );
}
