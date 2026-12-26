import { decodeInvoice } from '@leyden/pay';
import { describe, expect, it } from 'vitest';

import { at, floorPath } from '../src/figures/iso';
import { ago, dollars, seconds, short } from '../src/lib/format';
import { RECORDED_BILL } from '../src/lib/recorded';

describe('the recorded bill', () => {
  it('says what the landing page shows', () => {
    expect(decodeInvoice(RECORDED_BILL)).toMatchObject({ msat: 1_636_000n, hash: '5f0671a6f09998a247423684939c438bf1f0e8582d24325bcd9093239d8ee39c' });
  });
});

describe('formats', () => {
  it('writes stroops as dollars', () => {
    expect(dollars('40396665')).toBe('$4.04');
    expect(dollars(2_500_000_00n)).toBe('$25.00');
    expect(dollars('400000', 3)).toBe('$0.040');
  });
  it('writes times and long names', () => {
    expect(seconds(9400)).toBe('9.4 s');
    expect(seconds(12_300)).toBe('12 s');
    expect(ago(0, 30)).toBe('just now');
    expect(ago(0, 7200)).toBe('2 h ago');
    expect(short('GABCDEFGHIJKLMNOPQRST', 4, 4)).toBe('GABC…QRST');
  });
});

describe('the isometric kernel', () => {
  it('keeps equal steps equal on both floor axes', () => {
    const [ax, ay] = at(1, 0);
    const [bx, by] = at(0, 1);
    expect(ax).toBeCloseTo(-bx);
    expect(ay).toBeCloseTo(by);
    expect(at(0, 0, 1)[1]).toBeLessThan(0);
  });
  it('draws a path through every point', () => {
    expect(floorPath([[0, 0], [1, 0], [1, 1]]).match(/[ML]/g)).toEqual(['M', 'L', 'L']);
  });
});
