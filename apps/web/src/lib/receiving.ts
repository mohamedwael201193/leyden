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
export const keepReceipt = (k: Kept) => localStorage.setItem(KEY, JSON.stringify([k, ...allKept().filter((x) => x.offer.hash !== k.offer.hash)].slice(0, 300)));
export const findKept = (hash: string) => allKept().find((k) => k.offer.hash === hash);
/** Everything this account really received here: the claim is known and the ledger confirmed it. */
export const taken = (address: string) => allKept().filter((k) => k.done && k.claimTx && k.offer.payee === address);
/** For the bookkeeper: one line for each sale, with the transaction that proves it. */
export const salesCsv = (rows: Kept[]) =>
  [
    'time_utc,usdc,sats,fee_usdc,usd_per_btc,stellar_transaction,lightning_payment_hash',
    ...rows.map(({ at, claimTx, offer: o }) => [new Date(at * 1000).toISOString(), (Number(o.stroops) / 1e7).toFixed(2), o.sats, (Number(o.feeStroops) / 1e7).toFixed(4), o.usdPerBtc, claimTx, o.hash].join(',')),
  ].join('\n') + '\n';
/** The newest receipt this browser has not finished, if its time is not over. */
export const openKept = (now: number) => allKept().find((k) => !k.done && now < k.offer.expiresAt + k.offer.windowSeconds + 3600);
