import { expect, test } from 'vitest';

import { twoRoads } from '../src/lib/road';

const API = 'https://provider.test';
const SIDE = 'https://site.test/provider';
const json = () => new Response('{}', { headers: { 'content-type': 'application/json' } });

function world(open: { straight: boolean; side: boolean | 'page' }) {
  const asked: string[] = [];
  const ask = (async (input: string) => {
    asked.push(input);
    if (input.startsWith(API) && !open.straight) throw new TypeError('no road');
    if (input.startsWith(SIDE) && !open.side) throw new TypeError('no road');
    if (input.startsWith(SIDE) && open.side === 'page') return new Response('<html>', { headers: { 'content-type': 'text/html' } });
    return json();
  }) as typeof fetch;
  return { ask, asked, open };
}

test('the straight road is taken when it is open, and looked at once', async () => {
  const w = world({ straight: true, side: true });
  const go = twoRoads(w.ask, API, SIDE);
  await go(`${API}/api/status`);
  await go(`${API}/light/api/status`);
  expect(w.asked).toEqual([`${API}/healthz`, `${API}/api/status`, `${API}/light/api/status`]);
});

test('a network that cannot reach the provider goes through the site, with the whole path', async () => {
  const w = world({ straight: false, side: true });
  const go = twoRoads(w.ask, API, SIDE);
  await go(`${API}/api/payments/ab/stream?x=1`, { method: 'GET' });
  expect(w.asked.at(-1)).toBe(`${SIDE}/api/payments/ab/stream?x=1`);
});

test('nothing else is touched, not even a host that begins the same', async () => {
  const w = world({ straight: false, side: true });
  const go = twoRoads(w.ask, API, SIDE);
  await go('https://horizon.test/accounts/G');
  await go(new URL('https://provider.test.evil.test/api/status')).catch(() => null);
  expect(w.asked[0]).toBe('https://horizon.test/accounts/G');
  expect(w.asked.some((u) => String(u).startsWith(SIDE))).toBe(false);
});

test('a page in place of an answer is no road, and a lost road is looked for again', async () => {
  const w = world({ straight: false, side: 'page' });
  let time = 0;
  const go = twoRoads(w.ask, API, SIDE, () => time);
  await expect(go(`${API}/api/status`)).rejects.toThrow('no road');
  w.open.straight = true;
  time = 20_000;
  expect((await go(`${API}/api/status`)).ok).toBe(true);
});
