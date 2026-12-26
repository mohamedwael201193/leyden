import { describe, expect, it, vi } from 'vitest';

import { config } from '../src/lib/config';
import { jar, jarOf } from '../src/lib/jar';

const FIRST = 'CDXVI4WJ2ZOZGRMPJEUR6ZNEDY3NHJUSUZTYULUS4CZ2I2BQQE7SZBCD';
const EARLIER = 'CC72MEWFYJXWQIO6KEWVJXTQTYXHLL3BK4HCUQBLD5SQHOY2JHBHLSOV';
const PAYER = 'GDPK37RFGQ3OBYYM7D5CFB5IIBV7VZR3C232SQKBKMOEPOX4YGQ3BL4C';
const paidWith = (contract: string) => ({ quote: { contract } });

describe('a payment is looked up in the contract that holds it', () => {
  it('knows the earlier contracts, and no others', () => {
    expect(jarOf(paidWith(config.jar))).toBe(jar);
    expect(jarOf()).toBe(jar);
    expect(jarOf(paidWith(EARLIER))).not.toBe(jar);
    expect(jarOf(paidWith(FIRST))).not.toBe(jarOf(paidWith(EARLIER)));
    // Whatever a browser remembers, a contract that is not ours is never asked and never signed for.
    expect(jarOf(paidWith('CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM'))).toBe(jar);
  });

  it('reads the very first contract, which had other words for the same things', async () => {
    const first = jarOf(paidWith(FIRST));
    const raw = { payer: PAYER, payee: PAYER, amount: 15_000_000n, accept_by: 10n, refund_at: 20n, state: 3 };
    const ask = vi.spyOn(first as unknown as { ask: () => Promise<unknown> }, 'ask').mockResolvedValue(raw);
    expect(await first.readLock('ab'.repeat(32), PAYER)).toMatchObject({ state: 'returned', amount: 15_000_000n, acceptBy: 10, refundAt: 20, bill: null });
    // It kept one payment for a hash. Somebody else's is not this payer's.
    expect(await first.readLock('ab'.repeat(32), 'GSOMEBODYELSE')).toBeNull();
    ask.mockResolvedValue(null);
    expect(await first.readLock('ab'.repeat(32), PAYER)).toBeNull();
  });
});
