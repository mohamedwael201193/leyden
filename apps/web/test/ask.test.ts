import { afterEach, expect, test, vi } from 'vitest';

import ask, { allowed } from '../api/ask';

afterEach(() => vi.unstubAllGlobals());
const to = (url: string) => new Request(`https://site.example/api/ask?url=${encodeURIComponent(url)}`);

test('only https pages on public host names may be read', () => {
  expect(allowed('https://shop.example/.well-known/lnurlp/me')?.hostname).toBe('shop.example');
  for (const url of [null, '', 'nonsense', 'http://shop.example/', 'https://localhost/', 'https://127.0.0.1/', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://0x7f000001/', 'https://a:b@shop.example/', 'https://shop.example:8080/', 'https://db.internal/', 'https://printer.local/', 'file:///etc/passwd'])
    expect(allowed(url), String(url)).toBeNull();
});

test('it passes on the standard fields and drops everything else', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ tag: 'payRequest', callback: 'https://shop.example/cb', secretPage: 'no' }));
  const r = await ask(to('https://shop.example/a'));
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ tag: 'payRequest', callback: 'https://shop.example/cb' });
});

test('redirects, long pages, other pages and other methods get nothing', async () => {
  const reply = async (r: Response) => {
    vi.stubGlobal('fetch', async () => r);
    return (await ask(to('https://shop.example/a'))).status;
  };
  expect(await reply(new Response(null, { status: 302, headers: { location: 'https://localhost/' } }))).toBe(502);
  expect(await reply(new Response('<html>'))).toBe(502);
  expect(await reply(new Response('a'.repeat(300 * 1024)))).toBe(502);
  expect((await ask(to('https://localhost/a'))).status).toBe(400);
  expect((await ask(new Request('https://site.example/api/ask', { method: 'POST' }))).status).toBe(405);
});
