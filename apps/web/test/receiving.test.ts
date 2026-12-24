import { beforeEach, expect, test } from 'vitest';

import { allKept, findKept, keepReceipt, openKept, salesCsv, taken, type Kept } from '../src/lib/receiving';

// A plain stand-in for the browser's storage, so the test runs in Node.
const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
});
beforeEach(() => store.clear());

const offer = (hash: string, expiresAt: number) =>
  ({ hash, invoice: 'lntbs1', sats: 2087, stroops: '10000000', feeStroops: '100000', usdPerBtc: '48400.00', expiresAt, windowSeconds: 300, nodeId: '02', contract: 'C', provider: 'G', token: 'C', payee: 'G' }) as const;

test('the newest unfinished receipt comes back after a reload', () => {
  keepReceipt({ secret: 'a', offer: offer('1'.repeat(64), 1000), at: 400 });
  keepReceipt({ secret: 'b', offer: offer('2'.repeat(64), 1100), at: 500 });
  expect(openKept(900)?.secret).toBe('b');
  keepReceipt({ ...findKept('2'.repeat(64))!, done: true });
  expect(openKept(900)?.secret).toBe('a');
});

test('a receipt long past its time is not picked up again', () => {
  keepReceipt({ secret: 'a', offer: offer('1'.repeat(64), 1000), at: 400 });
  expect(openKept(1000 + 300 + 3601)).toBeUndefined();
});

test('keeping the same receipt twice keeps one copy, the newest first', () => {
  const k = { secret: 'a', offer: offer('1'.repeat(64), 1000), at: 400 };
  keepReceipt(k);
  keepReceipt({ ...k, claimTx: 'ab' });
  expect(allKept()).toHaveLength(1);
  expect(allKept()[0].claimTx).toBe('ab');
});

test('sales are only what the ledger confirmed for this account, and the CSV has one line for each', () => {
  const sale = (hash: string, change: Partial<Kept> = {}): Kept => ({ secret: 's', offer: offer(hash, 1000), at: 400, claimTx: 'cc'.repeat(32), done: true, ...change });
  for (const k of [sale('a'), sale('b', { claimTx: undefined }), sale('c', { done: false })]) keepReceipt(k);
  const mine = taken(sale('a').offer.payee);
  expect(mine.map((k) => k.offer.hash)).toEqual(['a']);
  expect(taken('GSOMEBODYELSE')).toEqual([]);
  const [head, line, end] = salesCsv(mine).split('\n');
  expect(head!.split(',')).toHaveLength(line!.split(',').length);
  expect(line).toContain('cc'.repeat(32));
  expect(end).toBe('');
});
