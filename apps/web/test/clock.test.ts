import { afterEach, expect, test, vi } from 'vitest';

const ledgerNow = vi.fn<() => Promise<number>>();
vi.mock('../src/lib/config', () => ({ jar: { now: ledgerNow } }));

afterEach(() => {
  vi.resetModules();
  ledgerNow.mockReset();
});

test('a phone a minute fast still sees the ledger time', async () => {
  const { nowSeconds, syncClock } = await import('../src/lib/clock');
  ledgerNow.mockResolvedValue(Date.now() / 1000 - 60);
  await syncClock();
  expect(Math.abs(nowSeconds() - (Date.now() / 1000 - 60))).toBeLessThan(2);
});

test('a few seconds of ledger age are not taken for a wrong clock', async () => {
  const { nowSeconds, syncClock } = await import('../src/lib/clock');
  ledgerNow.mockResolvedValue(Date.now() / 1000 - 5);
  await syncClock();
  expect(Math.abs(nowSeconds() - Date.now() / 1000)).toBeLessThan(1);
});

test('no answer from the ledger keeps the phone clock and asks again later', async () => {
  const { nowSeconds, syncClock } = await import('../src/lib/clock');
  ledgerNow.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(Date.now() / 1000 + 90);
  await syncClock();
  expect(Math.abs(nowSeconds() - Date.now() / 1000)).toBeLessThan(1);
  await syncClock();
  expect(Math.abs(nowSeconds() - (Date.now() / 1000 + 90))).toBeLessThan(2);
});
