/**
 * Reads the public answer of a Lightning address when its service does not let browsers read it (many do not).
 *
 * It runs on the site's own address, never at the provider: the provider would gain from swapping the invoice,
 * and the site already serves the code that checks it. It only fetches https pages on real host names, never
 * follows a redirect elsewhere, and hands back only the few fields the Lightning address standard names, so it
 * is of no use as an open proxy.
 */
export const config = { runtime: 'edge' };

const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/;
const PRIVATE = /\.(local|localhost|internal|intranet|lan|home|corp|arpa|test|invalid|onion)$/;
const FIELDS = ['status', 'reason', 'tag', 'callback', 'minSendable', 'maxSendable', 'metadata', 'pr', 'verify', 'settled'];
const MOST = 256 * 1024;

const say = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

export function allowed(text: string | null): URL | null {
  if (!text || text.length > 2000) return null;
  try {
    const url = new URL(text);
    const plain = url.protocol === 'https:' && !url.username && !url.password && !url.port;
    return plain && HOST.test(url.hostname) && !PRIVATE.test(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

async function readShort(r: Response): Promise<string> {
  const reader = r.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MOST) {
      await reader.cancel();
      throw new Error('too long');
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return new TextDecoder().decode(all);
}

export default async function ask(request: Request): Promise<Response> {
  if (request.method !== 'GET') return say(405, { status: 'ERROR', reason: 'Only GET works here.' });
  const url = allowed(new URL(request.url).searchParams.get('url'));
  if (!url) return say(400, { status: 'ERROR', reason: 'This is not an address we may read.' });
  try {
    const r = await fetch(url, { redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (r.status >= 300 && r.status < 400) return say(502, { status: 'ERROR', reason: 'The service sends its visitors elsewhere.' });
    const body = JSON.parse(await readShort(r)) as Record<string, unknown>;
    return say(200, Object.fromEntries(FIELDS.filter((f) => body?.[f] !== undefined).map((f) => [f, body[f]])));
  } catch {
    return say(502, {});
  }
}
