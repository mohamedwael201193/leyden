import { askMarket, ProviderClient, type Bid, type Invoice, type Listed, type NoBid, type Payment } from '@leyden/pay';

import { config, provider } from './config';
import { jar } from './jar';

/** Our own provider is always asked first. The others come from the ledger, where anybody can put themselves. */
export const isOurs = (url: string | undefined) => !url || url === config.api;
export const clientOf = (url: string | undefined) => (isOurs(url) ? provider : new ProviderClient(url!));

/** Our second one, which pays from ecash and has no Lightning node. It is on the ledger like everybody else. */
export const isOurSecond = (url: string) => url === `${config.api}/light`;
/** Where a provider answers, short enough to read. */
export const placeOf = (url: string) => {
  const { host, pathname } = new URL(url);
  return host + pathname.replace(/\/$/, '');
};

let kept: { at: number; list: Promise<Listed[]> } | null = null;
/** Everybody who can pay, as the contract lists them right now. */
export function listed(): Promise<Listed[]> {
  if (!kept || Date.now() - kept.at > 30_000) {
    const list = jar.providers();
    kept = { at: Date.now(), list };
    list.catch(() => (kept = null));
  }
  return kept.list;
}

/** Prices of everybody else for this invoice, the best one first. */
export async function askOthers(invoice: Invoice, market: number, not: readonly string[] = []): Promise<{ bids: Bid[]; others: NoBid[] }> {
  return askMarket((await listed()).filter((p) => !isOurs(p.url) && !not.includes(p.url)), invoice, market);
}

/** A payment and who carried it. Ours first, then whoever this browser paid through, then the rest of the list. */
export async function findPayment(hash: string, url?: string): Promise<{ payment: Payment; url: string }> {
  const first = [...new Set([url ?? config.api, config.api])];
  let last: unknown;
  for (const u of first) {
    try {
      return { payment: await clientOf(u).payment(hash), url: u };
    } catch (e) {
      last = e;
    }
  }
  const rest = (await listed().catch(() => [])).map((p) => p.url).filter((u) => !first.includes(u)).slice(0, 5);
  return Promise.any(rest.map(async (u) => ({ payment: await clientOf(u).payment(hash), url: u }))).catch(() => {
    throw last;
  });
}
