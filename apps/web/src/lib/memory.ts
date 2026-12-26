import type { Quote } from '@leyden/pay';

/** What this browser remembers about its own payments. The ledger stays the source of truth. */
export type Mine = { quote: Quote; payer: string; lockTx: string; acceptBy: number; check?: string; memo: string; at: number; silent?: boolean; refundTx?: string; /** Where its provider answers, when it is not ours. */ by?: string };

const KEY = 'leyden.payments';

export const allMine = (): Mine[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Mine[];
  } catch {
    return [];
  }
};
export const keep = (m: Mine) => localStorage.setItem(KEY, JSON.stringify([m, ...allMine().filter((x) => x.quote.hash !== m.quote.hash)].slice(0, 60)));
export const findMine = (hash: string) => allMine().find((m) => m.quote.hash === hash);
