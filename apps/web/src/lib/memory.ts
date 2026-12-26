import type { Quote } from '@leyden/pay';

/** What this browser remembers about its own payments. The ledger stays the source of truth. */
export type Mine = { quote: Quote; payer: string; lockTx: string; acceptBy: number; check?: string; memo: string; at: number; silent?: boolean; refundTx?: string; /** Where its provider answers, when it is not ours. */ by?: string; /** The bill, so that the payment can go on after a reload. */ invoice?: string; /** The dollars have left the jar. */ over?: boolean };

const KEY = 'leyden.payments';
const DAYS = 3 * 86_400;
/** Payments that a page is following right now. Nobody else needs to look after them. */
export const followed = new Set<string>();

export const allMine = (): Mine[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Mine[];
  } catch {
    return [];
  }
};
export const keep = (m: Mine) => localStorage.setItem(KEY, JSON.stringify([m, ...allMine().filter((x) => x.quote.hash !== m.quote.hash)].slice(0, 60)));
/** What this wallet still has in the jar, as far as this browser remembers. The newest one comes first. */
export const openOnes = (payer: string, now: number) => allMine().filter((m) => m.payer === payer && !m.over && !m.refundTx && now - m.at < DAYS);
export const findMine = (hash: string) => allMine().find((m) => m.quote.hash === hash);
