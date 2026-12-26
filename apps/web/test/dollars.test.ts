import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { Dollars } from '../src/jar/dollars';

const file = gunzipSync(readFileSync(new URL('../src/jar/dollars.bin', import.meta.url)));
const bytes = () => new Uint8Array(file).buffer;

const places = (d: Dollars) =>
  Array.from({ length: d.count }, (_, i) => {
    const at = { x: 0, y: 0, z: 0 };
    const turn = [0, 0, 0, 0];
    d.read(i, at, { set: (...q) => q.forEach((n, k) => (turn[k] = n)) });
    return { ...at, turn };
  });
const step = (a: ReturnType<typeof places>, b: typeof a) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i]!.x, p.y - b[i]!.y, p.z - b[i]!.z)));

describe('the recording of the dollars', () => {
  it('starts above the jar and ends inside of it', () => {
    const d = new Dollars(bytes());
    expect(d.count).toBe(64);
    expect(d.top).toBeGreaterThan(10);
    d.settle();
    expect(d.rests).toBe(true);
    for (const p of places(d)) {
      expect(p.y).toBeGreaterThan(0.1);
      expect(p.y).toBeLessThan(2.7);
      expect(Math.hypot(p.x, p.z)).toBeLessThan(1.17);
      expect(Math.hypot(...p.turn)).toBeCloseTo(1, 5);
    }
  });

  it('never lets a dollar leap, however often somebody presses', () => {
    const d = new Dollars(bytes());
    let before = places(d);
    // Nothing is faster than a dollar at the end of its fall.
    let fastest = 0;
    while (!d.rests) {
      d.play(1 / 60);
      const now = places(d);
      fastest = Math.max(fastest, step(before, now));
      before = now;
    }
    for (let i = 0; i < 700; i++) {
      // Sometimes in the middle of a jump, and sometimes after a rest. After the third jump the first one comes again.
      if (i % 97 === 0 || i === 210) d.jump();
      d.play(1 / 60);
      const now = places(d);
      expect(step(before, now)).toBeLessThan(fastest);
      before = now;
    }
  });

  it('falls again when the page is opened again', () => {
    const d = new Dollars(bytes());
    const first = places(d);
    d.settle();
    d.jump();
    d.restart();
    expect(step(first, places(d))).toBe(0);
  });

  it('does not mind a clock that goes back', () => {
    const d = new Dollars(bytes());
    const first = places(d);
    d.play(-0.02);
    expect(step(first, places(d))).toBe(0);
  });

  it('refuses half a file', () => {
    expect(() => new Dollars(bytes().slice(0, 5000))).toThrow('whole recording');
  });
});
