import { addressSaysPaid } from '@leyden/pay';

import { reach } from './reach';

const WALLET = 'cashu.mutinynet.com';

/** Asks whoever got the money. An address answers through its own service, the demo shop through its wallet. */
export const receiverSaysPaid = (check: string, invoice: string) => (new URL(check).hostname === WALLET ? shopSaysPaid(check) : addressSaysPaid(check, invoice, reach));

/**
 * Asks the demo shop's own wallet whether a bill is paid. Only that wallet is asked, never our provider:
 * the path is a plain forward to it (see vercel.json).
 */
export async function shopSaysPaid(check: string): Promise<boolean> {
  const url = new URL(check);
  const id = url.pathname.split('/').pop() ?? '';
  if (url.hostname !== WALLET || !/^[\w-]{8,80}$/.test(id)) throw new Error('This bill comes from an unknown wallet.');
  const r = await fetch(`/shop-wallet/${id}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error('The shop\u2019s wallet did not answer.');
  const { state } = (await r.json()) as { state?: string };
  if (state === 'PAID' || state === 'ISSUED') return true;
  if (state === 'UNPAID') return false;
  throw new Error('The shop\u2019s wallet gave an answer we cannot read.');
}
