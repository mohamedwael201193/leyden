import type { Offer } from '@leyden/pay';

/**
 * What this browser keeps about money it is receiving. The secret never leaves the browser until the
 * transaction that pays it, so losing this note before then only means the payment goes back by itself.
 */
export type Kept = { secret: string; offer: Offer; at: number; claimTx?: string; done?: boolean };

const KEY = 'leyden.receiving';

export const allKept = (): Kept[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Kept[];
  } catch {
    return [];
  }
};
export const keepReceipt = (k: Kept) => localStorage.setItem(KEY, JSON.stringify([k, ...allKept().filter((x) => x.offer.hash !== k.offer.hash)].slice(0, 40)));
export const findKept = (hash: string) => allKept().find((k) => k.offer.hash === hash);
/** The newest receipt this browser has not finished, if its time is not over. */
export const openKept = (now: number) => allKept().find((k) => !k.done && now < k.offer.expiresAt + k.offer.windowSeconds + 3600);
