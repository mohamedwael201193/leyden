/**
 * Two roads to our provider. The straight one is its own address. Some networks cannot reach that host, and then the
 * same requests go through this site (`/provider` in vercel.json), which only passes them on.
 *
 * Nothing has to be trusted more for it: every answer of a provider is checked here against the bill, the market and
 * the ledger, whichever road it came by.
 */
import { config } from './config';

type Ask = typeof fetch;
const PATIENCE = 4_000;
/** When neither road leads there, look again after this long. */
const AGAIN = 15_000;

export function twoRoads(ask: Ask, api: string, side: string, now: () => number = Date.now): Ask {
  let known: Promise<string> | null = null;
  let lostAt: number | null = null;

  const look = async (): Promise<string> => {
    // Only whether the host answers at all. `no-cors` keeps the browser from asking twice.
    const straight = await ask(`${api}/healthz`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(PATIENCE) }).then(() => true, () => false);
    if (straight) return api;
    const open = await ask(`${side}/healthz`, { cache: 'no-store', signal: AbortSignal.timeout(PATIENCE * 2) })
      // A server that answers every path with a page is not a road.
      .then((r) => r.ok && (r.headers.get('content-type') ?? '').includes('json'), () => false);
    if (open) return side;
    lostAt = now();
    return api;
  };
  const road = (): Promise<string> => {
    if (!known || (lostAt !== null && now() - lostAt > AGAIN)) {
      lostAt = null;
      known = look();
    }
    return known;
  };

  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    if (url === null || !(url === api || url.startsWith(`${api}/`))) return ask(input, init);
    return ask((await road()) + url.slice(api.length), init);
  };
}

/** Every request of the page goes through here, also those of the library. */
export function openRoads(): void {
  if (!config.api.startsWith('https://')) return;
  window.fetch = twoRoads(window.fetch.bind(window), config.api, `${location.origin}/provider`);
}
